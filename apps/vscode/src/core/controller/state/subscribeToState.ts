import { CONVERSATION_FIELDS } from "@shared/conversation-snapshot"
import { EmptyRequest } from "@shared/proto/cline/common"
import { State } from "@shared/proto/cline/state"
import { telemetryService } from "@/services/telemetry"
import { ExtensionState } from "@/shared/ExtensionMessage"
import { Logger } from "@/shared/services/Logger"
import { sessionForStream, surfaceForStream } from "../chat-surfaces"
import { getRequestRegistry, StreamingResponseHandler } from "../grpc-handler"
import { Controller } from "../index"

// Keep track of active state subscriptions
const activeStateSubscriptions = new Set<StreamingResponseHandler<State>>()

/**
 * Subscribe to state updates
 * @param controller The controller instance
 * @param request The empty request
 * @param responseStream The streaming response handler
 * @param requestId The ID of the request (passed by the gRPC handler)
 */
export async function subscribeToState(
	controller: Controller,
	_request: EmptyRequest,
	responseStream: StreamingResponseHandler<State>,
	requestId?: string,
): Promise<void> {
	// Add this subscription to the active subscriptions
	activeStateSubscriptions.add(responseStream)

	// Register cleanup when the connection is closed
	const cleanup = () => {
		activeStateSubscriptions.delete(responseStream)
	}

	// Register the cleanup function with the request registry if we have a requestId
	if (requestId) {
		getRequestRegistry().registerRequest(requestId, cleanup, { type: "state_subscription" }, responseStream)
	}

	// Send the initial state — built for the session THIS surface is showing.
	//
	// The subscribing stream is already tagged with its chat surface (the gRPC layer tags it
	// before this handler runs), so a newly opened chat starts on the home instead of inheriting
	// whichever conversation happens to be focused.
	const surfaceSession = sessionForStream(responseStream)
	let initialState: ExtensionState | Partial<ExtensionState>
	if (surfaceSession === undefined) {
		// No surface identity — outside the per-surface model (standalone host, CLI, tests).
		initialState = await controller.getStateToPostToWebview()
	} else if (surfaceSession === null) {
		// A new chat: settings and UI state, but no conversation.
		initialState = forNewChatHome(await controller.getStateToPostToWebview())
	} else {
		initialState = await controller.getStateToPostToWebview(surfaceSession)
	}
	const initialStateJson = JSON.stringify(initialState)

	recordStateSizeTelemetry(Buffer.byteLength(initialStateJson, "utf8"))

	try {
		await responseStream(
			{
				stateJson: initialStateJson,
			},
			false, // Not the last message
		)
	} catch (error) {
		Logger.error("Error sending initial state:", error)
		activeStateSubscriptions.delete(responseStream)
	}
}

/**
 * Settings/model/UI state with no conversation: the form a surface gets when the snapshot was not
 * built for the chat it shows. The field list lives in shared/conversation-snapshot.ts — the
 * single source for the three-answer wire contract; deleting the keys (rather than sending empty
 * ones) lets the webview leave whatever it is displaying alone. It also drops the loading flag.
 */
function withoutConversation(state: ExtensionState): Partial<ExtensionState> {
	const copy: Record<string, unknown> = { ...state }
	for (const field of CONVERSATION_FIELDS) {
		delete copy[field]
	}
	delete copy.conversationLoading
	// Cline Cubed: each chat has its own mode, so a snapshot built for another chat's sake carries
	// none; the receiving surface keeps the mode it shows.
	delete copy.mode
	delete copy.autoApprovalSettings
	return copy as Partial<ExtensionState>
}

/**
 * Cline Cubed: the snapshot for a surface on the new-chat home — no conversation, and the mode a
 * new chat starts with (the one most recently chosen in any chat), not the mode of the chat the
 * snapshot was built for.
 */
function forNewChatHome(state: ExtensionState): Partial<ExtensionState> {
	const home = withoutConversation(state)
	const chatMode = state.chatModeDefault
	if (chatMode) {
		home.mode = chatMode.mode
		home.autoApprovalSettings = {
			...state.autoApprovalSettings,
			actions: { ...state.autoApprovalSettings.actions, ...chatMode.actions },
		}
	} else {
		home.mode = state.mode
		home.autoApprovalSettings = state.autoApprovalSettings
	}
	return home
}

/**
 * Send a state update to the subscribers that should see it.
 *
 * Every subscription belongs to a chat surface, and each surface receives a snapshot built for
 * the session IT is showing — so a chat renders its own conversation and never another's.
 *
 * - `sessionId` names the session whose state changed. Surfaces showing a DIFFERENT session are
 *   skipped (Cline Cubed: nothing is built or sent for them), so an update for one chat never
 *   blanks, overwrites or rebuilds another.
 * - When `sessionId` is omitted the update is not tied to a particular chat, so every surface is
 *   served its own session's snapshot, built with `buildForSession`.
 * - A surface on the new-chat home gets the snapshot with conversation fields omitted, and the
 *   mode a new chat starts with.
 * - A surface whose session cannot be built (`buildForSession` returns null — the session is not
 *   resident) ALSO gets the conversation-omitted snapshot, so it keeps what it is displaying.
 * - Without a `buildForSession`, a surface bound to a different session gets the
 *   conversation-omitted snapshot — NEVER another session's payload.
 * - A subscription with no surface identity (standalone host, CLI, tests) gets `state` unchanged.
 *
 * @param state The snapshot for `sessionId`, and the fallback for identity-less subscriptions
 * @param sessionId The session whose conversation `state` carries
 * @param buildForSession Builds a snapshot for another session; null = that session is not resident
 */
