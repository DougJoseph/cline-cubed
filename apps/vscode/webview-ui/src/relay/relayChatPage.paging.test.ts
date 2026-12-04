import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The relay's chat page holding part of a chat: it opens at the latest messages, asks for earlier ones
 * as the reader nears the top, keeps them while updates arrive, and takes only the chat whole it asked
 * for. The `···` menu chooses between that and loading the whole chat.
 *
 * Each test opens one page against a stand-in relay, with a stand-in location (so no hash change reaches
 * a page from an earlier test), and clears the page's timers afterwards.
 */

const LOAD_KEY = "cline-cubed-relay-load"

function pageSource(): { markup: string; script: string } {
	const file = readFileSync(path.resolve(__dirname, "../../../src/core/relay/relayChatPage.ts"), "utf8")
	const start = file.indexOf("String.raw`") + "String.raw`".length
	const page = file
		.slice(start, file.lastIndexOf("`"))
		.split("__CC_RELAY_VERSION__")
		.join("4.1.32")
		.split("__CC_BRAND_ICON__")
		.join("https://example.test/icon.png")
		.split("__CC_INSTALLED_BASE__")
		.join("4.1.31")
		.split("__CC_DISPLAY_SOURCE__")
		.join("sent")
		.split("__CC_SENT_AT__")
		.join("__CC_SENT_AT__")
		.split("__CC_DISPLAY_LABEL__")
		.join("4.1.35+aaaa1111")
	const scriptStart = page.indexOf("<script>")
	return { markup: page.slice(0, scriptStart), script: page.slice(scriptStart + 8, page.lastIndexOf("</script>")) }
}

function jsonResponse(body: unknown) {
	return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => body }
}

const original = Object.getOwnPropertyDescriptor(window, "location")!
let queue: Array<{ kind: string; seq: number; payload: any }> = []
let sent: Array<{ kind: string; payload: any }> = []
let seq = 0
// The scroll listeners a test's page put on the shared window, taken off after the test so a page from an
// earlier test never answers a later test's scrolling.
let pageListeners: Array<[string, EventListenerOrEventListenerObject]> = []
const addListener = window.addEventListener.bind(window)

const message = (ts: number) => ({ ts, type: "say", say: "text", text: `message ${ts}`, partial: false })
const messages = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => message(from + i))
const relaySends = (kind: string, payload: unknown) => queue.push({ kind, seq: ++seq, payload })
const syncs = () => sent.filter((event) => event.kind === "sync")
const earlierAsks = () => sent.filter((event) => event.kind === "earlier")
const shown = () => document.getElementById("messages")?.textContent ?? ""

/** A page as tall as a phone holding a long chat, scrolled to `y`. */
function screen(y: number) {
	Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 })
	Object.defineProperty(document.body, "scrollHeight", { configurable: true, value: 5000 })
	Object.defineProperty(window, "scrollY", { configurable: true, value: y })
}

async function openPage() {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
			const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
			if (route === "pairing") {
				return jsonResponse({ paired: true })
			}
			if (route.startsWith("store/")) {
				return jsonResponse({ ok: true, records: {} })
			}
			if (route === "chats") {
				return jsonResponse({ chats: [] })
			}
			if (route.endsWith("/inbound")) {
				for (const event of JSON.parse(init?.body ?? "{}").events ?? []) {
					sent.push(event)
				}
				return jsonResponse({ accepted: 1 })
			}
			if (url.includes("cursor=latest")) {
				return jsonResponse({ events: [], cursor: seq })
			}
			const events = queue.splice(0)
			return jsonResponse({ events, cursor: seq, dropped: 0 })
		}),
	)
	vi.stubGlobal("scrollTo", vi.fn())
	Object.defineProperty(window, "location", {
		configurable: true,
		value: { hash: "#session_chat-0001", pathname: "/cline-cubed/", search: "", reload: vi.fn() },
	})
	const { markup, script } = pageSource()
	document.body.innerHTML = markup
	window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: unknown) => {
		pageListeners.push([type, listener])
		addListener(type, listener, options as AddEventListenerOptions)
	}) as typeof window.addEventListener
	new Function(script)()
	window.addEventListener = addListener
	await vi.advanceTimersByTimeAsync(50)
}

