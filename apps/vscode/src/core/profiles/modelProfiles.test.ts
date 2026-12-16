import { beforeEach, describe, expect, it, vi } from "vitest"
import type { EffectiveProviderConfig, ProviderConfigStore, ResolvedModelSelection } from "@/sdk/model-catalog/contracts"
import { parseProviderId } from "@/sdk/model-catalog/provider-id"

// The provider's stored reasoning record, as Settings and the composer's Effort row write it.
let providerReasoning: Record<string, unknown> | undefined

vi.mock("@/sdk/provider-migration", () => ({
	getProviderSettingsManager: () => ({
		getProviderSettings: () => (providerReasoning ? { reasoning: providerReasoning } : {}),
	}),
}))

const { applyModelProfileToChat, listModelProfiles, listModelProfilesForChat, saveModelProfile } = await import("./modelProfiles")
type Controller = Parameters<typeof listModelProfiles>[0]

const providerId = parseProviderId("openrouter")

function makeController() {
	const state: Record<string, unknown> = {
		actModeApiProvider: "openrouter",
		actModeReasoningEffort: "high",
		planActSeparateModelsSetting: true,
	}
	const store: ProviderConfigStore = {
		read: vi.fn(() => ({ providerId }) as EffectiveProviderConfig),
		readSelection: vi.fn(() => ({ modelId: "qwen/qwen-flash" }) as ResolvedModelSelection),
		subscribe: vi.fn(() => ({ dispose: vi.fn() })),
		write: vi.fn(() => ({ providerId }) as EffectiveProviderConfig),
		commitSelection: vi.fn(),
	}
	const controller = {
		getProviderConfigStore: () => store,
		stateManager: {
			setGlobalStateBatch: (updates: Record<string, unknown>) => Object.assign(state, updates),
			getApiConfiguration: () => state,
			getGlobalStateKey: (key: string) => state[key],
			getGlobalSettingsKey: (key: string) => state[key],
		},
	} as unknown as Controller
	return { controller, state }
}

/** What the composer's Effort row writes for a provider of this kind (`setEffort`, `providerReasoningPatch`). */
function chooseEffort(state: Record<string, unknown>, effort: string) {
	state.actModeReasoningEffort = effort
	providerReasoning = { ...(providerReasoning ?? {}), enabled: effort !== "none", effort }
}

describe("model profiles: the edited mark", () => {
	beforeEach(() => {
		providerReasoning = undefined
	})

	it("clears when the effort is put back, for a profile saved with no reasoning record", async () => {
		const { controller, state } = makeController()
		await saveModelProfile(controller, "Qwen Flash", "act", false)
		expect(listModelProfiles(controller, "act")).toMatchObject({ activeName: "Qwen Flash", activeEdited: false })

		chooseEffort(state, "low")
		expect(listModelProfiles(controller, "act").activeEdited).toBe(true)

		chooseEffort(state, "high")
		expect(listModelProfiles(controller, "act")).toMatchObject({ activeName: "Qwen Flash", activeEdited: false })
	})

	it("clears when the effort is put back, for a profile saved with a reasoning record of another shape", async () => {
		const { controller, state } = makeController()
		providerReasoning = { effort: "high" }
		await saveModelProfile(controller, "Qwen Flash", "act", false)

		chooseEffort(state, "medium")
		expect(listModelProfiles(controller, "act").activeEdited).toBe(true)

		chooseEffort(state, "high")
		expect(listModelProfiles(controller, "act").activeEdited).toBe(false)
	})

	it("still marks a changed thinking budget as edited", async () => {
		const { controller, state } = makeController()
		await saveModelProfile(controller, "Qwen Flash", "act", false)
		state.actModeThinkingBudgetTokens = 4096
		expect(listModelProfiles(controller, "act").activeEdited).toBe(true)
	})

	it("still saves the reasoning record with the profile, so switching to it restores the record", async () => {
		const { controller, state } = makeController()
		providerReasoning = { enabled: true, effort: "high" }
		await saveModelProfile(controller, "Qwen Flash", "act", false)
		const saved = (state.modelProfiles as Array<{ reasoning?: unknown }>)[0]
		expect(saved.reasoning).toEqual({ enabled: true, effort: "high" })
	})
})

