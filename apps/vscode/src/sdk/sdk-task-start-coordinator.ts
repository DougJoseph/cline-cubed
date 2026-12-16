import { getProviderAuthStorageId } from "@cline/core"
import { createSessionId } from "@cline/shared"
import { CLINE_ACCOUNT_AUTH_ERROR_MESSAGE } from "@shared/ClineAccount"
import type { ChatModeState } from "@shared/chat-modes"
import type { ClineMessage, TurnPhase } from "@shared/ExtensionMessage"
import type { HistoryItem } from "@shared/HistoryItem"
import type { ModelProfile } from "@shared/model-profiles"
import type { Settings } from "@shared/storage/state-keys"
import type { Mode } from "@shared/storage/types"
import { autoNameChatInBackground } from "@/core/chat-naming/autoNameChat"
import type { StateManager } from "@/core/storage/StateManager"
import { Logger } from "@/shared/services/Logger"
import { isDirectory } from "@/utils/fs"
import type { ChatProfileNames } from "./chat-profile-record"
import { NO_MODEL_SELECTED_ID } from "./model-catalog/stored-mode-model"
import { PROVIDER_FAILURE_ERROR_TYPE, PROVIDER_FAILURE_PHASE, type ProviderFailureTelemetry } from "./provider-failure-telemetry"
import type { SdkMessageCoordinator } from "./sdk-message-coordinator"
import type { SdkSessionConfigBuilder } from "./sdk-session-config-builder"
import type { SdkSessionLifecycle } from "./sdk-session-lifecycle"
import { historyItemToSessionMetadata, type SdkTaskHistory } from "./sdk-task-history"
import type { SdkSessionHost } from "./session-host"
import { createTaskProxy, type TaskProxy } from "./task-proxy"
import type { VscodeSessionHost } from "./vscode-session-host"

type StartInput = Parameters<VscodeSessionHost["start"]>[0]
type InitialMessages = StartInput["initialMessages"]
type SessionConfig = Awaited<ReturnType<SdkSessionConfigBuilder["build"]>>

function usesClineAccountAuth(providerId: string): boolean {
	return getProviderAuthStorageId(providerId) === "cline"
}

