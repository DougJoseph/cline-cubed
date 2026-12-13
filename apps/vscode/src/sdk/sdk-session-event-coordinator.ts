import type { AgentEvent, CoreSessionEvent } from "@cline/core"
import type { MessageWithMetadata as SdkMessage } from "@cline/llms"
import type { Mode } from "@shared/storage/types"
import { refreshClineRecommendedModels } from "@/core/controller/models/refreshClineRecommendedModels"
import type { StateManager } from "@/core/storage/StateManager"
import { CLINE_RECOMMENDED_MODELS_FALLBACK } from "@/shared/cline/recommended-models"
import type { ClineApiReqInfo, TurnPhase } from "@/shared/ExtensionMessage"
import { Logger } from "@/shared/services/Logger"
import { isClineManagedProvider } from "@/shared/utils/cline"
import type { MessageTranslatorState, TranslationResult } from "./message-translator"
import { translateSessionEvent } from "./message-translator"
import { PROVIDER_FAILURE_ERROR_TYPE, PROVIDER_FAILURE_PHASE, type ProviderFailureTelemetry } from "./provider-failure-telemetry"
import type { SdkMessageCoordinator } from "./sdk-message-coordinator"
import type { SdkSessionLifecycle } from "./sdk-session-lifecycle"
import type { SdkTaskHistory } from "./sdk-task-history"
import type { SdkSessionHost } from "./session-host"
import type { TaskProxy } from "./task-proxy"

function normalizeModelId(modelId: string): string {
	return modelId.trim().toLowerCase()
}

type AgentFailureTelemetry = Pick<ProviderFailureTelemetry, "sessionId" | "error" | "errorType"> | undefined

export interface SdkSessionEventCoordinatorOptions {
	/** Cline Cubed: Plan or Act for the named chat; each chat has its own. Absent: the stored mode. */
	getChatMode?: (sessionId: string | undefined) => Mode
	/**
	 * Cline Cubed: the translator belonging to a session. Chats stream side by side, and the
	 * translator holds single-stream bookkeeping, so each session translates through its own.
	 *
	 * This is the ONLY way to reach a translator from here. A `messageTranslatorState` field —
	 * the focused chat's translator, from the single-chat design — sat beside it unread until
	 * 2026-08-28 and was deleted: it read like the right object and silently was not, which is
	 * exactly the mistake two of this file's own tests had made.
	 */
	getTranslatorFor: (sessionId?: string) => MessageTranslatorState
	sessions: SdkSessionLifecycle
	messages: SdkMessageCoordinator
	taskHistory: SdkTaskHistory
	getTask: () => TaskProxy | undefined
	/** Cline Cubed: post state for a SPECIFIC session (undefined = focused). */
	postStateToWebview: (sessionId?: string) => Promise<void>
	stateManager?: StateManager
	translateSessionEvent?: (event: CoreSessionEvent, state: MessageTranslatorState) => TranslationResult
	isClineFreeModel?: () => Promise<boolean>
	/**
	 * Set the authoritative UI turn phase. Called as the agent streams (streaming), on a
	 * completed turn (completed if attempt_completion was used, else awaiting_followup), and on
	 * error. `sessionId` targets a specific session's tracker (V7); undefined targets the
	 * focused session. Optional for tests.
	 */
	setTurnPhase?: (phase: TurnPhase, anchorTs?: number, sessionId?: string) => void
	/** Current authoritative UI turn phase for a session, from the controller's trackers. */
	getTurnPhase?: (sessionId?: string) => TurnPhase
	captureProviderApiError?: (event: ProviderFailureTelemetry) => void
	beginProviderFailureTelemetryTurn?: () => void
}

export class SdkSessionEventCoordinator {
	private readonly translateSessionEvent: (event: CoreSessionEvent, state: MessageTranslatorState) => TranslationResult

	constructor(private readonly options: SdkSessionEventCoordinatorOptions) {
		this.translateSessionEvent = options.translateSessionEvent ?? translateSessionEvent
	}

