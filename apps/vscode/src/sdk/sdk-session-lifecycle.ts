import type {
	CoreSessionEvent,
	ITelemetryService,
	PreparedRemoteConfigCoreIntegration,
	RestoreInput,
	RestoreResult,
	StartSessionResult,
} from "@cline/core"
import { formatModeSwitchNotice, type ModeSwitchNotice } from "@cline/shared"
import type { Mode } from "@shared/storage/types"
import { StateManager } from "@/core/storage/StateManager"
import type { VscodeTerminalManager } from "@/hosts/vscode/terminal/VscodeTerminalManager"
import { McpHub } from "@/services/mcp/McpHub"
import { Logger } from "@/shared/services/Logger"
import type { ActiveSession } from "./cline-session-factory"
import { withConsentReminder } from "./consent-marker"
import { withImageDescriptionReminder } from "./image-description-marker"
import { MissingModelError, NO_MODEL_SELECTED_ID, readStoredModeModelId } from "./model-catalog/stored-mode-model"
import type { SdkForegroundCommandCoordinator } from "./sdk-foreground-command-coordinator"
import { buildToolPolicies } from "./sdk-tool-policies"
import type { SdkSessionHost } from "./session-host"
import { VscodeSessionHost } from "./vscode-session-host"

type RequestToolApprovalHandler = NonNullable<Parameters<typeof VscodeSessionHost.create>[0]["requestToolApproval"]>
type AskQuestionHandler = NonNullable<Parameters<typeof VscodeSessionHost.create>[0]["askQuestion"]>
type EditorExecutorHandler = NonNullable<Parameters<typeof VscodeSessionHost.create>[0]["editorExecutor"]>
type ApplyPatchExecutorHandler = NonNullable<Parameters<typeof VscodeSessionHost.create>[0]["applyPatchExecutor"]>
type ReadFileExecutorHandler = NonNullable<Parameters<typeof VscodeSessionHost.create>[0]["readFileExecutor"]>

export interface SdkSessionLifecycleOptions {
	/** Cline Cubed: Plan or Act for the named chat; each chat has its own. Absent: the stored mode. */
	getChatMode?: (sessionId: string | undefined) => Mode
	mcpHub: McpHub
	requestToolApproval: RequestToolApprovalHandler
	askQuestion: AskQuestionHandler
	/** Custom `editor` executor (diff-view edit pipeline); replaces the SDK's disk writer. */
	editorExecutor?: EditorExecutorHandler
	/** Custom `apply_patch` executor (reverts the diff preview, then applies via the SDK default). */
	applyPatchExecutor?: ApplyPatchExecutorHandler
	/** Custom `read_files` executor (resolves relative paths against the workspace root). */
	readFileExecutor?: ReadFileExecutorHandler
	onSessionEvent: (event: CoreSessionEvent) => void
	/** Lazy factory for the VscodeTerminalManager (foreground terminal support). */
	getTerminalManager?: () => VscodeTerminalManager
	/** Registry of in-flight foreground executions for "Proceed While Running". */
	foregroundCommands?: SdkForegroundCommandCoordinator
	/** Resolves once the applicable remote config is ready for a new SDK session. */
	beforeStartSession?: () => Promise<void>
	/** Returns the latest prepared remote-config integration, if remote config is active. */
	getRemoteConfigIntegration?: () => PreparedRemoteConfigCoreIntegration | undefined
	/** Shared SDK telemetry service owned by SdkController. */
	telemetry?: ITelemetryService
	onSendStart?: (sessionId: string) => void
	onSendComplete: (sessionId: string) => Promise<void> | void
	onSendError: (error: unknown, sessionId: string) => Promise<void> | void
	/**
	 * Returns (and clears) a pending user-initiated plan/act switch recorded by
	 * SdkModeCoordinator for this session, so fireAndForgetSend — the single
	 * funnel for outbound turn sends — can stamp a <mode_notice> onto the next
	 * message. Consumed exactly once; null when no switch is pending.
	 */
	consumeModeSwitchNotice?: (sessionId: string) => ModeSwitchNotice | null
	/** Cline Cubed: whether "Suggest a consent reply" is on; asked on every send. */
	consentReminderEnabled?: () => boolean
	/** Cline Cubed: whether the main model describes the chat's pictures in its reply; asked on every send. */
	imageDescriptionReminderEnabled?: (sessionId: string) => boolean
	/** Cline Cubed: called when a session is ended/stopped, so owners can drop
	 *  per-session bookkeeping (task proxies, turn-state trackers). */
	onSessionEnded?: (sessionId: string) => void
	/**
	 * Cline Cubed: fires when a session's STOP has fully landed — its terminal status and end
	 * time are on disk. Every ender funnels through here, so a state post wired to this hook
	 * refreshes the history lists with the row that just landed instead of racing the write
	 * (the X, tab close, sidebar close, new-task-over-old, retarget, settings toggle — and the
	 * awaitStop timeout leak — all in one place).
	 */
	onSessionStopped?: (sessionId: string) => void
	onDidBecomeIdle?: () => void
	/** Cline Cubed: the current mode's model settings, as a key, recorded on each session it starts. */
	readModelSettings?: () => string | undefined
}