/** Answers the page's request for the chat whole with the latest 30 of 100. */
async function answerWhole(extra: Record<string, unknown> = {}) {
	const request = syncs().at(-1)!
	relaySends("snapshot", { messages: messages(71, 100), more: true, working: false, for: request.payload.requestId, ...extra })
	await vi.advanceTimersByTimeAsync(2000)
}

describe("relay chat page — a chat held in part", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		queue = []
		sent = []
		seq = 0
		window.localStorage.clear()
		window.sessionStorage.clear()
		screen(4200)
	})

	afterEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		for (const [type, listener] of pageListeners) {
			window.removeEventListener(type, listener)
		}
		pageListeners = []
		vi.clearAllTimers()
		vi.useRealTimers()
		document.body.innerHTML = ""
		Object.defineProperty(window, "location", original)
	})

	it("asks for its latest messages by default, naming its request", async () => {
		await openPage()
		expect(syncs()).toHaveLength(1)
		expect(syncs()[0].payload.want).toBe("latest")
		expect(typeof syncs()[0].payload.requestId).toBe("string")
		expect(syncs()[0].payload.requestId.length).toBeGreaterThan(0)
	})

	it("asks for the whole chat when that was chosen on this phone", async () => {
		window.localStorage.setItem(LOAD_KEY, "all")
		await openPage()
		expect(syncs()[0].payload.want).toBe("all")
	})

	it("the menu offers the other way, switches to it, keeps it, and asks for the chat whole again", async () => {
		await openPage()
		document.getElementById("menu-button")!.click()
		expect(document.getElementById("load-menu-label")!.textContent).toBe("Load the whole chat")
		document.getElementById("load-menu-button")!.click()
		await vi.advanceTimersByTimeAsync(50)
		expect(window.localStorage.getItem(LOAD_KEY)).toBe("all")
		expect(syncs()).toHaveLength(2)
		expect(syncs()[1].payload.want).toBe("all")
		document.getElementById("menu-button")!.click()
		expect(document.getElementById("load-menu-label")!.textContent).toBe("Load as I scroll")
	})

	it("takes only the chat whole it asked for", async () => {
		await openPage()
		relaySends("snapshot", { messages: messages(1, 5), more: false, working: false, for: "another-phone" })
		await vi.advanceTimersByTimeAsync(2000)
		expect(shown()).not.toContain("message 1")
		await answerWhole()
		expect(shown()).toContain("message 100")
	})

	it("asks once for earlier messages when the reader nears the top, and puts them above", async () => {
		await openPage()
		await answerWhole()
		expect(earlierAsks()).toHaveLength(0)
		screen(100)
		window.dispatchEvent(new Event("scroll"))
		window.dispatchEvent(new Event("scroll"))
		await vi.advanceTimersByTimeAsync(50)
		expect(earlierAsks()).toHaveLength(1)
		expect(earlierAsks()[0].payload.before).toBe(71)
		expect(shown()).toContain("Loading earlier")
		// The page keeps the reader's place as the batch goes in above, which moves them off the top.
		screen(2000)
		relaySends("earlier", { messages: messages(41, 70), more: true, for: earlierAsks()[0].payload.requestId })
		await vi.advanceTimersByTimeAsync(2000)
		const text = shown()
		expect(text.indexOf("message 41")).toBeGreaterThan(-1)
		expect(text.indexOf("message 70")).toBeLessThan(text.indexOf("message 71"))
		expect(text).not.toContain("Loading earlier")
	})

	it("shows the start of the chat when nothing earlier is left", async () => {
		await openPage()
		await answerWhole({ messages: messages(1, 30), more: false })
		expect(shown()).toContain("Start of chat")
	})

	it("keeps the earlier messages it loaded when an update arrives", async () => {
		await openPage()
		await answerWhole()
		screen(100)
		window.dispatchEvent(new Event("scroll"))
		await vi.advanceTimersByTimeAsync(50)
		relaySends("earlier", { messages: messages(41, 70), more: true, for: earlierAsks()[0].payload.requestId })
		await vi.advanceTimersByTimeAsync(2000)
		relaySends("update", { messages: [message(101)], order: Array.from({ length: 30 }, (_, i) => 72 + i), working: false })
		await vi.advanceTimersByTimeAsync(2000)
		const text = shown()
		expect(text).toContain("message 41")
		expect(text).toContain("message 71")
		expect(text).toContain("message 101")
		expect(text.indexOf("message 100")).toBeLessThan(text.indexOf("message 101"))
	})

	it("asks for the chat whole when an update's order starts at a message it does not hold", async () => {
		await openPage()
		await answerWhole()
		relaySends("update", { messages: [message(500)], order: [400, 500], working: false })
		await vi.advanceTimersByTimeAsync(2000)
		expect(syncs()).toHaveLength(2)
	})

	it("puts a chat whole sent in parts together before showing it", async () => {
		window.localStorage.setItem(LOAD_KEY, "all")
		await openPage()
		const requestId = syncs()[0].payload.requestId
		relaySends("snapshot", { messages: messages(1, 50), more: false, working: false, for: requestId, part: 0, parts: 2 })
		await vi.advanceTimersByTimeAsync(2000)
		expect(shown()).not.toContain("message 25")
		relaySends("snapshot", { messages: messages(51, 100), more: false, working: false, for: requestId, part: 1, parts: 2 })
		await vi.advanceTimersByTimeAsync(2000)
		const text = shown()
		expect(text).toContain("message 25")
		expect(text).toContain("message 75")
		expect(text.indexOf("message 50")).toBeLessThan(text.indexOf("message 51"))
	})
})

