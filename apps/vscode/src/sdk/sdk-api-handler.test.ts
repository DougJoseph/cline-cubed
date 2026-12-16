import { beforeEach, describe, expect, it, vi } from "vitest"
import { buildProfileProviderConfig, buildSdkProviderConfig } from "./sdk-api-handler"

const mocks = vi.hoisted(() => {
	const providerSettingsManager = {
		getProviderSettings: vi.fn(),
	}
	return {
		getProviderSettingsManager: vi.fn(() => providerSettingsManager),
		providerSettingsManager,
	}
})

vi.mock("./provider-migration", () => ({
	getProviderSettingsManager: mocks.getProviderSettingsManager,
}))

vi.mock("@shared/services/Logger", () => ({
	Logger: {
		warn: vi.fn(),
	},
}))

describe("buildSdkProviderConfig", () => {
	beforeEach(() => {
		vi.clearAllMocks()
	})

	it("uses shared Cline OAuth credentials for ClinePass direct handlers", () => {
		mocks.providerSettingsManager.getProviderSettings.mockImplementation((providerId: string) => {
			if (providerId !== "cline") {
				return undefined
			}
			return {
				provider: "cline",
				auth: {
					accessToken: "workos:shared-cline-token",
					refreshToken: "refresh-token",
				},
			}
		})

		const providerConfig = buildSdkProviderConfig(
			{
				actModeApiProvider: "cline-pass",
				actModeClinePassModelId: "cline-pass/glm-5.2",
			},
			"act",
		)

		expect(providerConfig).toMatchObject({
			providerId: "cline-pass",
			modelId: "cline-pass/glm-5.2",
			apiKey: "workos:shared-cline-token",
		})
		expect(mocks.providerSettingsManager.getProviderSettings).toHaveBeenCalledWith("cline")
	})

	it("asks for the provider's reasoning off switch only when the caller asks for it", () => {
		const configuration = { actModeApiProvider: "openai", actModeOpenAiModelId: "local-model" } as never

		expect(buildSdkProviderConfig(configuration, "act", { disableReasoning: true, reasoningOffSwitch: true })).toMatchObject({
			thinking: false,
			reasoningOffSwitch: true,
		})
		expect(buildSdkProviderConfig(configuration, "act", { disableReasoning: true })).not.toHaveProperty("reasoningOffSwitch")
	})

	it("uses provider-specific settings for SDK-backed direct handlers", () => {
		mocks.providerSettingsManager.getProviderSettings.mockImplementation((providerId: string) => {
			if (providerId !== "v0") {
				return undefined
			}
			return {
				provider: "v0",
				apiKey: "v0-key",
			}
		})

		const providerConfig = buildSdkProviderConfig(
			{
				actModeApiProvider: "v0",
				actModeApiModelId: "v0-1.5-md",
			},
			"act",
		)

		expect(providerConfig).toMatchObject({
			providerId: "v0",
			modelId: "v0-1.5-md",
			apiKey: "v0-key",
		})
		expect(mocks.providerSettingsManager.getProviderSettings).toHaveBeenCalledWith("v0")
	})

	it("forwards the Ollama request timeout and context window to standalone handlers", () => {
		mocks.providerSettingsManager.getProviderSettings.mockReturnValue(undefined)

		const providerConfig = buildSdkProviderConfig(
			{
				actModeApiProvider: "ollama",
				actModeOllamaModelId: "qwen2.5:7b",
				requestTimeoutMs: 45_000,
				ollamaApiOptionsCtxNum: "16384",
			},
			"act",
		)

		expect(providerConfig).toMatchObject({
			providerId: "ollama",
			modelId: "qwen2.5:7b",
			timeoutMs: 45_000,
			modelInfo: { id: "qwen2.5:7b", contextWindow: 16384 },
		})
	})

	it("omits timeoutMs for Ollama when no explicit timeout is configured", () => {
		mocks.providerSettingsManager.getProviderSettings.mockReturnValue(undefined)

		const providerConfig = buildSdkProviderConfig(
			{
				actModeApiProvider: "ollama",
				actModeOllamaModelId: "qwen2.5:7b",
			},
			"act",
		)

		expect(providerConfig.providerId).toBe("ollama")
		expect("timeoutMs" in providerConfig).toBe(false)
	})
})

describe("buildProfileProviderConfig", () => {
	const shared = {
		actModeApiProvider: "deepseek",
		actModeApiModelId: "deepseek-v4-flash",
		actModeReasoningEffort: "low",
		deepSeekApiKey: "deepseek-key",
		openAiApiKey: "local-key",
		openAiBaseUrl: "http://shared.example/v1",
	} as never
	const profile = {
		name: "Local Qwen",
		providerId: "openai",
		baseUrl: "http://profile.example/v1",
		modelId: "qwen-local",
		reasoningEffort: "high",
		images: {
			imagesTotalLimitMb: 10,
			imagesPerImageLimitMb: 5,
			imagesPerImageDecodedLimitMb: 20,
			imageDescriber: "mainModelFirst" as const,
			earlierImages: "descriptions" as const,
		},
		savedAt: 1,
	}

	it("connects with the profile's provider, model, base URL and effort, and the key saved for its provider", () => {
		expect(buildProfileProviderConfig(shared, "act", profile)).toMatchObject({
			providerId: "openai-compatible",
			modelId: "qwen-local",
			baseUrl: "http://profile.example/v1",
			apiKey: "local-key",
			reasoningEffort: "high",
		})
	})

	it("keeps a profile's empty base URL empty, never the shared setup's", () => {
		const { baseUrl: _b, ...bare } = profile
		expect(buildProfileProviderConfig(shared, "act", bare).baseUrl).toBeUndefined()
	})
})