export interface SdkTaskStartCoordinatorOptions {
	stateManager: StateManager
	sessions: SdkSessionLifecycle
	messages: SdkMessageCoordinator
	taskHistory: SdkTaskHistory
	sessionConfigBuilder: SdkSessionConfigBuilder
	buildStartSessionInput: (
		config: SessionConfig,
		input: {
			prompt?: string
			images?: string[]
			files?: string[]
			historyItem?: HistoryItem
			taskSettings?: Partial<Settings>
			cwd: string
			mode: Mode
		},
	) => StartInput
	createHistoryItemFromSession: (sessionId: string, prompt: string, modelId?: string, cwd?: string) => HistoryItem
	/** Cline Cubed: view-only unless `endSessionId` names a session to end with the clear. */
	clearTask: (options?: { endSessionId?: string }) => Promise<void>
	setTask: (task: TaskProxy | undefined) => void
	/** Cline Cubed: the proxy a chat already has, if any. It holds the messages the chat shows. */
	getTaskForSession: (sessionId: string) => TaskProxy | undefined
	onAskResponse: (text?: string, images?: string[], files?: string[], sessionId?: string) => Promise<void>
	/** Cline Cubed: `sessionId` names the chat being cancelled — the proxy always passes its own. */
	onCancelTask: (sessionId?: string) => Promise<void>
	getWorkspaceRoot: () => Promise<string>
	createTempSessionHost: () => Promise<SdkSessionHost>
	loadInitialMessages: (reader: SdkSessionHost, taskId: string) => Promise<unknown[] | undefined>
	resolveContextMentions: (text: string) => Promise<string>
	/** Cline Cubed: whether the named chat runs on a provider that uses Cline account sign-in. */
	isClineManagedProviderForChat: (sessionId?: string) => boolean
	/**
	 * Writes the "Sign in to Cline" rows. Cline Cubed: `sessionId` names the chat they belong to; a new
	 * chat's first message has none yet.
	 */
	emitClineAuthError: (task?: string, sessionId?: string) => void
	captureProviderApiError?: (event: ProviderFailureTelemetry) => void
	postStateToWebview: () => Promise<void>
	/**
	 * Cline Cubed: set the authoritative turn phase for ONE session. A chat's snapshot reads its
	 * OWN session's phase — a write to the focused tracker alone never reaches the webview — so a
	 * new task's "streaming" must be stamped on the session itself, and it must happen the moment
	 * the session id exists, before anything renders. Optional for tests.
	 */
	setTurnPhase?: (phase: TurnPhase, anchorTs?: number, sessionId?: string) => void
	/**
	 * Cline Cubed: a resume was forced onto a NEW SDK session id (the runtime declined the
	 * requested one). Every binding outside this coordinator — the proxies map, the chat-surface
	 * registry — still keys the previous id, so the controller re-keys them here.
	 */
	onSessionIdChanged?: (previousSessionId: string, newSessionId: string, task: TaskProxy) => void
	/**
	 * Cline Cubed: each chat has its own mode. The mode a new chat starts with (from its task settings
	 * when the panel chose one, else the mode most recently chosen); held for the chat once its id
	 * exists, kept in its record once that exists; and read back when a chat is reopened.
	 * Absent in tests: the stored mode.
	 */
	newChatModeState?: (taskSettings?: Partial<Settings>) => ChatModeState
	holdChatMode?: (sessionId: string, state: ChatModeState) => void
	persistChatMode?: (sessionId: string) => void
	/**
	 * Cline Cubed: the profiles a new chat starts with, and the profile its first session is built
	 * from: the one its tab chose, else the default's when the default matches a saved profile.
	 */
	startChatProfiles?: (
		mode: Mode,
		chosen: { name: string; effort?: string } | undefined,
	) => Promise<{ names: ChatProfileNames; profile?: ModelProfile }>
	holdChatProfiles?: (sessionId: string, names: ChatProfileNames) => void
	persistChatProfiles?: (sessionId: string) => void
	loadChatMode?: (sessionId: string) => Promise<Mode>
	/**
	 * Cline Cubed: store a name generated from a brand-new chat's first prompt — through the
	 * rename feature's own path, and only when the chat has no name yet. Required, so a missing
	 * wiring is a type error rather than a chat that silently never gets named.
	 */
	applyGeneratedChatName: (sessionId: string, name: string) => Promise<void>
}

export class SdkTaskStartCoordinator {
	constructor(private readonly options: SdkTaskStartCoordinatorOptions) {}