describe("relay chat page — redrawing only what changed", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		queue = []
		sent = []
		seq = 0
		window.localStorage.clear()
		window.sessionStorage.clear()
		screen(4200)
	})

	afterEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		for (const [type, listener] of pageListeners) {
			window.removeEventListener(type, listener)
		}
		pageListeners = []
		vi.clearAllTimers()
		vi.useRealTimers()
		document.body.innerHTML = ""
		Object.defineProperty(window, "location", original)
	})

	/** The page's message elements, in order. */
	const replies = () => Array.from(document.querySelectorAll("#messages .reply"))

	it("an update to one message rebuilds only that message's element", async () => {
		await openPage()
		await answerWhole()
		const before = replies()
		expect(before).toHaveLength(30)
		relaySends("update", { messages: [{ ...message(100), text: "message 100, changed" }], working: false })
		await vi.advanceTimersByTimeAsync(2000)
		const after = replies()
		expect(after).toHaveLength(30)
		expect(after.slice(0, 29)).toEqual(before.slice(0, 29))
		after.slice(0, 29).forEach((node, i) => expect(node).toBe(before[i]))
		expect(after[29]).not.toBe(before[29])
		expect(after[29].textContent).toContain("message 100, changed")
	})

	it("a new message adds one element and keeps the others", async () => {
		await openPage()
		await answerWhole()
		const before = replies()
		relaySends("update", { messages: [message(101)], order: Array.from({ length: 30 }, (_, i) => 72 + i), working: false })
		await vi.advanceTimersByTimeAsync(2000)
		const after = replies()
		expect(after).toHaveLength(31)
		after.slice(0, 30).forEach((node, i) => expect(node).toBe(before[i]))
		expect(after[30].textContent).toContain("message 101")
	})

	it("earlier messages go in above, and the elements already shown are kept", async () => {
		await openPage()
		await answerWhole()
		const before = replies()
		screen(100)
		window.dispatchEvent(new Event("scroll"))
		await vi.advanceTimersByTimeAsync(50)
		screen(2000)
		relaySends("earlier", { messages: messages(41, 70), more: true, for: earlierAsks()[0].payload.requestId })
		await vi.advanceTimersByTimeAsync(2000)
		const after = replies()
		expect(after).toHaveLength(60)
		after.slice(30).forEach((node, i) => expect(node).toBe(before[i]))
		expect(after[0].textContent).toContain("message 41")
	})
})
