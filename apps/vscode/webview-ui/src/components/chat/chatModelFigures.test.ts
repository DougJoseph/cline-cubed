import { describe, expect, it } from "vitest"
import { chatModelFigures } from "./chatModelFigures"

const shared = {
	apiProvider: "deepseek",
	openAiModelInfo: { inputPrice: 1, outputPrice: 2 },
	modelInfo: { contextWindow: 128_000, supportsImages: false, supportsPromptCache: true },
}

describe("chatModelFigures", () => {
	it("a chat on its own profile shows its profile's provider, prices, context window and image support", () => {
		const figures = chatModelFigures(
			{
				name: "Local Qwen",
				modelId: "qwen-local",
				defaultName: "Hy4",
				apiProvider: "openai",
				contextWindow: 64_000,
				supportsImages: true,
				supportsPromptCache: false,
				pricesSet: false,
			},
			shared,
		)
		expect(figures).toEqual({
			apiProvider: "openai",
			pricesSet: false,
			contextWindow: 64_000,
			supportsImages: true,
			supportsPromptCache: false,
		})
	})

	it("a chat that follows the default shows the shared setup's", () => {
		expect(chatModelFigures(undefined, shared)).toEqual({
			apiProvider: "deepseek",
			pricesSet: true,
			contextWindow: 128_000,
			supportsImages: false,
			supportsPromptCache: true,
		})
	})

	it("a chat on its own profile whose model's window is not known shows none, not the default's", () => {
		const figures = chatModelFigures(
			{
				name: "X",
				modelId: "x",
				defaultName: "",
				apiProvider: "openai",
				supportsImages: false,
				supportsPromptCache: false,
				pricesSet: false,
			},
			shared,
		)
		expect(figures.contextWindow).toBeUndefined()
	})
})
