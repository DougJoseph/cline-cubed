import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { getHeldChatProfile, setHeldChatProfile } from "../heldChatProfile"

const state = vi.hoisted(() => ({
	surfaceBoundTaskId: undefined as string | undefined,
	chatProfile: undefined as
		| { name: string; modelId: string; effort?: string; effortLevels?: string[]; defaultName: string }
		| undefined,
}))
const handleModeFieldChange = vi.hoisted(() => vi.fn(async () => {}))
const setChatProfileEffort = vi.hoisted(() => vi.fn(async () => ({ value: true })))
const writeProviderConfigOnce = vi.hoisted(() => vi.fn(async () => {}))

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		apiConfiguration: { actModeReasoningEffort: "high" },
		surfaceBoundTaskId: state.surfaceBoundTaskId,
		chatProfile: state.chatProfile,
		getSurfaceBoundTaskId: () => state.surfaceBoundTaskId,
	}),
}))
vi.mock("@/components/settings/utils/useApiConfigurationHandlers", () => ({
	useApiConfigurationHandlers: () => ({ handleModeFieldChange }),
}))
vi.mock("@/hooks/useNormalizedApiConfiguration", () => ({
	useNormalizedApiConfiguration: () => ({
		selectedProvider: "openai",
		selectedModelId: "gpt-5",
		selectedModelInfo: { supportsReasoning: true },
	}),
}))
vi.mock("@/hooks/useProviderConfig", () => ({ writeProviderConfigOnce }))
vi.mock("@/services/grpc-client", () => ({ ModelsServiceClient: { setChatProfileEffort } }))

import { useComposerEffort } from "./useComposerEffort"

describe("useComposerEffort", () => {
	beforeEach(() => {
		state.surfaceBoundTaskId = undefined
		state.chatProfile = undefined
		setHeldChatProfile(undefined)
		vi.clearAllMocks()
	})

	it("a chat on its own profile shows its own effort, and a change reaches that chat only", async () => {
		state.surfaceBoundTaskId = "chat-1"
		state.chatProfile = {
			name: "Local Deep",
			modelId: "qwen-deep",
			effort: "low",
			effortLevels: ["low", "medium", "high"],
			defaultName: "",
		}
		const { result } = renderHook(() => useComposerEffort("act"))
		expect(result.current).toMatchObject({ levels: ["low", "medium", "high"], selected: "low", label: "Low" })

		await act(() => result.current.setEffort("high"))

		expect(setChatProfileEffort).toHaveBeenCalledWith({ sessionId: "chat-1", mode: "act", effort: "high" })
		expect(handleModeFieldChange).not.toHaveBeenCalled()
		expect(writeProviderConfigOnce).not.toHaveBeenCalled()
	})

	it("a chat following the default writes the shared setup, as before", async () => {
		state.surfaceBoundTaskId = "chat-1"
		const { result } = renderHook(() => useComposerEffort("act"))
		await act(() => result.current.setEffort("low"))
		expect(handleModeFieldChange).toHaveBeenCalledWith(
			{ plan: "planModeReasoningEffort", act: "actModeReasoningEffort" },
			"low",
			"act",
		)
		expect(setChatProfileEffort).not.toHaveBeenCalled()
	})

	it("in a panel with no chat yet, a change is held with the held profile and nothing is written", async () => {
		setHeldChatProfile({
			name: "Local Deep",
			modelId: "qwen-deep",
			effort: "medium",
			effortLevels: ["low", "medium"],
			supportsImages: false,
		})
		const { result } = renderHook(() => useComposerEffort("act"))
		expect(result.current.selected).toBe("medium")

		await act(() => result.current.setEffort("low"))

		expect(getHeldChatProfile()?.effort).toBe("low")
		expect(setChatProfileEffort).not.toHaveBeenCalled()
		expect(handleModeFieldChange).not.toHaveBeenCalled()
	})
})
