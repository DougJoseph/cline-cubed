import type { AutoApprovalSettings } from "./AutoApprovalSettings"

/**
 * Cline Cubed: the chat modes. A mode is a named preset over Plan/Act and the five auto-approve
 * options. Each chat holds its own mode; VS Code's mode button, Shift+Tab and the Remote Control
 * page all read and write it through this table, so the names and what they set are defined once.
 */

/** The five auto-approve options a mode sets. */
export const MODE_ACTIONS = ["readFiles", "editFiles", "executeSafeCommands", "useBrowser", "useMcp"] as const
export type ModeAction = (typeof MODE_ACTIONS)[number]
export type ModeActions = Record<ModeAction, boolean>

export type ChatModePreset = "manual" | "acceptEdits" | "plan" | "fullAuto"
export type ChatModeName = ChatModePreset | "custom"

export interface ChatModeInfo {
	id: ChatModeName
	label: string
	description: string
	/** What the preset sets the five options to. Plan sets none: it keeps them. */
	actions?: ModeActions
}

export const CHAT_MODES: Record<ChatModeName, ChatModeInfo> = {
	manual: {
		id: "manual",
		label: "Manual",
		description: "Reads and fetches web pages; asks before edits, commands and MCP",
		actions: { readFiles: true, editFiles: false, executeSafeCommands: false, useBrowser: true, useMcp: false },
	},
	acceptEdits: {
		id: "acceptEdits",
		label: "Accept edits",
		description: "Edits project files without asking; asks before commands and MCP",
		actions: { readFiles: true, editFiles: true, executeSafeCommands: false, useBrowser: true, useMcp: false },
	},
	plan: {
		id: "plan",
		label: "Plan",
		description: "Explores and presents a plan before editing",
	},
	fullAuto: {
		id: "fullAuto",
		label: "Full auto",
		description: "Runs every command, edit and MCP tool without asking",
		actions: { readFiles: true, editFiles: true, executeSafeCommands: true, useBrowser: true, useMcp: true },
	},
	custom: {
		id: "custom",
		label: "Custom",
		description: "Your own choice of the five",
	},
}

/** The presets offered in the mode popup and on the Remote Control page, in order. */
export const CHAT_MODE_PRESETS: readonly ChatModePreset[] = ["manual", "acceptEdits", "plan", "fullAuto"]

/** The order Shift+Tab steps through. Custom is not a stop: from Custom the next stop is Manual. */
const SHIFT_TAB_ORDER: readonly ChatModePreset[] = ["manual", "acceptEdits", "plan", "fullAuto"]

/** A chat's mode: Plan or Act, and its five options. */
export interface ChatModeState {
	mode: "plan" | "act"
	actions: ModeActions
}

export function isChatModePreset(value: unknown): value is ChatModePreset {
	return typeof value === "string" && (CHAT_MODE_PRESETS as readonly string[]).includes(value)
}

/** The five options read from stored auto-approval settings. A missing option is off. */
export function modeActionsFrom(actions: Partial<AutoApprovalSettings["actions"]> | undefined): ModeActions {
	return {
		readFiles: !!actions?.readFiles,
		editFiles: !!actions?.editFiles,
		executeSafeCommands: !!actions?.executeSafeCommands,
		useBrowser: !!actions?.useBrowser,
		useMcp: !!actions?.useMcp,
	}
}

/** The name a chat's mode shows: Plan while in Plan, else the preset its options match, else Custom. */
export function chatModeName(state: ChatModeState): ChatModeName {
	if (state.mode === "plan") {
		return "plan"
	}
	for (const preset of CHAT_MODE_PRESETS) {
		const actions = CHAT_MODES[preset].actions
		if (actions && MODE_ACTIONS.every((action) => actions[action] === state.actions[action])) {
			return preset
		}
	}
	return "custom"
}

/**
 * What choosing a preset does. Plan switches to Plan and keeps the five options as they are. Any
 * other preset switches to Act and sets the five options to its row.
 */
export function applyChatModePreset(state: ChatModeState, preset: ChatModePreset): ChatModeState {
	const actions = CHAT_MODES[preset].actions
	if (!actions) {
		return { mode: "plan", actions: { ...state.actions } }
	}
	return { mode: "act", actions: { ...actions } }
}

/** One option turned on or off. Plan/Act is unchanged. */
export function withModeAction(state: ChatModeState, action: ModeAction, enabled: boolean): ChatModeState {
	return { mode: state.mode, actions: { ...state.actions, [action]: enabled } }
}

/** The preset Shift+Tab moves to from the current mode. */
export function nextChatModePreset(state: ChatModeState): ChatModePreset {
	const current = chatModeName(state)
	if (current === "custom") {
		return SHIFT_TAB_ORDER[0]
	}
	const index = SHIFT_TAB_ORDER.indexOf(current)
	return SHIFT_TAB_ORDER[(index + 1) % SHIFT_TAB_ORDER.length]
}

/** Stored auto-approval settings with the five options replaced and the version raised. */
export function autoApprovalWithModeActions(current: AutoApprovalSettings, actions: ModeActions): AutoApprovalSettings {
	return {
		...current,
		version: (current.version ?? 1) + 1,
		actions: { ...current.actions, ...actions },
	}
}