	async handleSessionEvent(event: CoreSessionEvent): Promise<void> {
		this.logQueueEvents(event)

		const sessionId = event.payload.sessionId
		// Cline Cubed: sessions coexist — accept events for ANY live session. Only events for
		// sessions that are no longer live (closed/replaced) are stale stragglers and dropped.
		const session = this.options.sessions.getLiveSession(sessionId)
		if (!session) {
			Logger.debug(`[SdkController] Ignoring event for closed/replaced session ${sessionId}`)
			return
		}

		if (event.type === "pending_prompts") {
			this.options.postStateToWebview(sessionId).catch((err) => {
				Logger.error("[SdkController] Failed to post pending-prompt state update:", err)
			})
		}

		// Cline Cubed: translate through the EVENT'S OWN session, so concurrent streams cannot
		// overwrite each other's in-flight rows.
		const translator = this.options.getTranslatorFor(sessionId)
		const result = this.translateSessionEvent(event, translator)
		const agentFailure = this.getAgentFailureTelemetry(event)
		if (agentFailure && !translator.isSuppressedToolApprovalDenial(agentFailure.error)) {
			this.options.captureProviderApiError?.({
				sessionId: agentFailure.sessionId,
				error: agentFailure.error,
				errorType: agentFailure.errorType,
				failurePhase: PROVIDER_FAILURE_PHASE.STREAMING,
			})
		}
		if (event.type === "pending_prompt_submitted") {
			this.options.beginProviderFailureTelemetryTurn?.()
			translator.clearTurnOutcome()
			this.options.sessions.setRunning(true, sessionId)
			this.options.setTurnPhase?.(PROVIDER_FAILURE_PHASE.STREAMING, undefined, sessionId)
		}
		const zeroCostPromise = this.zeroCostForFreeClineModel(result, sessionId)
		if (zeroCostPromise) {
			await zeroCostPromise
		}

		if (!session.isRunning && result.messages.length > 0) {
			result.messages = result.messages.filter(
				(m) => !(m.type === "ask" && (m.ask === "completion_result" || m.ask === "resume_completed_task")),
			)
		}

		if (result.messages.length > 0) {
			this.options.messages.appendAndEmit(result.messages, event)
		}

		if (result.sessionEnded || result.turnComplete) {
			// Authoritative UI phase at turn end. If the completion tool was used this turn
			// the phase is "completed" (green box + Start New Task); otherwise the agent
			// simply stopped and is waiting for the user ("awaiting_followup"). Error turns
			// are surfaced as the error phase. The webview reads this, not the array tail.
			//
			// EXCEPTION: a turn-complete from a turn that was cancelled (cancelTask set phase
			// "resumable" and aborted) is a straggler. Overwriting it here would clobber
			// "resumable" with "awaiting_followup"/"completed" and the footer would lose the
			// Resume Task button (showing the scroll-arrow default instead), so the cancel-set
			// phase is preserved. Check the phase itself, not just isRunning: when the SDK
			// drains a queued prompt at turn end, the PREVIOUS turn's send promise settles
			// after the new turn already started and its completion bookkeeping flips
			// isRunning back to false mid-turn (see fireAndForgetSend). Keying on isRunning
			// alone made the queued turn's real completion look like this straggler, leaving
			// the phase stuck on "streaming" (endless Thinking).
			const cancelledStraggler = !session.isRunning && this.options.getTurnPhase?.(sessionId) === "resumable"
			if (cancelledStraggler) {
				Logger.debug("[SdkController] turn-complete straggler after cancel; preserving resumable phase")
			} else if (translator.wasErrorSeen()) {
				// The turn surfaced a provider error (ask:"api_req_failed" was emitted) —
				// offer error recovery (Retry / Start New Task), not the followup state.
				this.options.setTurnPhase?.("error", undefined, sessionId)
			} else if (translator.wasAttemptCompletionSeen()) {
				this.options.setTurnPhase?.("completed", undefined, sessionId)
			} else {
				this.options.setTurnPhase?.("awaiting_followup", undefined, sessionId)
			}
			if (!cancelledStraggler) {
				this.rememberTurnOutcome(sessionId, session, translator)
			}

			this.options.sessions.setRunning(false, sessionId)
		}

		if (result.usage && session.startResult) {
			// Cline Cubed: the state post below races this unawaited write — it reads the store
			// before the row lands, ships the stale history list, and nothing posts again. Post
			// once more when the write completes, so every history list gets the row that just
			// landed. The debouncer coalesces, so this costs one extra push per turn.
			Promise.resolve(this.options.taskHistory.updateTaskUsage(sessionId, result.usage))
				.then(() => this.options.postStateToWebview(sessionId))
				.catch((error) => {
					Logger.error("[SdkController] Failed to persist task usage:", error)
				})
		}

		// Post state when there are messages to ship OR when the turn ended. A clean turn end's
		// `done` event carries no transcript message, yet the authoritative phase just changed to
		// completed/awaiting_followup/error above; without posting here the webview would stay on
		// the prior phase (footer stuck on the streaming/scroll state). The webview reducer gates
		// turnState by seq, so an extra no-message post is safe. (V7: posted for THIS session.)
		//
		// Cline Cubed: while a reply streams, an event whose messages are ALL still-streaming pieces
		// (`partial === true`) posts nothing here. Stock Cline posted the chat's whole state after every
		// piece, so a chat holding photos was rebuilt and sent (9 MB or more) dozens of times a second,
		// back to back, because building it takes longer than the 50 ms debounce. Each piece already
		// reaches the chat view through the partial-message stream (`SdkMessageCoordinator.appendAndEmit`
		// above, which emits it to the listeners, and `WebviewGrpcBridge`, which sends it), so the
		// whole-state push per piece carried nothing about the reply. The whole state is still posted at
		// turn start and end, when any message in the event is not partial (a piece finishing), for a
		// queued prompt, and when usage arrives (that post is made above, when the history row lands).
		const onlyStreamingPieces = result.messages.length > 0 && result.messages.every((message) => message.partial === true)
		const turnStateChanged = result.sessionEnded || result.turnComplete || event.type === "pending_prompt_submitted"
		if (turnStateChanged || (result.messages.length > 0 && !onlyStreamingPieces)) {
			this.options.postStateToWebview(sessionId).catch((err) => {
				Logger.error("[SdkController] Failed to post state after event:", err)
			})
		}
	}

