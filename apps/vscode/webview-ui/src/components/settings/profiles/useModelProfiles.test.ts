import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { getHeldChatProfile, setHeldChatProfile } from "@/components/chat/heldChatProfile"

// One configuration object for every render, as the real state gives: the hook re-reads on a new one.
const state = vi.hoisted(() => ({ surfaceBoundTaskId: undefined as string | undefined, apiConfiguration: {} }))
const client = vi.hoisted(() => ({
	listModelProfiles: vi.fn(async () => ({
		profiles: [
			{
				name: "Sees",
				providerId: "openai",
				modelId: "vision-model",
				reasoningEffort: "high",
				effortLevels: ["low", "high"],
				supportsImages: true,
			},
			{
				name: "Text",
				providerId: "openai",
				modelId: "text-model",
				reasoningEffort: "",
				effortLevels: [],
				supportsImages: false,
			},
		],
		activeName: "Text",
		activeEdited: false,
		nameExists: false,
		error: "",
		defaultName: "Text",
		activeIsChatsOwn: false,
	})),
	applyModelProfile: vi.fn(),
}))

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		apiConfiguration: state.apiConfiguration,
		planActSeparateModelsSetting: true,
		surfaceBoundTaskId: state.surfaceBoundTaskId,
		chatProfile: undefined,
	}),
}))
vi.mock("@/services/grpc-client", () => ({ ModelsServiceClient: client }))

import { useModelProfiles } from "./useModelProfiles"

describe("useModelProfiles in a tab with no chat yet", () => {
	beforeEach(() => {
		state.surfaceBoundTaskId = undefined
		setHeldChatProfile(undefined)
		vi.clearAllMocks()
	})

	it("holds the chosen profile with whether its model sees images, its effort and its levels, and writes nothing", async () => {
		const { result } = renderHook(() => useModelProfiles("act", true))
		await waitFor(() => expect(result.current.names).toEqual(["Sees", "Text"]))

		await act(async () => {
			await result.current.apply("Sees")
		})
		expect(getHeldChatProfile()).toEqual({
			name: "Sees",
			modelId: "vision-model",
			effort: "high",
			effortLevels: ["low", "high"],
			supportsImages: true,
		})

		await act(async () => {
			await result.current.apply("Text")
		})
		expect(getHeldChatProfile()).toEqual({ name: "Text", modelId: "text-model", supportsImages: false })
		expect(client.applyModelProfile).not.toHaveBeenCalled()
	})
})
