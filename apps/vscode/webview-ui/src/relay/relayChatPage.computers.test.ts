import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The relay's list of shared chats, grouped by the computer each chat is on, with a search; and an open
 * chat's header naming its computer. Each chat's record in the relay's chats store carries the computer
 * Cline Cubed is running on (`computer: { name, kind }`) and the time it was last written (`at`, in
 * seconds). A relay without stores lists the chats with no computers, as one flat list.
 *
 * Each test opens one page against a stand-in relay and clears the page's timers afterwards.
 */

type Computer = { name: string; kind: string }
type StoredChat = { id: string; name: string; at: number; computer?: Computer; working?: boolean }

const FOLD_KEY = "cline-cubed-relay-folded"
const LAPTOP: Computer = { name: "Studio Laptop", kind: "laptop" }
const SERVER: Computer = { name: "doug-ai-stack", kind: "server" }

function pageSource(): { markup: string; script: string } {
	const file = readFileSync(path.resolve(__dirname, "../../../src/core/relay/relayChatPage.ts"), "utf8")
	const start = file.indexOf("String.raw`") + "String.raw`".length
	const page = file
		.slice(start, file.lastIndexOf("`"))
		.split("__CC_RELAY_VERSION__")
		.join("4.1.36")
		.split("__CC_BRAND_ICON__")
		.join("https://example.test/icon.png")
		.split("__CC_INSTALLED_BASE__")
		.join("4.1.32")
		.split("__CC_DISPLAY_SOURCE__")
		.join("sent")
		.split("__CC_DISPLAY_LABEL__")
		.join("4.1.36+aaaa1111")
	const scriptStart = page.indexOf("<script>")
	return { markup: page.slice(0, scriptStart), script: page.slice(scriptStart + 8, page.lastIndexOf("</script>")) }
}

function jsonResponse(body: unknown, status = 200) {
	return { ok: status < 400, status, headers: { get: () => "application/json" }, json: async () => body }
}

const original = Object.getOwnPropertyDescriptor(window, "location")!

function record(chat: StoredChat) {
	const value: Record<string, unknown> = { name: chat.name, working: !!chat.working }
	if (chat.computer) {
		value.computer = chat.computer
	}
	return { value, at: chat.at, by: "computer" }
}

/** Opens the page at `hash`, against a relay that keeps `stored` in its chats store, or has no stores. */
async function openPage(hash: string, stored: StoredChat[] | "no stores") {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
			if (route === "pairing") {
				return jsonResponse({ paired: true })
			}
			if (route === "chats") {
				const list =
					stored === "no stores"
						? [
								{ id: "flat-1", name: "Flat one" },
								{ id: "flat-2", name: "Flat two" },
							]
						: []
				return jsonResponse({ chats: list.map((chat) => ({ ...chat, working: false })) })
			}
			if (route.startsWith("store/")) {
				if (stored === "no stores") {
					return jsonResponse({ error: "store_unknown" }, 404)
				}
				if (route === "store/chats") {
					return jsonResponse({ records: Object.fromEntries(stored.map((chat) => [chat.id, record(chat)])) })
				}
				const found = stored.find((chat) => route === `store/chats/${chat.id}`)
				if (found) {
					return jsonResponse({ record: record(found) })
				}
				return jsonResponse({ ok: true, records: {} })
			}
			return jsonResponse({ events: [], cursor: 0, dropped: 0 })
		}),
	)
	vi.stubGlobal("scrollTo", vi.fn())
	Object.defineProperty(window, "location", {
		configurable: true,
		value: { hash, pathname: "/cline-cubed/", search: "", reload: vi.fn() },
	})
	const { markup, script } = pageSource()
	document.body.innerHTML = markup
	new Function(script)()
	await vi.advanceTimersByTimeAsync(50)
}

const groups = () => Array.from(document.querySelectorAll<HTMLElement>("#chat-list .computer-group"))
const visibleGroups = () => groups().filter((group) => !group.classList.contains("hidden"))
const heading = (group: HTMLElement) => group.querySelector<HTMLElement>(".computer-head")!
const groupName = (group: HTMLElement) => group.querySelector(".computer-name")?.textContent
const cardNames = (scope: ParentNode) =>
	Array.from(scope.querySelectorAll<HTMLElement>(".chat-link"))
		.filter((card) => !card.classList.contains("hidden"))
		.map((card) => card.querySelector(".chat-name")?.textContent)
