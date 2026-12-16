import type { ModelProfile } from "@shared/model-profiles"
import { describe, expect, it, vi } from "vitest"
import { type ChatProfileNames, chatProfilesRecordValue, readChatProfilesRecord } from "./chat-profile-record"
import { ChatProfileStore, resolveChatProfile } from "./chat-profile-store"

vi.mock("@/shared/services/Logger", () => ({ Logger: { error: vi.fn(), warn: vi.fn(), log: vi.fn(), debug: vi.fn() } }))

const IMAGES: ModelProfile["images"] = {
	imagesTotalLimitMb: 10,
	imagesPerImageLimitMb: 5,
	imagesPerImageDecodedLimitMb: 20,
	imageDescriber: "imageModeFirst",
	earlierImages: "pictures",
}

function profile(name: string, extra: Partial<ModelProfile> = {}): ModelProfile {
	return { name, providerId: "openai", modelId: `${name}-model`, reasoningEffort: "high", images: IMAGES, savedAt: 1, ...extra }
}

function makeStore(stored: Record<string, ChatProfileNames> = {}, profiles: ModelProfile[] = [profile("Fast"), profile("Deep")]) {
	const written: Record<string, ChatProfileNames> = {}
	const gone: Array<[string, string, string]> = []
	const list = { profiles }
	const store = new ChatProfileStore({
		readProfiles: () => list.profiles,
		readStored: async (id) => stored[id],
		writeStored: async (id, names) => {
			written[id] = names
		},
		onProfileGone: (id, mode, name) => gone.push([id, mode, name]),
	})
	return { store, written, gone, list }
}

describe("the chat's stored record of its profiles", () => {
	it("reads names and efforts, and drops an effort that has no name", () => {
		expect(readChatProfilesRecord({ plan: "Deep", act: "Fast", planEffort: "low", actEffort: "xhigh" })).toEqual({
			plan: "Deep",
			act: "Fast",
			planEffort: "low",
			actEffort: "xhigh",
		})
		expect(readChatProfilesRecord({ act: "Fast", planEffort: "low" })).toEqual({ act: "Fast" })
		expect(readChatProfilesRecord({ plan: "", act: 3 })).toEqual({})
		expect(readChatProfilesRecord(undefined)).toBeUndefined()
	})

	it("writes what is not set as null, so it replaces a stored value", () => {
		expect(chatProfilesRecordValue({ act: "Fast" })).toEqual({ plan: null, act: "Fast", planEffort: null, actEffort: null })
	})
})

describe("resolveChatProfile", () => {
	it("puts the chat's own effort on its profile", () => {
		const found = resolveChatProfile([profile("Fast")], { act: "Fast", actEffort: "low" }, "act")
		expect(found.profile?.reasoningEffort).toBe("low")
	})

	it("uses the profile's effort when the chat has none of its own", () => {
		expect(resolveChatProfile([profile("Fast")], { act: "Fast" }, "act").profile?.reasoningEffort).toBe("high")
	})

	it("finds a renamed profile by a name it had before", () => {
		const found = resolveChatProfile([profile("Quick", { previousNames: ["Fast"] })], { act: "Fast" }, "act")
		expect(found).toMatchObject({ profile: { name: "Quick" }, renamedTo: "Quick" })
	})

	it("gives nothing for a mode the chat has no profile for", () => {
		expect(resolveChatProfile([profile("Fast")], { act: "Fast" }, "plan")).toEqual({})
	})
})

