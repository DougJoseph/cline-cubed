import { describe, expect, it, vi } from "vitest"

const selection = vi.hoisted(() => ({
	modelInfo: {
		contextWindow: 64_000,
		supportsImages: true,
		supportsPromptCache: false,
		supportsReasoning: true,
		inputPrice: 0.5,
		outputPrice: 1.5,
	} as Record<string, unknown>,
	asked: [] as unknown[],
}))

vi.mock("@/sdk/model-catalog/store", () => ({
	resolveRuntimeModelSelection: (...args: unknown[]) => {
		selection.asked.push(args)
		return { modelInfo: selection.modelInfo }
	},
}))
vi.mock("@/shared/services/Logger", () => ({ Logger: { error: vi.fn(), warn: vi.fn(), log: vi.fn(), debug: vi.fn() } }))

import { chatProfileView } from "./chatProfileView"

const profile = {
	name: "Local Qwen",
	providerId: "openai",
	modelId: "qwen-local",
	reasoningEffort: "high",
	overrides: { contextWindow: 64_000, supportsVision: true },
	images: {
		imagesTotalLimitMb: 10,
		imagesPerImageLimitMb: 5,
		imagesPerImageDecodedLimitMb: 20,
		imageDescriber: "mainModelFirst" as const,
		earlierImages: "descriptions" as const,
	},
	savedAt: 1,
}

describe("chatProfileView", () => {
	it("carries the figures of the profile's model, read with the profile's own model settings", () => {
		const view = chatProfileView(profile, "Hy4")
		expect(view).toMatchObject({
			name: "Local Qwen",
			modelId: "qwen-local",
			defaultName: "Hy4",
			apiProvider: "openai",
			contextWindow: 64_000,
			supportsImages: true,
			supportsPromptCache: false,
			pricesSet: true,
			effort: "high",
		})
		expect(selection.asked.at(-1)).toEqual([expect.anything(), "qwen-local", profile.overrides])
	})

	it("says the model sees no pictures and has no prices when its information says so", () => {
		selection.modelInfo = { contextWindow: 32_000, supportsImages: false, outputPrice: 1 }
		const view = chatProfileView(profile, "")
		expect(view).toMatchObject({ contextWindow: 32_000, supportsImages: false, pricesSet: false })
		expect(view.effortLevels).toBeDefined()
	})
})