const chatsShown = (group: HTMLElement) => !group.classList.contains("folded")
const shown = (id: string) => !document.getElementById(id)?.classList.contains("hidden")

/** Two computers; the server's newest record is newer than the laptop's. */
const TWO_COMPUTERS: StoredChat[] = [
	{ id: "a", name: "Alpha plan", at: 1000, computer: LAPTOP },
	{ id: "b", name: "Beta notes", at: 3000, computer: LAPTOP },
	{ id: "c", name: "Gamma build", at: 4000, computer: SERVER },
	{ id: "d", name: "delta ALPHA check", at: 2000, computer: SERVER },
]

/** Types into the search box the way a person does. */
function search(text: string) {
	const box = document.getElementById("list-search") as HTMLInputElement
	box.value = text
	box.dispatchEvent(new Event("input", { bubbles: true }))
}

describe("relay chat page — the shared chats by computer", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		window.localStorage.clear()
		window.sessionStorage.clear()
	})

	afterEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		vi.clearAllTimers()
		vi.useRealTimers()
		document.body.innerHTML = ""
		Object.defineProperty(window, "location", original)
	})

	it("groups the chats under their computer, newest group and newest chat first, with the icon and a count", async () => {
		await openPage("", TWO_COMPUTERS)
		expect(groups().map(groupName)).toEqual(["doug-ai-stack", "Studio Laptop"])
		expect(cardNames(groups()[0])).toEqual(["Gamma build", "delta ALPHA check"])
		expect(cardNames(groups()[1])).toEqual(["Beta notes", "Alpha plan"])
		expect(heading(groups()[0]).querySelector("svg")?.getAttribute("data-kind")).toBe("server")
		expect(heading(groups()[1]).querySelector("svg")?.getAttribute("data-kind")).toBe("laptop")
		expect(heading(groups()[1]).querySelector(".computer-count")?.textContent).toBe("2")
	})

	it("shows the heading even when every chat is on one computer", async () => {
		await openPage("", [{ id: "a", name: "Alpha plan", at: 1000, computer: LAPTOP }])
		expect(groups().map(groupName)).toEqual(["Studio Laptop"])
	})

	it("puts a chat whose record names no computer under 'Computer not named'", async () => {
		await openPage("", [
			{ id: "a", name: "Alpha plan", at: 1000, computer: LAPTOP },
			{ id: "o", name: "Old version chat", at: 5000 },
		])
		expect(groups().map(groupName)).toEqual(["Computer not named", "Studio Laptop"])
		expect(cardNames(groups()[0])).toEqual(["Old version chat"])
	})

	it("keeps the flat list on a relay without stores", async () => {
		await openPage("", "no stores")
		expect(groups()).toHaveLength(0)
		expect(cardNames(document.getElementById("chat-list")!)).toEqual(["Flat one", "Flat two"])
	})

	it("folds a computer's chats when its heading is tapped, through the 5-second redraw and a reload", async () => {
		await openPage("", TWO_COMPUTERS)
		heading(groups()[1]).click()
		expect(chatsShown(groups()[1])).toBe(false)
		expect(heading(groups()[1]).getAttribute("aria-expanded")).toBe("false")
		expect(chatsShown(groups()[0])).toBe(true)

		await vi.advanceTimersByTimeAsync(5100)
		expect(chatsShown(groups()[1])).toBe(false)
		expect(JSON.parse(window.localStorage.getItem(FOLD_KEY) ?? "[]")).toEqual(["Studio Laptop"])

		document.body.innerHTML = ""
		await openPage("", TWO_COMPUTERS)
		expect(chatsShown(groups()[1])).toBe(false)

		heading(groups()[1]).click()
		expect(chatsShown(groups()[1])).toBe(true)
		expect(JSON.parse(window.localStorage.getItem(FOLD_KEY) ?? "[]")).toEqual([])
	})
})

