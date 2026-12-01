import { describe, expect, it, vi } from "vitest"
import { readModeAndProvider, readRemoteAutoApprove, withRemoteAutoApproveChange } from "./remoteChatSettings"

const settings = {
	version: 3,
	enableNotifications: true,
	actions: { readFiles: true, editFiles: false, executeSafeCommands: true, useBrowser: false, useMcp: false, other: true },
}

// A state manager and nothing else: these readers are given no way to build the chat view's whole state.
const stateManagerWith = (mode: "plan" | "act") => {
	const getGlobalSettingsKey = vi.fn((key: string) => (key === "mode" ? mode : settings))
	const getApiConfiguration = vi.fn(() => ({ planModeApiProvider: "anthropic", actModeApiProvider: "openai" }))
	return { getGlobalSettingsKey, getApiConfiguration } as never
}

describe("Remote Control's settings reads", () => {
	it("reads the auto-approve choices a device may change from the state manager, nothing more", () => {
		expect(readRemoteAutoApprove(stateManagerWith("act"))).toEqual({
			readFiles: true,
			editFiles: false,
			executeSafeCommands: true,
			useBrowser: false,
			useMcp: false,
		})
	})

	it("sends the whole settings with one choice changed and the version raised", () => {
		expect(withRemoteAutoApproveChange(stateManagerWith("act"), "editFiles", true)).toEqual({
			version: 4,
			enableNotifications: true,
			actions: { ...settings.actions, editFiles: true },
		})
	})

	it("reads the mode and the provider chosen for it", () => {
		expect(readModeAndProvider(stateManagerWith("plan"))).toEqual({ mode: "plan", providerId: "anthropic" })
		expect(readModeAndProvider(stateManagerWith("act"))).toEqual({ mode: "act", providerId: "openai" })
	})
})
