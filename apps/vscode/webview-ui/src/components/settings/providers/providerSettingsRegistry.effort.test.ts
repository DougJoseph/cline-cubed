import { GENERIC_SETTINGS_PROVIDER_IDS, OWN_SETTINGS_PROVIDER_IDS } from "@shared/reasoning-effort-support"
import { describe, expect, it } from "vitest"
import { providerSettingsIds } from "./providerSettingsRegistry"

// The composer's effort slider and the Remote Control page decide whether a model takes an effort
// from the lists in reasoning-effort-support. They must name the same providers this registry gives
// a generic form or its own settings page, or the slider and the Settings page disagree.
describe("reasoning-effort provider lists match the Settings registry", () => {
	it("the generic-form providers are the same in both", () => {
		expect([...providerSettingsIds().generic].sort()).toEqual([...GENERIC_SETTINGS_PROVIDER_IDS].sort())
	})

	it("the providers with their own page are the same in both, OpenAI's compatible form aside", () => {
		const custom = providerSettingsIds().custom.filter((id) => id !== "openai")
		expect(custom.sort()).toEqual([...OWN_SETTINGS_PROVIDER_IDS].sort())
	})
})
