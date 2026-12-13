import { reasoningEffortLabel } from "@shared/reasoning-effort-support"
import { OPENAI_REASONING_EFFORT_OPTIONS } from "@shared/storage/types"
import { describe, expect, it } from "vitest"

describe("reasoningEffortLabel", () => {
	it("names each level as Settings, the composer and the Remote Control page show it", () => {
		expect(OPENAI_REASONING_EFFORT_OPTIONS.map(reasoningEffortLabel)).toEqual(["No Effort", "Low", "Medium", "High", "Xhigh"])
	})
})