describe("ChatProfileStore", () => {
	it("keeps a chat's Plan and Act profiles apart, and reads them back from the record", async () => {
		const { store, written } = makeStore()
		await store.load("a")
		store.set("a", ["plan"], "Deep")
		store.set("a", ["act"], "Fast")
		await Promise.resolve()
		expect(written.a).toEqual({ plan: "Deep", act: "Fast" })

		const reopened = makeStore({ a: written.a }).store
		await reopened.load("a")
		expect(reopened.profileFor("a", "plan")?.name).toBe("Deep")
		expect(reopened.profileFor("a", "act")?.name).toBe("Fast")
	})

	it("a switch in one chat leaves another chat alone", async () => {
		const { store } = makeStore({ b: { act: "Deep" } })
		await store.load("a")
		await store.load("b")
		store.set("a", ["act"], "Fast")
		expect(store.profileFor("a", "act")?.name).toBe("Fast")
		expect(store.profileFor("b", "act")?.name).toBe("Deep")
	})

	it("a chat with no profile of its own follows the default", async () => {
		const { store } = makeStore()
		await store.load("a")
		expect(store.profileFor("a", "act")).toBeUndefined()
		expect(store.profileFor(undefined, "act")).toBeUndefined()
	})

	it("keeps the chat's own effort, and drops it when the chat is given another profile", async () => {
		const { store, written } = makeStore()
		await store.load("a")
		store.set("a", ["plan", "act"], "Fast")
		store.setEffort("a", ["act"], "low")
		expect(store.profileFor("a", "act")?.reasoningEffort).toBe("low")
		expect(store.profileFor("a", "plan")?.reasoningEffort).toBe("high")
		await Promise.resolve()
		expect(written.a).toEqual({ plan: "Fast", act: "Fast", actEffort: "low" })

		store.set("a", ["act"], "Deep")
		expect(store.profileFor("a", "act")?.reasoningEffort).toBe("high")
		expect(store.get("a").actEffort).toBeUndefined()
	})

	it("sets no effort for a mode that follows the default", async () => {
		const { store } = makeStore()
		await store.load("a")
		store.setEffort("a", ["act"], "low")
		expect(store.get("a")).toEqual({})
	})

	it("follows a rename and keeps the new name in the record", async () => {
		const { store, written, list } = makeStore({ a: { act: "Fast", actEffort: "low" } })
		await store.load("a")
		list.profiles = [profile("Quick", { previousNames: ["Fast"] })]
		expect(store.profileFor("a", "act")).toMatchObject({ name: "Quick", reasoningEffort: "low" })
		await Promise.resolve()
		expect(written.a).toEqual({ act: "Quick", actEffort: "low" })
	})

	it("a deleted profile falls back to the default and says so once", async () => {
		const { store, written, gone, list } = makeStore({ a: { plan: "Deep", act: "Fast", actEffort: "low" } })
		await store.load("a")
		list.profiles = [profile("Deep")]
		expect(store.profileFor("a", "act")).toBeUndefined()
		expect(store.profileFor("a", "act")).toBeUndefined()
		expect(gone).toEqual([["a", "act", "Fast"]])
		expect(store.profileFor("a", "plan")?.name).toBe("Deep")
		await Promise.resolve()
		expect(written.a).toEqual({ plan: "Deep" })
	})

	it("holds a new chat's names without writing, and writes them once asked", async () => {
		const { store, written } = makeStore()
		store.hold("new", { act: "Fast" })
		expect(store.profileFor("new", "act")?.name).toBe("Fast")
		await Promise.resolve()
		expect(written.new).toBeUndefined()
		store.persist("new")
		await Promise.resolve()
		expect(written.new).toEqual({ act: "Fast" })
	})

	it("a choice made while the record is being read wins over what is read", async () => {
		let release: (names: ChatProfileNames) => void = () => {}
		const store = new ChatProfileStore({
			readProfiles: () => [profile("Fast"), profile("Deep")],
			readStored: () => new Promise((resolve) => (release = resolve)),
			writeStored: async () => {},
		})
		const loading = store.load("a")
		store.set("a", ["act"], "Fast")
		release({ act: "Deep" })
		expect(await loading).toEqual({ act: "Fast" })
	})

	it("a chat that takes a new id keeps its names, and lists the chats on a profile", async () => {
		const { store } = makeStore({ a: { act: "Fast" }, b: { plan: "Fast" }, c: { act: "Deep" } })
		await Promise.all([store.load("a"), store.load("b"), store.load("c")])
		store.rename("a", "a2")
		expect(store.get("a2")).toEqual({ act: "Fast" })
		store.forget("a")
		expect(store.chatsOn("Fast").sort()).toEqual(["a2", "b"])
	})
})