	async initTask(
		prompt?: string,
		images?: string[],
		files?: string[],
		historyItem?: HistoryItem,
		taskSettings?: Partial<Settings>,
		chosenProfile?: { name: string; effort?: string },
	): Promise<string | undefined> {
		Logger.log(`[SdkController] initTask called: "${prompt?.substring(0, 50)}"`)
		let taskSessionId: string | undefined
		let providerId: string | undefined
		let modelId: string | undefined
		try {
			// Cline Cubed: bookkeeping only — a view clear naming no session, so it ends
			// nothing by construction. Chats run side by side; starting a new one must never
			// stop the session another surface is showing.
			await this.options.clearTask({})

			const cwd = await this.options.getWorkspaceRoot()
			const chatModeState = this.options.newChatModeState?.(taskSettings)
			const mode = chatModeState?.mode ?? this.getCurrentMode()
			Logger.log(`[SdkController] Building session config: mode=${mode}, cwd=${cwd}`)
			// Cline Cubed: a brand new chat starts on the profile its tab chose, else the default's.
			const startProfiles = historyItem ? undefined : await this.options.startChatProfiles?.(mode, chosenProfile)
			const config = await this.options.sessionConfigBuilder.build({
				prompt,
				images,
				files,
				historyItem,
				taskSettings,
				cwd,
				mode,
				...(startProfiles?.profile ? { profile: startProfiles.profile } : {}),
			})
			providerId = config.providerId
			modelId = config.modelId

			Logger.log(
				`[SdkController] Session config: provider=${config.providerId}, model=${config.modelId}, hasApiKey=${!!config.apiKey}`,
			)

			if (usesClineAccountAuth(config.providerId) && !config.apiKey) {
				Logger.warn(
					`[SdkController] ${config.providerId} provider selected but no Cline auth token — emitting auth error`,
				)
				// No task/session id exists yet, so this preflight auth UI path is
				// intentionally not recorded as task-joinable provider error telemetry.
				this.options.emitClineAuthError(prompt)
				return undefined
			}

			taskSessionId = config.sessionId?.trim() || createSessionId()
			// This session's own turn phase, stamped at the moment its id exists. The chat's
			// snapshot reads the per-session tracker, so without this the whole first turn runs
			// at phase "idle" — no thinking indicator, no Cancel control, and a live input.
			this.options.setTurnPhase?.("streaming", undefined, taskSessionId)
			if (chatModeState) {
				this.options.holdChatMode?.(taskSessionId, chatModeState)
			}
			if (startProfiles) {
				this.options.holdChatProfiles?.(taskSessionId, startProfiles.names)
			}
			const configWithSessionId = {
				...config,
				sessionId: taskSessionId,
			}

			const startInput = this.options.buildStartSessionInput(configWithSessionId, {
				prompt: prompt,
				images,
				files,
				historyItem,
				taskSettings,
				cwd,
				mode,
			})

			const task = this.createAndSetTask(taskSessionId)
			this.emitInitialTaskMessage(taskSessionId, prompt ?? "", images, files)

			// The session's phase was stamped "streaming" above, at the moment its id was minted,
			// but the webview only learns the phase through a full state post. Ship one now, in
			// parallel with the potentially slow session startup below, so the chat shows the
			// thinking indicator (and offers Cancel) as soon as the task message lands instead of
			// after startNewSession settles.
			this.options.postStateToWebview().catch((error) => {
				Logger.error("[SdkController] Failed to post state after emitting initial task message:", error)
			})

			const { startResult, sdkHost } = await this.options.sessions.startNewSession(startInput)
			if (startResult.sessionId !== taskSessionId) {
				Logger.warn(
					`[SdkController] SDK returned session id ${startResult.sessionId} after requested id ${taskSessionId}`,
				)
				const requestedSessionId = taskSessionId
				task.taskId = startResult.sessionId
				taskSessionId = startResult.sessionId
				// Same re-key as the resume paths: alias the proxy under the live id and let the
				// controller move any chat-surface binding, or later lookups by one of the two
				// ids miss and fall into fallback routing.
				this.options.setTask(task)
				this.options.onSessionIdChanged?.(requestedSessionId, startResult.sessionId, task)
			}

			const newHistoryItem = this.options.createHistoryItemFromSession(
				taskSessionId,
				prompt ?? "",
				configWithSessionId.modelId,
				cwd,
			)
			await this.options.taskHistory.updateTaskHistoryItem(newHistoryItem)
			this.options.persistChatMode?.(taskSessionId)
			this.options.persistChatProfiles?.(taskSessionId)
			await this.options.postStateToWebview()

			if (prompt?.trim() || images?.length || files?.length) {
				Logger.log(`[SdkController] Sending prompt to session: ${taskSessionId}`)
				const resolvedTask = await this.options.resolveContextMentions(prompt || "")
				this.options.sessions.fireAndForgetSend(sdkHost, taskSessionId, resolvedTask, images, files)
			}

			// Cline Cubed: ask the person's own provider for a short name for this chat, from what
			// they just typed. Fired AFTER the turn is on its way and never awaited, so it cannot
			// delay the first reply. A chat resumed from history (`historyItem`) is skipped — it
			// is displayed by its name or its first prompt already.
			if (!historyItem && config.modelId !== NO_MODEL_SELECTED_ID) {
				this.maybeAutoNameChat(taskSessionId, prompt ?? "", mode)
			}

			Logger.log(`[SdkController] Task initialized: ${taskSessionId}`)
			return taskSessionId
		} catch (error) {
			this.options.captureProviderApiError?.({
				sessionId: taskSessionId,
				error,
				providerId,
				modelId,
				errorType: PROVIDER_FAILURE_ERROR_TYPE.TASK_INIT,
				failurePhase: PROVIDER_FAILURE_PHASE.PREFLIGHT,
			})
			this.handleInitError(error, taskSessionId)
			await this.options.postStateToWebview().catch((postError) => {
				Logger.error("[SdkController] Failed to post state after init error:", postError)
			})
			return undefined
		}
	}