	private getAgentFailureTelemetry(event: CoreSessionEvent): AgentFailureTelemetry {
		if (event.type !== "agent_event") {
			return undefined
		}

		const agentEvent: AgentEvent = event.payload.event
		if (agentEvent.type === "error") {
			if (agentEvent.error == null) {
				return undefined
			}
			// Only terminal failures are provider failures. `recoverable: true`
			// error events are in-run notices — the MistakeTracker emits one for
			// EVERY recorded mistake (with the tool/mistake details as the
			// message, e.g. "2 tool call(s) failed: [shell] ...") and hook
			// failures surface the same way. Counting those here misclassified
			// tool noise as provider API errors and inflated the SDK bundle's
			// error rate ~9x vs legacy in the A/B rollout dashboards. Genuine
			// run failures (run-failed) always carry `recoverable: false`.
			if (agentEvent.recoverable !== false) {
				return undefined
			}
			return {
				sessionId: event.payload.sessionId,
				error: agentEvent.error,
				errorType: PROVIDER_FAILURE_ERROR_TYPE.SDK_AGENT_ERROR,
			}
		}
		if (agentEvent.type === "done" && agentEvent.reason === "error") {
			const errorMessage = agentEvent.text.trim() || "SDK agent finished with error"
			return {
				sessionId: event.payload.sessionId,
				error: errorMessage,
				errorType: PROVIDER_FAILURE_ERROR_TYPE.SDK_AGENT_DONE_ERROR,
			}
		}
		return undefined
	}

	/**
	 * Cline Cubed: keeps how this turn ended in the chat's stored record (`turn-outcomes.ts`), so a
	 * reload draws its card or its error as it was drawn live. The outcome is taken now, before the
	 * next turn clears it; the messages are read from the live session, which holds the turn even
	 * when the stored transcript lags. Not awaited: the turn's end is not held up by the write.
	 */
	private rememberTurnOutcome(
		sessionId: string,
		session: { sdkHost: SdkSessionHost },
		translator: MessageTranslatorState,
	): void {
		const outcome = translator.turnOutcome()
		if (!outcome) {
			return
		}
		const host = session.sdkHost
		Promise.resolve(host.readLiveMessages ? host.readLiveMessages(sessionId) : host.readMessages(sessionId))
			.then((messages) => this.options.taskHistory.rememberTurnOutcome(sessionId, messages as SdkMessage[], outcome))
			.catch((error) => {
				// UNGATED: this turn's card or error will be missing after a reload.
				Logger.error(`[SdkController] Failed to keep a turn's outcome for ${sessionId}:`, error)
			})
	}

