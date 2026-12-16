import { describe, expect, it, vi } from "vitest"

const handlers = vi.hoisted(() => {
	const answering = (text: string) => ({
		createMessage: vi.fn(async function* () {
			yield { type: "text", text }
		}),
	})
	return {
		buildApiHandler: vi.fn(() => answering("described by the default's model")),
		buildProfileApiHandler: vi.fn(() => answering("described by the chat's profile's model")),
	}
})

vi.mock("./sdk-api-handler", () => handlers)
vi.mock("@/shared/services/Logger", () => ({ Logger: { error: vi.fn(), warn: vi.fn(), log: vi.fn(), debug: vi.fn() } }))

import { describeWithMainModel } from "./image-descriptions-extension"

const image = { type: "image" as const, data: "AAAA", mediaType: "image/png" }
const configuration = { actModeApiProvider: "deepseek" }
const stateManager = { getApiConfiguration: () => configuration } as never
const profile = {
	name: "Local Qwen",
	providerId: "openai",
	modelId: "qwen-local",
	images: {
		imagesTotalLimitMb: 10,
		imagesPerImageLimitMb: 5,
		imagesPerImageDecodedLimitMb: 20,
		imageDescriber: "mainModelFirst" as const,
		earlierImages: "descriptions" as const,
	},
	savedAt: 1,
}

describe("describeWithMainModel", () => {
	it("in a chat on its own profile, asks that profile's model", async () => {
		handlers.buildApiHandler.mockClear()
		expect(await describeWithMainModel(stateManager, "act", image, profile)).toBe("described by the chat's profile's model")
		expect(handlers.buildProfileApiHandler).toHaveBeenCalledWith(configuration, "act", profile)
		expect(handlers.buildApiHandler).not.toHaveBeenCalled()
	})

	it("in a chat that follows the default, asks the shared setup's model", async () => {
		handlers.buildProfileApiHandler.mockClear()
		expect(await describeWithMainModel(stateManager, "act", image, undefined)).toBe("described by the default's model")
		expect(handlers.buildApiHandler).toHaveBeenCalledWith(configuration, "act")
		expect(handlers.buildProfileApiHandler).not.toHaveBeenCalled()
	})
})