	async reinitExistingTaskFromId(taskId: string): Promise<void> {
		try {
			// Cline Cubed: if the session is already live (still streaming), focus it IN
			// PLACE — no restart, no stop of any other session. Concurrent chats keep streaming
			// independently; only the fork's bookkeeping focus changes.
			const liveSession = this.options.sessions.getLiveSession(taskId)
			if (liveSession) {
				this.options.sessions.focusSession(taskId)
				// The chat's own proxy holds the messages it shows. It is kept; a new one, which
				// starts empty, is made only for a chat that has none.
				const existingTask = this.options.getTaskForSession(taskId)
				if (existingTask) {
					this.options.setTask(existingTask)
				} else {
					this.createAndSetTask(taskId)
				}
				await this.options.postStateToWebview()
				Logger.log(`[SdkController] Task focused (live session): ${taskId}`)
				return
			}

			// Bookkeeping only — a view clear naming no session ends nothing, so the
			// currently-focused session (possibly a different chat that must keep streaming
			// while this one is reinitialized, V7) is untouched by construction.
			await this.options.clearTask({})

			const historyItem = await this.options.taskHistory.findHistoryItem(taskId)
			if (!historyItem) {
				Logger.error(`[SdkController] Task not found in history: ${taskId}`)
				return
			}

			// A task's stored cwd may have been deleted/moved since the task ran
			// (or migrated from another machine) — feeding a stale path into the
			// session bootstrap makes workspace init fail. Fall back to the live
			// workspace root instead.
			const storedCwd = historyItem.cwdOnTaskInitialization
			const cwd = storedCwd && (await isDirectory(storedCwd)) ? storedCwd : await this.options.getWorkspaceRoot()
			// Cline Cubed: the chat reopens in its own mode (it was always rebuilt in Act before).
			const resumeMode: Mode = this.options.loadChatMode ? await this.options.loadChatMode(taskId) : "act"
			const config = await this.options.sessionConfigBuilder.build({
				cwd,
				mode: resumeMode,
				// Cline Cubed: the chat reopens on its own profile.
				sessionId: taskId,
			})

			const tempManager = await this.options.createTempSessionHost()
			const initialMessages = await this.options.loadInitialMessages(tempManager, taskId)
			await tempManager.dispose("readMessages")
			// Cline Cubed: the chat's messages as stored, the ones opening it from History shows. The new
			// proxy is given them, so a chat brought back by a reply (from a phone, say) shows its whole
			// conversation, not only what follows the reply.
			const storedMessages = await this.readStoredMessages(taskId)

			// Cline Cubed: resume UNDER THE TASK'S OWN ID (the same pin
			// prepareTaskResumeStartInput applies on the follow-up resume path). Without it the
			// runtime minted a fresh id for the resumed session while the surface registry, the
			// webview's message stamp, and the proxies map all still keyed the history id — so
			// every later lookup missed and fell into fallback routing.
			config.sessionId = taskId

			const { startResult } = await this.options.sessions.startNewSession({
				config,
				interactive: true,
				...(initialMessages ? { initialMessages: initialMessages as InitialMessages } : {}),
				sessionMetadata: historyItemToSessionMetadata(historyItem, config.modelId),
			})

			const task = this.createAndSetTask(taskId)
			if (storedMessages.length > 0) {
				task.messageStateHandler.addMessages(storedMessages)
			}
			if (startResult.sessionId !== taskId) {
				// The runtime declined the requested id — the exception, not the rule. Re-key the
				// proxy under the live id (the old entry stays as an alias, so responses stamped
				// with the history id still resolve to this proxy) and let the controller re-bind
				// the chat-surface registry.
				Logger.warn(`[SdkController] SDK returned session id ${startResult.sessionId} after requested id ${taskId}`)
				task.taskId = startResult.sessionId
				this.options.setTask(task)
				this.options.onSessionIdChanged?.(taskId, startResult.sessionId, task)
			}
			await this.options.postStateToWebview()

			Logger.log(`[SdkController] Task resumed: ${taskId} → ${startResult.sessionId}`)
			// Cline Cubed: the process the resumed chat now lives in, which its stored record is given
			// at its first status write (plan 11.26, 11.27 item 5).
			Logger.debug(
				`[session] ${startResult.sessionId} resumed in process ${process.pid}; its stored record is given this process`,
			)
		} catch (error) {
			this.handleReinitError(taskId, error)
		}
	}