/**
 * Cline Cubed: the session id a mistake-limit context belongs to.
 *
 * The SDK's ConsecutiveMistakeLimitContext carries no session identity, so the id is stamped on
 * as the session starts (see {@link bindMistakeLimitToSession}) and read back through this key.
 */
export const MISTAKE_LIMIT_SESSION_ID = "__clineCubedSessionId"

/** A mistake-limit context carrying the session it belongs to. */
export type MistakeLimitContextWithSession = { [MISTAKE_LIMIT_SESSION_ID]?: string }

/** Read the session a mistake-limit context was stamped with, if any. */
export function mistakeLimitSessionId(context: unknown): string | undefined {
	const stamped = (context as MistakeLimitContextWithSession | undefined)?.[MISTAKE_LIMIT_SESSION_ID]
	return typeof stamped === "string" && stamped.trim() ? stamped.trim() : undefined
}

/**
 * Cline Cubed: bind a session config's mistake-limit callback to ONE session.
 *
 * Chats run side by side, so the error row a limit produces must land in the chat whose run hit
 * the limit. The context itself names no session, and by the time the callback fires the focused
 * chat may be a different conversation entirely — so the id is captured here, at start, where it
 * is known for certain. Returns the config unchanged when it declares no callback.
 */
function bindMistakeLimitToSession<T extends { onConsecutiveMistakeLimitReached?: unknown }>(config: T, sessionId: string): T {
	const handler = config.onConsecutiveMistakeLimitReached
	if (typeof handler !== "function") {
		return config
	}
	return {
		...config,
		onConsecutiveMistakeLimitReached: (context: object) =>
			(handler as (c: object) => unknown)({ ...context, [MISTAKE_LIMIT_SESSION_ID]: sessionId }),
	}
}

export class SdkSessionLifecycle {
	private activeSession: ActiveSession | undefined
	/** Cline Cubed: ALL live sessions, keyed by sessionId. The SDK core already runs
	 *  multiple sessions concurrently (`sessions = new Map` in LocalRuntimeHost); this map lets
	 *  the fork keep every session alive instead of stopping one when another starts.
	 *  `activeSession` is the FOCUSED session for the fork's bookkeeping; every session in the
	 *  map keeps streaming independently. Sessions stop only on explicit close/dispose. */
	private readonly sessions = new Map<string, ActiveSession>()
	private sharedHost: SdkSessionHost | undefined
	private sharedHostPromise: Promise<SdkSessionHost> | undefined
	private sharedHostUnsubscribe: (() => void) | undefined
	/**
	 * Stops still in flight, keyed by sessionId. Mode/MCP rebuilds and
	 * follow-up resumes reuse the sessionId of the session they replace, and
	 * core cleanup is keyed by sessionId, so a same-id start that overlaps a
	 * stop would be torn down by the old session's late cleanup.
	 * startNewSession consults this map to enforce stop-before-start, the same
	 * sequencing the CLI uses.
	 */
	private readonly pendingStops = new Map<string, Promise<void>>()