	private zeroCostForFreeClineModel(result: TranslationResult, sessionId: string): Promise<void> | undefined {
		const hasUsageCost = typeof result.usage?.totalCost === "number" && result.usage.totalCost !== 0
		const hasMessageCost = result.messages.some((message) => {
			if (message.type !== "say" || message.say !== "api_req_started" || !message.text) {
				return false
			}
			try {
				const info = JSON.parse(message.text) as ClineApiReqInfo
				return typeof info.cost === "number" && info.cost !== 0
			} catch {
				return false
			}
		})

		if (!hasUsageCost && !hasMessageCost) {
			return undefined
		}

		return (async () => {
			if (!(await this.isCurrentClineModelFree(sessionId))) {
				return
			}

			if (result.usage) {
				result.usage = { ...result.usage, totalCost: 0 }
			}

			result.messages = result.messages.map((message) => {
				if (message.type !== "say" || message.say !== "api_req_started" || !message.text) {
					return message
				}
				try {
					const info = JSON.parse(message.text) as ClineApiReqInfo
					if (typeof info.cost !== "number") {
						return message
					}
					return {
						...message,
						text: JSON.stringify({ ...info, cost: 0 } satisfies ClineApiReqInfo),
					}
				} catch {
					return message
				}
			})
		})()
	}

	private async isCurrentClineModelFree(sessionId: string): Promise<boolean> {
		if (this.options.isClineFreeModel) {
			return this.options.isClineFreeModel()
		}

		const stateManager = this.options.stateManager
		if (!stateManager) {
			return false
		}

		try {
			const apiConfig = stateManager.getApiConfiguration()
			const mode = this.modeFor(sessionId)
			const provider = mode === "plan" ? apiConfig.planModeApiProvider : apiConfig.actModeApiProvider
			// Free models are also selectable on ClinePass — they ride usage billing at $0
			if (!isClineManagedProvider(provider)) {
				return false
			}

			const modelId = this.getCurrentClineModelId(sessionId)
			if (!modelId) {
				return false
			}

			const normalizedModelId = normalizeModelId(modelId)
			const models = await refreshClineRecommendedModels()
			const freeIds = models.free.map((model) => normalizeModelId(model.id)).filter(Boolean)
			const resolvedFreeIds =
				freeIds.length > 0 ? freeIds : CLINE_RECOMMENDED_MODELS_FALLBACK.free.map((model) => normalizeModelId(model.id))
			return resolvedFreeIds.includes(normalizedModelId)
		} catch (error) {
			Logger.error("[SdkController] Failed to check Cline free model list:", error)
			const modelId = this.getCurrentClineModelId(sessionId)
			if (!modelId) {
				return false
			}
			const fallbackFreeIds = CLINE_RECOMMENDED_MODELS_FALLBACK.free.map((model) => normalizeModelId(model.id))
			return fallbackFreeIds.includes(normalizeModelId(modelId))
		}
	}

	/** Plan or Act for the chat; each chat has its own. */
	private modeFor(sessionId: string): Mode {
		if (this.options.getChatMode) {
			return this.options.getChatMode(sessionId)
		}
		return this.options.stateManager?.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
	}

	private getCurrentClineModelId(sessionId: string): string | undefined {
		const stateManager = this.options.stateManager
		if (!stateManager) {
			return undefined
		}
		const apiConfig = stateManager.getApiConfiguration()
		const mode = this.modeFor(sessionId)
		const provider = mode === "plan" ? apiConfig.planModeApiProvider : apiConfig.actModeApiProvider
		if (provider === "cline-pass") {
			return mode === "plan" ? apiConfig.planModeClinePassModelId : apiConfig.actModeClinePassModelId
		}
		return mode === "plan" ? apiConfig.planModeClineModelId : apiConfig.actModeClineModelId
	}

	private logQueueEvents(event: CoreSessionEvent): void {
		if (event.type === "pending_prompts") {
			const count = event.payload.prompts.length
			Logger.log(
				`[SdkController] Pending prompts updated: ${count} prompt(s) in queue for session ${event.payload.sessionId}`,
			)
			return
		}

		if (event.type === "pending_prompt_submitted") {
			Logger.log(
				`[SdkController] Pending prompt submitted: "${event.payload.prompt.substring(0, 80)}" for session ${event.payload.sessionId}`,
			)
		}
	}
}