export async function sendStateUpdate(
	state: ExtensionState,
	sessionId?: string,
	buildForSession?: (sessionId: string) => Promise<ExtensionState | null>,
): Promise<void> {
	const serialize = (value: ExtensionState | Partial<ExtensionState>): string | undefined => {
		try {
			return JSON.stringify(value)
		} catch (error) {
			Logger.error("Error serializing state update:", error)
			return undefined
		}
	}

	const defaultJson = serialize(state)
	if (defaultJson === undefined) {
		return
	}
	recordStateSizeTelemetry(Buffer.byteLength(defaultJson, "utf8"))

	let homeJson: string | undefined
	let leaveAloneJson: string | undefined
	const perSessionJson = new Map<string, string | undefined>()
	if (sessionId !== undefined) {
		perSessionJson.set(sessionId, defaultJson)
	}

	for (const responseStream of activeStateSubscriptions) {
		const surfaceSession = sessionForStream(responseStream)

		// Cline Cubed: a push that names a chat is about that chat alone. A surface showing a
		// DIFFERENT chat is skipped outright, and nothing is built for it: stock Cline built and sent
		// that surface's whole state again (megabytes, with photos in it) though nothing in it had
		// changed. A push naming no chat (settings and the like) still reaches every surface.
		if (sessionId !== undefined && typeof surfaceSession === "string" && surfaceSession !== sessionId) {
			continue
		}

		let payload: string | undefined
		if (surfaceSession === undefined) {
			// No surface identity — outside the per-surface model.
			payload = defaultJson
		} else if (surfaceSession === null) {
			// Showing the new-chat home.
			homeJson ??= serialize(forNewChatHome(state))
			payload = homeJson
		} else if (perSessionJson.has(surfaceSession)) {
			payload = perSessionJson.get(surfaceSession)
		} else if (buildForSession) {
			// This surface shows a different chat — serve it that chat's own snapshot. A null
			// build (session not resident) degrades to the conversation-omitted snapshot so the
			// surface keeps what it is displaying.
			try {
				const built = await buildForSession(surfaceSession)
				if (built === null) {
					leaveAloneJson ??= serialize(withoutConversation(state))
					payload = leaveAloneJson
				} else {
					payload = serialize(built)
				}
			} catch (error) {
				Logger.error("Error building state for session:", error)
				payload = undefined
			}
			perSessionJson.set(surfaceSession, payload)
		} else {
			// No builder available — never hand this surface another session's conversation.
			leaveAloneJson ??= serialize(withoutConversation(state))
			payload = leaveAloneJson
		}

		if (payload === undefined) {
			continue
		}

		// FIRE-AND-FORGET: do not await delivery to the webview (it may be hidden/reloaded/closed
		// and postMessage can hang or resolve false). The webview reconciles convergently from
		// whatever state snapshots it receives, gated by stateVersion/epoch.
		const surfaceId = surfaceForStream(responseStream)
		responseStream({ stateJson: payload }, false).catch((error) => {
			Logger.error("Error sending state update:", error)
			// Cline Cubed: the error above often prints as `{}`, which names nothing. With debug
			// logging on, say which subscription the failed send was for and what was thrown.
			Logger.debug(
				`[state] send failed: surface ${surfaceId ?? "(none)"}, showing ${surfaceSession === null ? "the new-chat home" : (surfaceSession ?? "(no surface identity)")}, update for ${sessionId ?? "(no chat)"}, still subscribed ${activeStateSubscriptions.has(responseStream)}: ${describeThrown(error)}`,
			)
			activeStateSubscriptions.delete(responseStream)
		})
	}
}

/** What was thrown, in one line: its kind, name, message, own keys and the top of its stack. */
function describeThrown(thrown: unknown): string {
	const kind = Object.prototype.toString.call(thrown)
	if (thrown === null || typeof thrown !== "object") {
		return `${kind} ${String(thrown)}`
	}
	const value = thrown as { name?: unknown; message?: unknown; stack?: unknown; constructor?: { name?: string } }
	const stack =
		typeof value.stack === "string"
			? value.stack
					.split("\n")
					.slice(1, 4)
					.map((line) => line.trim())
					.join(" | ")
			: "(no stack)"
	return `${kind} constructor=${value.constructor?.name ?? "?"} name=${String(value.name)} message=${JSON.stringify(String(value.message ?? ""))} keys=${JSON.stringify(Object.getOwnPropertyNames(thrown))} stack: ${stack}`
}

function recordStateSizeTelemetry(sizeBytes: number): void {
	telemetryService.captureGrpcResponseSize(sizeBytes, "cline.StateService", "subscribeToState")
}