	constructor(private readonly options: SdkSessionLifecycleOptions) {}

	getActiveSession(): ActiveSession | undefined {
		return this.activeSession
	}

	setRunning(isRunning: boolean, sessionId?: string): void {
		// Cline Cubed: set the flag on the TARGET session (default: the focused one).
		const session = sessionId ? this.sessions.get(sessionId) : this.activeSession
		if (!session || session.isRunning === isRunning) {
			return
		}
		session.isRunning = isRunning
		if (!isRunning) {
			this.options.onDidBecomeIdle?.()
		}
	}

	/**
	 * Cline Cubed: the live session for `sessionId`, if it is still running in the map.
	 * Unlike the classic single-session path, a live session is NOT restarted to be acted on —
	 * it is merely focused, so it keeps its in-flight state.
	 */
	getLiveSession(sessionId: string): ActiveSession | undefined {
		return this.sessions.get(sessionId)
	}

	/**
	 * Cline Cubed: the ids of every live session, snapshotted — for events that legitimately
	 * apply to ALL chats (a managed-config change), so each can be ended by id through the
	 * funnel instead of ending whichever session happens to be focused.
	 */
	getLiveSessionIds(): string[] {
		return [...this.sessions.keys()]
	}

	/**
	 * Cline Cubed: focus an existing live session WITHOUT stopping any other session.
	 * Every session in the map keeps streaming; only the fork's bookkeeping focus changes.
	 */
	focusSession(sessionId: string): ActiveSession | undefined {
		const session = this.sessions.get(sessionId)
		if (session) {
			this.activeSession = session
		}
		return session
	}

	/**
	 * Cline Cubed: END the NAMED session. `sessionId` is required — a function that ends a
	 * session must be told which one; there is no focused-session default (Doug's ruling,
	 * 2026-08-31: no session action without a session id). The session is removed from the
	 * live map; the focused ref clears only when it pointed at this session. Other live
	 * sessions keep streaming.
	 *
	 * `continues`: the chat restarts under the same id straight after (a model, mode, MCP or
	 * terminal-mode change), so `onSessionEnded` is skipped and the chat keeps its task proxy,
	 * turn tracker and translator.
	 */
	async endSession(
		reason: string,
		options: { sessionId: string; awaitStop?: boolean; timeoutMs?: number; continues?: boolean },
	): Promise<ActiveSession | undefined> {
		const session = this.sessions.get(options.sessionId)
		if (!session) {
			return undefined
		}
		if (this.activeSession === session) {
			this.activeSession = undefined
		}
		this.sessions.delete(session.sessionId)
		if (!options.continues) {
			this.options.onSessionEnded?.(session.sessionId)
		}

		this.safeUnsubscribe(session, reason)
		const stopPromise = this.trackSessionStop(session.sdkHost, session.sessionId, reason)
		// See onSessionStopped: the post that follows the LANDED write, for every ender.
		void stopPromise.then(() => this.options.onSessionStopped?.(session.sessionId))
		if (options.awaitStop) {
			const timeoutMs = options.timeoutMs ?? 3000
			const stopped = await this.waitForStop(stopPromise, timeoutMs)
			if (!stopped) {
				Logger.warn(
					`[SdkController] Timed out stopping SDK session ${session.sessionId} after ${timeoutMs}ms (${reason})`,
				)
			}
		}
		return session
	}

