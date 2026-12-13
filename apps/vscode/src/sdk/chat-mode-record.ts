import { type ChatModeState, MODE_ACTIONS, type ModeActions } from "@shared/chat-modes"

/**
 * Cline Cubed: a chat's own mode — Plan or Act, and its five auto-approve options — kept in the chat's
 * stored record under `chatMode`, so the chat keeps its mode after a reload and when it is reopened
 * from history. One chat's mode never changes another's.
 */
export const CHAT_MODE_KEY = "chatMode"

/** The mode stored on a chat, read leniently: anything not shaped like a mode reads as none. */
export function readChatModeRecord(value: unknown): ChatModeState | undefined {
	if (!value || typeof value !== "object") {
		return undefined
	}
	const record = value as { mode?: unknown; actions?: unknown }
	if (record.mode !== "plan" && record.mode !== "act") {
		return undefined
	}
	if (!record.actions || typeof record.actions !== "object") {
		return undefined
	}
	const stored = record.actions as Record<string, unknown>
	const actions = {} as ModeActions
	for (const action of MODE_ACTIONS) {
		if (typeof stored[action] !== "boolean") {
			return undefined
		}
		actions[action] = stored[action] as boolean
	}
	return { mode: record.mode, actions }
}

/** The value written to the chat's record. */
export function chatModeRecordValue(state: ChatModeState): ChatModeState {
	return { mode: state.mode, actions: { ...state.actions } }
}
