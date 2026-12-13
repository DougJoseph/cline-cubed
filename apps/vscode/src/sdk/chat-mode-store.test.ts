import { DEFAULT_AUTO_APPROVAL_SETTINGS } from "@shared/AutoApprovalSettings"
import { CHAT_MODES, type ChatModeState } from "@shared/chat-modes"
import type { Mode } from "@shared/storage/types"
import { describe, expect, it, vi } from "vitest"
import { type ChatModeSettings, ChatModeStore } from "./chat-mode-store"

vi.mock("@/shared/services/Logger", () => ({ Logger: { error: vi.fn(), warn: vi.fn(), log: vi.fn(), debug: vi.fn() } }))

const MANUAL: ChatModeState = { mode: "act", actions: { ...CHAT_MODES.manual.actions! } }
const FULL_AUTO: ChatModeState = { mode: "act", actions: { ...CHAT_MODES.fullAuto.actions! } }

function makeStore(records: Record<string, ChatModeState> = {}) {
	const global: { mode: Mode; autoApprovalSettings: typeof DEFAULT_AUTO_APPROVAL_SETTINGS } = {
		mode: "act",
		autoApprovalSettings: {
			...DEFAULT_AUTO_APPROVAL_SETTINGS,
			actions: { ...DEFAULT_AUTO_APPROVAL_SETTINGS.actions, ...MANUAL.actions },
		},
	}
	const settings = {
		getGlobalSettingsKey: (key: "mode" | "autoApprovalSettings") => global[key],
		setGlobalState: vi.fn((key: "mode" | "autoApprovalSettings", value: never) => {
			global[key] = value
		}),
	} as unknown as ChatModeSettings
	const written: Record<string, ChatModeState> = {}
	const store = new ChatModeStore({
		settings,
		readStored: async (id) => records[id],
		writeStored: async (id, state) => {
			written[id] = state
		},
	})
	return { store, global, written }
}

describe("ChatModeStore", () => {
	it("a chat with no record gets the new-chat mode, and keeps it when the default later changes", async () => {
		const { store } = makeStore()
		expect(await store.load("old-chat")).toEqual(MANUAL)
		store.set("other", FULL_AUTO)
		expect(store.get("old-chat")).toEqual(MANUAL)
	})

	it("a chat with a record opens in its own mode", async () => {
		const { store } = makeStore({ a: { mode: "plan", actions: FULL_AUTO.actions } })
		expect(await store.load("a")).toEqual({ mode: "plan", actions: FULL_AUTO.actions })
	})

	it("switching one chat leaves another alone and becomes the new-chat mode", async () => {
		const { store, global, written } = makeStore()
		await store.load("a")
		await store.load("b")
		store.set("a", { mode: "plan", actions: FULL_AUTO.actions })

		expect(store.get("a")).toEqual({ mode: "plan", actions: FULL_AUTO.actions })
		expect(store.get("b")).toEqual(MANUAL)
		expect(global.mode).toBe("plan")
		expect(store.defaultState()).toEqual({ mode: "plan", actions: FULL_AUTO.actions })
		await Promise.resolve()
		expect(written.a).toEqual({ mode: "plan", actions: FULL_AUTO.actions })
		expect(written.b).toBeUndefined()
	})

	it("with no chat named, only the new-chat mode changes", async () => {
		const { store, written } = makeStore()
		await store.load("a")
		store.set(undefined, FULL_AUTO)
		expect(store.get("a")).toEqual(MANUAL)
		expect(store.get(undefined)).toEqual(FULL_AUTO)
		expect(written).toEqual({})
	})

	it("approval reads the asking chat's options inside the stored settings", async () => {
		const { store } = makeStore()
		await store.load("a")
		store.set("b", FULL_AUTO)
		expect(store.autoApprovalFor("a").actions.executeSafeCommands).toBe(false)
		expect(store.autoApprovalFor("b").actions.executeSafeCommands).toBe(true)
		// Settings the mode does not own come from the stored settings.
		expect(store.autoApprovalFor("a").enableNotifications).toBe(DEFAULT_AUTO_APPROVAL_SETTINGS.enableNotifications)
	})

	it("a change made while the record is being read wins over the record", async () => {
		let release!: (value: ChatModeState) => void
		const { store } = makeStore()
		;(store as unknown as { options: { readStored: unknown } }).options.readStored = () =>
			new Promise<ChatModeState>((resolve) => {
				release = resolve
			})
		const loading = store.load("a")
		store.set("a", FULL_AUTO)
		release(MANUAL)
		expect(await loading).toEqual(FULL_AUTO)
	})

	it("a chat that takes a new id keeps its mode", () => {
		const { store } = makeStore()
		store.set("old", { mode: "plan", actions: FULL_AUTO.actions })
		store.rename("old", "new")
		expect(store.get("new")).toEqual({ mode: "plan", actions: FULL_AUTO.actions })
	})
})
