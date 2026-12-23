import { UpdateSettingsRequest } from "@shared/proto/cline/state"
import { describe, expect, it, vi } from "vitest"
import { updateSettings } from "./updateSettings"

/** Cline Cubed: "Don't show this again" on the popup shown after posts are copied as text is stored. */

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

describe("updateSettings: copiedAsTextToastHidden", () => {
	it.each([true, false])("stores %s", async (value) => {
		const c = controller()
		await updateSettings(c as never, UpdateSettingsRequest.create({ copiedAsTextToastHidden: value }))
		expect(c.stateManager.setGlobalState).toHaveBeenCalledWith("copiedAsTextToastHidden", value)
	})

	it("leaves the stored value alone when a request does not carry it", async () => {
		const c = controller()
		await updateSettings(c as never, UpdateSettingsRequest.create({ commandRows: "full" }))
		expect(c.stateManager.setGlobalState).not.toHaveBeenCalledWith("copiedAsTextToastHidden", expect.anything())
	})
})