	/**
	 * Resolves once any in-flight stop for `sessionId` has settled. Callers that
	 * start a session outside startNewSession (e.g. on an isolated host) must
	 * wait here first, or the old session's late cleanup tears down the new one.
	 */
	async waitForPendingStop(sessionId: string): Promise<void> {
		const pendingStop = this.pendingStops.get(sessionId)
		if (pendingStop) {
			Logger.log(`[SdkController] Waiting for session ${sessionId} to stop before restarting it`)
			await pendingStop
		}
	}

	/** Cline Cubed: every live session, the active one included. */
	listSessions(): ActiveSession[] {
		return [...this.sessions.values()]
	}

	async updateActiveSessionModel(modelId: string): Promise<boolean> {
		const activeSession = this.activeSession
		if (!activeSession?.sdkHost.updateSessionModel) {
			return false
		}

		await activeSession.sdkHost.updateSessionModel(activeSession.sessionId, modelId)
		return true
	}

	async startNewSession(
		startInput: Parameters<VscodeSessionHost["start"]>[0],
		// Cline Cubed: `takeFocus: false` starts the session without making it the focused one. It
		// is for a chat rebuilt by its id while another chat has the focus (replaceActiveSession).
		options: { takeFocus?: boolean } = {},
	): Promise<{ startResult: StartSessionResult; sdkHost: SdkSessionHost }> {
		// Cline Cubed: a new session does NOT stop any other session — the SDK core runs
		// multiple sessions concurrently, so chats stream independently.

		// Same-id starts must wait for the previous session's stop to finish;
		// see pendingStops. A fresh id cannot conflict, so it never waits.
		const requestedSessionId = startInput.config?.sessionId?.trim()
		if (requestedSessionId) {
			await this.waitForPendingStop(requestedSessionId)
		}

		const autoApprovalSettings = StateManager.get().getGlobalSettingsKey("autoApprovalSettings")
		const toolPolicies = autoApprovalSettings ? buildToolPolicies(autoApprovalSettings, this.options.mcpHub) : undefined

		const sdkHost = await this.getOrCreateSharedHost()

		// Cline Cubed: the mistake-limit callback's context carries no session identity, so bind
		// it to THIS session as the session starts — the one moment the id is known for certain.
		// Without it the resulting error row is attributed to whichever chat is focused when the
		// limit trips, which puts one chat's error in another chat's transcript.
		const config = requestedSessionId ? bindMistakeLimitToSession(startInput.config, requestedSessionId) : startInput.config

		// Read beside the start, from the same stored settings the session's config was built from.
		const builtModelSettings = this.options.readModelSettings?.()
		const startResult = await sdkHost.start({
			...startInput,
			config,
			...(toolPolicies ? { toolPolicies } : {}),
		})
		const started: ActiveSession = {
			builtModelSettings,
			sessionId: startResult.sessionId,
			startConfig: startInput.config
				? {
						providerId: startInput.config.providerId,
						modelId: startInput.config.modelId,
					}
				: undefined,
			sdkHost,
			unsubscribe: () => {},
			startResult,
			isRunning: true,
		}
		if (options.takeFocus !== false) {
			this.activeSession = started
		}
		// V7: keep every live session in the map so none is stopped when another focuses.
		this.sessions.set(startResult.sessionId, started)

		return { startResult, sdkHost }
	}