	/** A chat's messages as stored, ready to show; none when they cannot be read, which never fails a resume. */
	private async readStoredMessages(taskId: string): Promise<ClineMessage[]> {
		try {
			return this.options.messages.finalizeMessagesForSave(await this.options.taskHistory.getClineMessages(taskId))
		} catch (error) {
			Logger.warn(`[SdkController] Could not read the stored messages of ${taskId} for its resume: ${String(error)}`)
			return []
		}
	}

	private getCurrentMode(): Mode {
		const m = this.options.stateManager.getGlobalSettingsKey("mode")
		return m === "plan" ? m : "act"
	}

	/**
	 * Cline Cubed: fire the chat-naming request for a brand-new chat, if the person wants it.
	 *
	 * Reads the switch at the moment of the send, and uses whichever channel the chat is actually
	 * in — Plan or Act — so the name comes from the model they chose to work with. The switch
	 * being off and an empty prompt are the normal reasons not to fire; neither is a failure.
	 */
	private maybeAutoNameChat(sessionId: string, prompt: string, mode: Mode): void {
		if (!prompt.trim()) {
			return
		}
		if (this.options.stateManager.getGlobalSettingsKey("autoNameChats") === false) {
			Logger.debug(`Chat naming: off in settings; ${sessionId} keeps its first prompt`)
			return
		}
		autoNameChatInBackground({
			sessionId,
			prompt,
			mode,
			apiConfiguration: this.options.stateManager.getApiConfiguration(),
			applyName: this.options.applyGeneratedChatName,
		})
	}

	private createAndSetTask(sessionId: string): TaskProxy {
		const task = createTaskProxy(
			sessionId,
			(text?: string, images?: string[], files?: string[], proxySessionId?: string) =>
				this.options.onAskResponse(text, images, files, proxySessionId ?? sessionId),
			(proxySessionId?: string) => this.options.onCancelTask(proxySessionId ?? sessionId),
		)
		this.options.setTask(task)
		return task
	}

	private emitInitialTaskMessage(sessionId: string, task: string, images?: string[], files?: string[]): void {
		// Attachments must ride on the authoritative task message: the webview's
		// optimistic pending copy is only cleared once an identical message (text
		// AND images/files) arrives from the extension. Omitting them left the
		// optimistic message unconfirmed forever, so it was re-injected into the
		// transcript even after "New Task" cleared it (#12924).
		const taskMessage: ClineMessage = {
			ts: Date.now(),
			type: "say",
			say: "task",
			text: task,
			...(images?.length ? { images } : {}),
			...(files?.length ? { files } : {}),
			partial: false,
		}
		this.options.messages.appendAndEmit([taskMessage], {
			type: "status",
			payload: { sessionId, status: "running" },
		})
	}

	private handleInitError(error: unknown, sessionId?: string): void {
		const errorDetails =
			error instanceof Error ? `${error.name}: ${error.message}\n${error.stack?.substring(0, 500)}` : String(error)
		Logger.error(`[SdkController] Failed to init task: ${errorDetails}`)
		;(globalThis as Record<string, unknown>).__cline_last_init_error = errorDetails
		;(globalThis as Record<string, unknown>).__cline_last_init_error_raw = error
		this.options.messages.appendAndEmit(
			[
				{
					ts: Date.now(),
					type: "say",
					say: "error",
					text: `Failed to start task: ${error instanceof Error ? error.message : String(error)}`,
					partial: false,
				},
			],
			{ type: "status", payload: { sessionId: sessionId ?? "", status: "error" } },
		)
	}

	private handleReinitError(taskId: string, error: unknown): void {
		Logger.error("[SdkController] Failed to reinit task:", error)

		const reinitErrorMsg = error instanceof Error ? error.message : String(error)
		const isClineAuthReinit =
			this.options.isClineManagedProviderForChat(taskId) &&
			(reinitErrorMsg.includes(CLINE_ACCOUNT_AUTH_ERROR_MESSAGE) ||
				reinitErrorMsg.toLowerCase().includes("missing api key") ||
				reinitErrorMsg.toLowerCase().includes("unauthorized"))

		if (isClineAuthReinit) {
			this.options.emitClineAuthError(undefined, taskId)
			return
		}

		this.options.messages.emitSessionEvents(
			[
				{
					ts: Date.now(),
					type: "say",
					say: "error",
					text: `Failed to resume task: ${reinitErrorMsg}`,
					partial: false,
				},
			],
			{ type: "status", payload: { sessionId: taskId, status: "error" } },
		)
	}
}
