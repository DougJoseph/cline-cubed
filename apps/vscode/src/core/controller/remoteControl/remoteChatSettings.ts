import type { StateManager } from "@/core/storage/StateManager"

/**
 * What Remote Control reads of the model settings. It reads the state manager directly, which is where
 * the chat view's whole state takes the same values from; it never builds that state. A chat's own mode
 * and auto-approve options are in `remoteChatMode.ts`.
 */
type SettingsReader = Pick<StateManager, "getApiConfiguration">

/** The model provider chosen for a mode, as VS Code's chat header resolves it. */
export function readModeProvider(stateManager: SettingsReader, mode: "plan" | "act"): string {
	const apiConfiguration = stateManager.getApiConfiguration()
	return (mode === "plan" ? apiConfiguration?.planModeApiProvider : apiConfiguration?.actModeApiProvider) ?? ""
}