	async replaceActiveSession(options: {
		expectedSession: ActiveSession
		startInput: Parameters<VscodeSessionHost["start"]>[0]
		initialMessages?: Parameters<VscodeSessionHost["start"]>[0]["initialMessages"]
		disposeReason: string
		/**
		 * Cline Cubed: allows `expectedSession` to be a live session that is NOT the focused one.
		 * It is then replaced in place, under its own id, and the focus stays on the chat that has
		 * it. Without this, only the focused session is replaced, as before.
		 */
		keepFocusElsewhere?: boolean
	}): Promise<
		| {
				oldSessionId: string
				startResult: StartSessionResult
				sdkHost: SdkSessionHost
		  }
		| undefined
	> {
		const expected = options.expectedSession
		const replacingUnfocused =
			options.keepFocusElsewhere === true &&
			this.activeSession !== expected &&
			this.sessions.get(expected.sessionId) === expected
		const oldSession = replacingUnfocused ? expected : this.activeSession
		if (!oldSession || oldSession !== expected || oldSession.isRunning) {
			return undefined
		}

		const { sessionId: oldSessionId } = oldSession

		// No need to await the stop here: callers reuse oldSessionId in the
		// startInput, and startNewSession waits on the pending stop for it.
		await this.endSession(options.disposeReason, { sessionId: oldSessionId, continues: true })

		const { startResult, sdkHost } = await this.startNewSession(
			{
				...options.startInput,
				...(options.initialMessages ? { initialMessages: options.initialMessages } : {}),
			},
			{ takeFocus: !replacingUnfocused },
		)
		this.setRunning(false, startResult.sessionId)

		return { oldSessionId, startResult, sdkHost }
	}

	async restoreActiveSession(input: RestoreInput): Promise<RestoreResult> {
		const activeSession = this.activeSession
		if (!activeSession) {
			throw new Error("No active SDK session to restore")
		}

		const sourceSessionId = activeSession.sessionId
		const restored = await activeSession.sdkHost.restore(input)
		if (!restored.startResult || !restored.sessionId) {
			return restored
		}

		this.activeSession = {
			...activeSession,
			sessionId: restored.sessionId,
			startConfig: input.start?.config
				? {
						providerId: input.start.config.providerId,
						modelId: input.start.config.modelId,
					}
				: activeSession.startConfig,
			startResult: restored.startResult,
			isRunning: false,
		}
		// V7: keep the live map in sync — the source is gone, the restored session takes its place.
		this.sessions.delete(sourceSessionId)
		this.sessions.set(restored.sessionId, this.activeSession)

		if (restored.sessionId !== sourceSessionId) {
			this.sessions.delete(sourceSessionId)
			this.options.onSessionEnded?.(sourceSessionId)
			const stopPromise = this.trackSessionStop(activeSession.sdkHost, sourceSessionId, "restoreActiveSession")
			void stopPromise.then(() => this.options.onSessionStopped?.(sourceSessionId))
			stopPromise.catch((error) => {
				Logger.warn(`[SdkController] Failed to stop source session after checkpoint restore: ${sourceSessionId}`, error)
			})
		}

		return restored
	}

	async dispose(reason = "SdkSessionLifecycle.dispose"): Promise<void> {
		// Cline Cubed: stop EVERY live session, not just the focused one.
		for (const sessionId of [...this.sessions.keys()]) {
			await this.endSession(reason, { awaitStop: true, sessionId })
		}
		this.activeSession = undefined

		const sharedHost = this.sharedHost ?? (await this.sharedHostPromise?.catch(() => undefined))
		this.sharedHost = undefined
		this.sharedHostPromise = undefined
		this.sharedHostUnsubscribe?.()
		this.sharedHostUnsubscribe = undefined
		await sharedHost?.dispose(reason)
	}

	private createSafeUnsubscribe(unsubscribe: () => void, label: string): () => void {
		let unsubscribed = false
		return () => {
			if (unsubscribed) {
				return
			}
			unsubscribed = true
			try {
				unsubscribe()
			} catch (error) {
				Logger.warn(`[SdkController] Failed to unsubscribe SDK session listener (${label}):`, error)
			}
		}
	}

	private safeUnsubscribe(activeSession: ActiveSession, reason: string): void {
		activeSession.unsubscribe()
		Logger.debug(`[SdkController] Unsubscribed SDK session listener: ${activeSession.sessionId} (${reason})`)
	}

	private ensureSharedHostSubscription(sdkHost: SdkSessionHost): void {
		if (this.sharedHostUnsubscribe) {
			return
		}
		this.sharedHostUnsubscribe = this.createSafeUnsubscribe(sdkHost.subscribe(this.options.onSessionEvent), "shared-host")
	}

