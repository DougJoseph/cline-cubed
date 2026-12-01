import type { StateManager } from "@/core/storage/StateManager"

/** The auto-approve choices a paired device may change: the ones VS Code's own Auto-approve bar shows. */
export const REMOTE_AUTO_APPROVE_ACTIONS = ["readFiles", "editFiles", "executeSafeCommands", "useBrowser", "useMcp"] as const

/**
 * What Remote Control reads of the chat view's settings. Each reads the state manager directly, which
 * is where the chat view's whole state takes the same values from; none builds that state. The pump
 * asks for the auto-approve choices twice a second, and building the whole state for one setting
 * cost a full rebuild each time.
 */
type SettingsReader = Pick<StateManager, "getGlobalSettingsKey" | "getApiConfiguration">

/** Each auto-approve choice a paired device may change, as on or off. */
export function readRemoteAutoApprove(stateManager: SettingsReader): Record<string, boolean> {
	const actions = stateManager.getGlobalSettingsKey("autoApprovalSettings").actions
	return Object.fromEntries(REMOTE_AUTO_APPROVE_ACTIONS.map((action) => [action, Boolean(actions[action])]))
}

/**
 * The whole auto-approval settings with one choice changed and the version raised, in the shape
 * VS Code's own Auto-approve bar sends, so no other choice is reset by the change.
 */
export function withRemoteAutoApproveChange(stateManager: SettingsReader, action: string, enabled: boolean) {
	const current = stateManager.getGlobalSettingsKey("autoApprovalSettings")
	return {
		version: (current.version ?? 1) + 1,
		enableNotifications: current.enableNotifications,
		actions: { ...current.actions, [action]: enabled },
	}
}

/** The mode in use and the model provider chosen for it, as VS Code's chat header resolves them. */
export function readModeAndProvider(stateManager: SettingsReader): { mode: "plan" | "act"; providerId: string } {
	const mode = stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
	const apiConfiguration = stateManager.getApiConfiguration()
	const providerId = (mode === "plan" ? apiConfiguration?.planModeApiProvider : apiConfiguration?.actModeApiProvider) ?? ""
	return { mode, providerId }
}