describe("relay chat page — searching the shared chats", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		window.localStorage.clear()
		window.sessionStorage.clear()
	})

	afterEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		vi.clearAllTimers()
		vi.useRealTimers()
		document.body.innerHTML = ""
		Object.defineProperty(window, "location", original)
	})

	it("opens the box from the icon beside the heading, and closes it again from the icon", async () => {
		await openPage("", TWO_COMPUTERS)
		expect(shown("list-search")).toBe(false)
		document.getElementById("search-button")!.click()
		expect(shown("list-search")).toBe(true)
		search("alpha")
		document.getElementById("search-button")!.click()
		expect(shown("list-search")).toBe(false)
		expect(visibleGroups()).toHaveLength(2)
		expect(cardNames(groups()[1])).toEqual(["Beta notes", "Alpha plan"])
	})

	it("matches chat names across every computer, ignoring case, and hides a computer with no match", async () => {
		await openPage("", TWO_COMPUTERS)
		document.getElementById("search-button")!.click()
		search("ALPHA")
		expect(visibleGroups().map(groupName)).toEqual(["doug-ai-stack", "Studio Laptop"])
		expect(cardNames(groups()[0])).toEqual(["delta ALPHA check"])
		expect(cardNames(groups()[1])).toEqual(["Alpha plan"])

		search("gamma")
		expect(visibleGroups().map(groupName)).toEqual(["doug-ai-stack"])
	})

	it("matches every word typed, in any order", async () => {
		await openPage("", TWO_COMPUTERS)
		document.getElementById("search-button")!.click()
		search("check  delta")
		expect(cardNames(document.getElementById("chat-list")!)).toEqual(["delta ALPHA check"])
	})

	it("opens a folded computer while a search matches in it, and folds it again after", async () => {
		await openPage("", TWO_COMPUTERS)
		heading(groups()[1]).click()
		const laptop = () => groups().find((group) => groupName(group) === "Studio Laptop")!
		expect(chatsShown(laptop())).toBe(false)
		document.getElementById("search-button")!.click()
		search("beta")
		expect(chatsShown(laptop())).toBe(true)
		search("")
		expect(chatsShown(laptop())).toBe(false)
	})

	it("says 'No chats match' when nothing matches", async () => {
		await openPage("", TWO_COMPUTERS)
		document.getElementById("search-button")!.click()
		search("zzz")
		expect(visibleGroups()).toHaveLength(0)
		expect(shown("list-no-match")).toBe(true)
		expect(shown("list-empty")).toBe(false)
		search("")
		expect(shown("list-no-match")).toBe(false)
	})

	it("keeps the search through the 5-second redraw", async () => {
		await openPage("", TWO_COMPUTERS)
		document.getElementById("search-button")!.click()
		search("gamma")
		await vi.advanceTimersByTimeAsync(5100)
		expect(shown("list-search")).toBe(true)
		expect(cardNames(document.getElementById("chat-list")!)).toEqual(["Gamma build"])
	})

	it("searches the flat list of a relay without stores", async () => {
		await openPage("", "no stores")
		document.getElementById("search-button")!.click()
		search("two")
		expect(cardNames(document.getElementById("chat-list")!)).toEqual(["Flat two"])
	})
})

describe("relay chat page — an open chat's computer", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		window.localStorage.clear()
		window.sessionStorage.clear()
	})

	afterEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		vi.clearAllTimers()
		vi.useRealTimers()
		document.body.innerHTML = ""
		Object.defineProperty(window, "location", original)
	})

	it("names the computer on the header's second line, with its icon", async () => {
		await openPage("#session_c", TWO_COMPUTERS)
		const computer = document.getElementById("chat-computer")!
		expect(computer.textContent).toBe("doug-ai-stack")
		expect(computer.querySelector("svg")?.getAttribute("data-kind")).toBe("server")
	})

	it("leaves the computer out for a chat whose record names none", async () => {
		await openPage("#session_o", [{ id: "o", name: "Old version chat", at: 5000 }])
		expect(document.getElementById("chat-computer")!.textContent).toBe("")
	})
})