	/**
	 * Starts the session's stop and records it in pendingStops until it
	 * settles. The returned promise never rejects.
	 */
	private trackSessionStop(sdkHost: SdkSessionHost, sessionId: string, reason: string): Promise<void> {
		const startedAt = Date.now()
		const stopPromise = sdkHost
			.stop(sessionId)
			.then(() => {
				const elapsed = Date.now() - startedAt
				if (elapsed > 250) {
					Logger.log(`[SdkController] SDK session ${sessionId} stopped in ${elapsed}ms (${reason})`)
				}
			})
			.catch((error: unknown) => {
				Logger.warn(`[SdkController] Failed to stop SDK session ${sessionId} (${reason}):`, error)
			})
			.finally(() => {
				if (this.pendingStops.get(sessionId) === stopPromise) {
					this.pendingStops.delete(sessionId)
				}
			})
		this.pendingStops.set(sessionId, stopPromise)
		return stopPromise
	}

	private async waitForStop(stopPromise: Promise<void>, timeoutMs: number): Promise<boolean> {
		let timeoutHandle: ReturnType<typeof setTimeout> | undefined
		try {
			const timeout = new Promise<"timeout">((resolve) => {
				timeoutHandle = setTimeout(() => resolve("timeout"), timeoutMs)
			})
			const result = await Promise.race([stopPromise.then(() => "stopped" as const), timeout])
			return result === "stopped"
		} finally {
			clearTimeout(timeoutHandle)
		}
	}

	private async getOrCreateSharedHost(): Promise<SdkSessionHost> {
		if (this.sharedHost) {
			this.ensureSharedHostSubscription(this.sharedHost)
			return this.sharedHost
		}
		if (!this.sharedHostPromise) {
			// Host-lifetime dependencies only. Anything task/session-specific must be
			// supplied to sdkHost.start(...), otherwise it can leak across reused sessions.
			this.sharedHostPromise = VscodeSessionHost.create({
				mcpHub: this.options.mcpHub,
				requestToolApproval: this.options.requestToolApproval,
				askQuestion: this.options.askQuestion,
				editorExecutor: this.options.editorExecutor,
				applyPatchExecutor: this.options.applyPatchExecutor,
				readFileExecutor: this.options.readFileExecutor,
				getTerminalManager: this.options.getTerminalManager,
				foregroundCommands: this.options.foregroundCommands,
				beforeStartSession: this.options.beforeStartSession,
				getRemoteConfigIntegration: this.options.getRemoteConfigIntegration,
				telemetry: this.options.telemetry,
			})
				.then((sdkHost) => {
					this.ensureSharedHostSubscription(sdkHost)
					this.sharedHost = sdkHost
					return sdkHost
				})
				.finally(() => {
					this.sharedHostPromise = undefined
				})
		}
		return this.sharedHostPromise
	}