describe("model profiles: a chat's own profile", () => {
	beforeEach(() => {
		providerReasoning = undefined
	})

	function withChats(controller: Controller, separate: boolean, state: Record<string, unknown>) {
		state.planActSeparateModelsSetting = separate
		const chats: Record<string, { plan?: string; act?: string }> = {}
		const setChatProfile = vi.fn(async (sessionId: string, modes: Array<"plan" | "act">, name: string) => {
			chats[sessionId] = { ...(chats[sessionId] ?? {}) }
			for (const mode of modes) chats[sessionId][mode] = name
		})
		Object.assign(controller, {
			loadChatProfileNames: vi.fn(async (sessionId: string) => chats[sessionId] ?? {}),
			getChatProfile: (sessionId: string, mode: "plan" | "act") => {
				const name = chats[sessionId]?.[mode]
				return (state.modelProfiles as Array<{ name: string }>).find((p) => p.name === name)
			},
			setChatProfile,
		})
		return { chats, setChatProfile }
	}

	it("a switch in a chat changes that chat only, and writes nothing shared", async () => {
		const { controller, state } = makeController()
		await saveModelProfile(controller, "Qwen Flash", "act", false)
		await saveModelProfile(controller, "Qwen Deep", "act", false)
		const { chats, setChatProfile } = withChats(controller, true, state)
		const before = JSON.stringify(state)

		const view = await applyModelProfileToChat(controller, "Qwen Flash", "act", "chat-1")

		expect(setChatProfile).toHaveBeenCalledWith("chat-1", ["act"], "Qwen Flash")
		expect(chats).toEqual({ "chat-1": { act: "Qwen Flash" } })
		expect(JSON.stringify(state)).toBe(before)
		expect(view).toMatchObject({
			activeName: "Qwen Flash",
			activeEdited: false,
			defaultName: "Qwen Deep",
			activeIsChatsOwn: true,
		})
	})

	it("switches both of the chat's modes when Plan and Act share one model", async () => {
		const { controller, state } = makeController()
		await saveModelProfile(controller, "Qwen Flash", "act", false)
		const { setChatProfile } = withChats(controller, false, state)
		await applyModelProfileToChat(controller, "Qwen Flash", "act", "chat-1")
		expect(setChatProfile).toHaveBeenCalledWith("chat-1", ["plan", "act"], "Qwen Flash")
	})

	it("refuses a name no profile has", async () => {
		const { controller, state } = makeController()
		withChats(controller, true, state)
		await expect(applyModelProfileToChat(controller, "Nothing", "act", "chat-1")).rejects.toThrow(
			'No profile is named "Nothing".',
		)
	})

	it("a chat with no profile of its own, and a panel with no chat, see the default", async () => {
		const { controller, state } = makeController()
		await saveModelProfile(controller, "Qwen Flash", "act", false)
		withChats(controller, true, state)
		expect(await listModelProfilesForChat(controller, "act", "chat-2")).toMatchObject({
			activeName: "Qwen Flash",
			defaultName: "Qwen Flash",
			activeIsChatsOwn: false,
		})
		expect(await listModelProfilesForChat(controller, "act", undefined)).toMatchObject({
			activeName: "Qwen Flash",
			activeIsChatsOwn: false,
		})
	})

	it("a chat's own profile is never marked edited, even when the default has been edited", async () => {
		const { controller, state } = makeController()
		await saveModelProfile(controller, "Qwen Flash", "act", false)
		const { chats } = withChats(controller, true, state)
		chats["chat-1"] = { act: "Qwen Flash" }
		chooseEffort(state, "low")
		expect(listModelProfiles(controller, "act").activeEdited).toBe(true)
		expect((await listModelProfilesForChat(controller, "act", "chat-1")).activeEdited).toBe(false)
	})
})
