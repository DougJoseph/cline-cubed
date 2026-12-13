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

const { listModelProfiles, saveModelProfile } = await import("./modelProfiles")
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