	fireAndForgetSend(
		sdkHost: SdkSessionHost,
		sessionId: string,
		prompt: string,
		images?: string[],
		files?: string[],
		delivery?: "queue" | "steer",
	): void {
		// Captured by object identity, not sessionId: rebuilds (mode change) reuse
		// the same sessionId for the replacement session, so only reference
		// equality can tell this send's session apart from a successor. If the
		// session was replaced by the time the send settles, the settle callbacks
		// must not run bookkeeping against the successor (e.g. flipping a live
		// auto-continued run to isRunning=false, which makes the event coordinator
		// treat the new turn's completion as a cancelled-turn straggler).
		// Cline Cubed: snapshot THIS SEND'S session, not whichever session happens to be focused.
		// Chats run side by side, so the focused session is unrelated to where this send belongs;
		// comparing against it would discard the completion callbacks of every background chat.
		const sessionAtSend = this.sessions.get(sessionId)
		// A chat with no model still opens, but it cannot send. If a model has been chosen
		// since it started, adopt it; otherwise stop before any request and tell that chat why.
		const startConfig = sessionAtSend?.startConfig
		if (startConfig?.modelId === NO_MODEL_SELECTED_ID) {
			const stateManager = StateManager.get()
			const mode = this.options.getChatMode
				? this.options.getChatMode(sessionId)
				: stateManager.getGlobalSettingsKey("mode") === "plan"
					? "plan"
					: "act"
			const chosenModelId = startConfig.providerId
				? readStoredModeModelId(stateManager.getApiConfiguration(), startConfig.providerId, mode)
				: undefined
			if (chosenModelId && sdkHost.updateSessionModel) {
				void sdkHost
					.updateSessionModel(sessionId, chosenModelId)
					.then(() => {
						startConfig.modelId = chosenModelId
						this.fireAndForgetSend(sdkHost, sessionId, prompt, images, files, delivery)
					})
					.catch(async (error: unknown) => {
						Logger.error("[SdkController] Failed to apply the selected model:", error)
						this.setRunning(false, sessionId)
						await this.options.onSendError(error, sessionId)
					})
				return
			}
			this.setRunning(false, sessionId)
			void Promise.resolve(
				this.options.onSendError(new MissingModelError(mode === "plan" ? "Plan" : "Act"), sessionId),
			).catch((error) => Logger.error("[SdkController] Failed to report the missing model:", error))
			return
		}
		const isSuperseded = (label: string): boolean => {
			// A send is superseded only when ITS OWN session was stopped or replaced.
			if (this.sessions.get(sessionId) === sessionAtSend) {
				return false
			}
			Logger.debug(`[SdkController] Ignoring ${label} of superseded send for session: ${sessionId}`)
			return true
		}
		// Mark a preceding user-initiated mode switch on this message so the model
		// sees exactly when the rules changed, instead of only inferring it from
		// the user_input mode attribute flipping (mirrors the CLI's
		// run-interactive stamping). The notice survives prepareTurnInput's
		// normalizeUserInput sanitize and is hidden from display surfaces by
		// stripModeNotices.
		const notice = this.options.consumeModeSwitchNotice?.(sessionId)
		// Cline Cubed: while the suggested consent reply is on, a short reminder follows the user's
		// text, so the instruction is the last thing the model reads however long the chat is.
		// Cline Cubed: a message with pictures sent while the main model describes them also carries
		// a short reminder of the description instruction, for the same reason.
		const describedPrompt =
			images && images.length > 0 && this.options.imageDescriptionReminderEnabled?.(sessionId)
				? withImageDescriptionReminder(prompt)
				: prompt
		const remindedPrompt = this.options.consentReminderEnabled?.() ? withConsentReminder(describedPrompt) : describedPrompt
		const noticedPrompt = notice ? `${formatModeSwitchNotice(notice.from, notice.to)}\n${remindedPrompt}` : remindedPrompt
		this.options.onSendStart?.(sessionId)
		sdkHost
			.send({
				sessionId,
				prompt: noticedPrompt,
				userImages: images,
				userFiles: files,
				delivery,
			})
			.then(async () => {
				if (delivery === "queue" || delivery === "steer") {
					Logger.log(`[SdkController] Message queued for session: ${sessionId}`)
					return
				}
				if (isSuperseded("completion")) {
					return
				}
				Logger.log(`[SdkController] Agent turn completed for session: ${sessionId}`)
				this.setRunning(false, sessionId)
				await this.options.onSendComplete(sessionId)
			})
			.catch(async (error: unknown) => {
				if (isAbortError(error)) {
					Logger.debug(`[SdkController] Agent turn aborted (expected): ${sessionId}`)
					return
				}
				if (isSuperseded("failure")) {
					return
				}
				Logger.error("[SdkController] Agent turn failed:", error)
				this.setRunning(false, sessionId)
				await this.options.onSendError(error, sessionId)
			})
	}
}

export function isAbortError(error: unknown): boolean {
	if (error instanceof Error) {
		return error.name === "AbortError" || error.message.toLowerCase().includes("aborted")
	}
	return false
}
