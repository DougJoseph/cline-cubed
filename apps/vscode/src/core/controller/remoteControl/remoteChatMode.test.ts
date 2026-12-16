import { CHAT_MODES } from "@shared/chat-modes"
import { beforeEach, describe, expect, it, vi } from "vitest"

const updateApiConfigurationPartial = vi.hoisted(() => vi.fn(async () => ({})))
const writeProviderConfig = vi.hoisted(() => vi.fn(async () => ({})))
const resolveModelInfo = vi.hoisted(() => vi.fn(async () => ({ modelId: "gpt-5", modelInfo: { supportsReasoning: true } })))

vi.mock("@/core/controller/models/updateApiConfigurationPartial", () => ({ updateApiConfigurationPartial }))
vi.mock("@/core/controller/models/writeProviderConfig", () => ({ writeProviderConfig }))
vi.mock("@/core/controller/models/resolveModelInfo", () => ({ resolveModelInfo }))

import type { Controller } from "@/core/controller"
import { readRemoteChatMode, setRemoteChatEffort } from "./remoteChatMode"

const MANUAL = { mode: "act" as const, actions: { ...CHAT_MODES.manual.actions! } }

function makeController(own: Record<string, { name: string; effort?: string; effortLevels?: string[] }>) {
	return {
		loadChatModeState: vi.fn(async () => MANUAL),
		getNewChatModeState: vi.fn(() => MANUAL),
		chatProfileView: vi.fn(async (chatId: string) =>
			own[chatId] ? { modelId: "own-model", defaultName: "Fast", ...own[chatId] } : undefined,
		),
		setChatProfileEffort: vi.fn(async () => true),
		stateManager: {
			getApiConfiguration: () => ({ actModeApiProvider: "openai", actModeReasoningEffort: "high" }),
			getGlobalStateKey: (key: string) => (key === "modelProfileActive" ? { act: "Fast" } : undefined),
			getGlobalSettingsKey: () => true,
		},
	} as unknown as Controller & {
		setChatProfileEffort: ReturnType<typeof vi.fn>
	}
}

describe("the Remote Control page's mode sheet", () => {
	beforeEach(() => {
		vi.clearAllMocks()
	})

	it("shows a chat on its own profile with that profile's name and the chat's own effort", async () => {
		const controller = makeController({ "chat-1": { name: "Deep", effort: "low", effortLevels: ["low", "high"] } })
		expect(await readRemoteChatMode(controller, "chat-1")).toMatchObject({
			profile: "Deep",
			effort: "low",
			effortLevels: ["low", "high"],
		})
	})

	it("shows a chat following the default with the default's profile name", async () => {
		const controller = makeController({})
		expect(await readRemoteChatMode(controller, "chat-2")).toMatchObject({ profile: "Fast", effort: "high" })
	})

	it("an effort set on the phone for a chat on its own profile reaches that chat only", async () => {
		const controller = makeController({ "chat-1": { name: "Deep", effortLevels: ["low", "high"] } })
		await setRemoteChatEffort(controller, "chat-1", "high")
		expect(controller.setChatProfileEffort).toHaveBeenCalledWith("chat-1", "act", "high")
		expect(updateApiConfigurationPartial).not.toHaveBeenCalled()
		expect(writeProviderConfig).not.toHaveBeenCalled()
	})

	it("an effort set on the phone for a chat following the default writes the shared setup, as before", async () => {
		const controller = makeController({})
		await setRemoteChatEffort(controller, "chat-2", "low")
		expect(controller.setChatProfileEffort).not.toHaveBeenCalled()
		expect(updateApiConfigurationPartial).toHaveBeenCalledTimes(1)
	})
})
