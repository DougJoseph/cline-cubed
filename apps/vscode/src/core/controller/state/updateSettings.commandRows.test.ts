import { UpdateSettingsRequest } from "@shared/proto/cline/state"
import { describe, expect, it, vi } from "vitest"
import { updateSettings } from "./updateSettings"

/** Cline Cubed: the command-row setting (Folded, Preview or Full) is stored; any other value is ignored. */

function controller() {
	return {
		refreshRemoteConfig: vi.fn().mockResolvedValue(undefined),
		stateManager: {
			getGlobalSettingsKey: vi.fn(() => undefined),
			setGlobalState: vi.fn(),
		},
		postStateToWebview: vi.fn().mockResolvedValue(undefined),
	}
}

describe("updateSettings: commandRows", () => {
	it.each(["folded", "preview", "full"])("stores %s", async (value) => {
		const c = controller()
		await updateSettings(c as never, UpdateSettingsRequest.create({ commandRows: value }))
		expect(c.stateManager.setGlobalState).toHaveBeenCalledWith("commandRows", value)
	})

	it("ignores a value that is not one of the three", async () => {
		const c = controller()
		await updateSettings(c as never, UpdateSettingsRequest.create({ commandRows: "hidden" }))
		expect(c.stateManager.setGlobalState).not.toHaveBeenCalledWith("commandRows", expect.anything())
	})
})
