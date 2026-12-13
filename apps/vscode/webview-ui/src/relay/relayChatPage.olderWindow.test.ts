import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The relay's chat page when two versions of Cline Cubed send the same chat: a window on 4.1.38 or later,
 * whose every whole chat, update, title and stamp carries the chat's mode, and a window on an older
 * version, which goes on sending a chat it sent before without it. Once one with the mode has come, those
 * without are left out; until then they are taken, so a chat only an older window sends is still shown.
 *
 * Each test opens one page against a stand-in relay, with a stand-in location (so no hash change reaches
 * a page from an earlier test), and clears the page's timers afterwards.
 */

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
const relaySends = (kind: string, payload: unknown) => queue.push({ kind, seq: ++seq, payload })
const syncs = () => sent.filter((event) => event.kind === "sync")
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

const MODE = {
	preset: "acceptEdits",
	mode: "act",
	actions: { readFiles: true, editFiles: true, executeSafeCommands: false, useBrowser: false, useMcp: false },
	presets: [],
	modes: { acceptEdits: { label: "Accept edits", description: "" } },
}
const AUTO = { readFiles: true }
const modeButton = () => document.getElementById("mode-button")?.getAttribute("title") ?? ""
const chatTitle = () => document.getElementById("chat-title")?.textContent ?? ""

/** Answers the page's request for the chat whole, as the window that answers the chat does. */
async function answerWhole(payload: Record<string, unknown>) {
	const request = syncs().at(-1)!
	relaySends("snapshot", {
		messages: [message(1)],
		working: false,
		title: "A chat",
		for: request.payload.requestId,
		...payload,
	})
	await vi.advanceTimersByTimeAsync(2000)
}
/** A whole chat from a window on 4.1.38 or later: it carries the chat's mode. */
const newerWhole = () => answerWhole({ stamp: "newer-stamp", autoApprove: AUTO, meta: { chatMode: MODE } })
/** An update as a window on an older version sends it: its own stamp, the switches, and no mode. */
const olderUpdate = (ts: number) =>
	relaySends("update", {
		messages: [message(ts)],
		order: [1, ts],
		working: false,
		autoApprove: AUTO,
		meta: {},
		stamp: "older-stamp",
	})

describe("relay chat page — two versions of Cline Cubed sending one chat", () => {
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

	it("leaves out an older window's update once a whole chat with the mode has come, and does not ask for the chat again", async () => {
		await openPage()
		await newerWhole()
		expect(modeButton()).toBe("Mode: Accept edits")
		const asked = syncs().length
		olderUpdate(2)
		await vi.advanceTimersByTimeAsync(4000)
		expect(modeButton()).toBe("Mode: Accept edits")
		expect(shown()).not.toContain("message 2")
		expect(syncs()).toHaveLength(asked)
	})

	it("leaves out an older window's title and stamp, and takes a title that carries the mode", async () => {
		await openPage()
		await newerWhole()
		const asked = syncs().length
		relaySends("title", { title: "The older window's name", stamp: "older-stamp" })
		relaySends("stamp", { stamp: "older-stamp" })
		await vi.advanceTimersByTimeAsync(4000)
		expect(chatTitle()).toBe("A chat")
		expect(syncs()).toHaveLength(asked)
		relaySends("title", { title: "The newer window's name", stamp: "newer-stamp", chatMode: MODE })
		await vi.advanceTimersByTimeAsync(4000)
		expect(chatTitle()).toBe("The newer window's name")
	})

	it("shows a chat only an older window sends, as before", async () => {
		await openPage()
		await answerWhole({ stamp: "older-stamp", autoApprove: AUTO, meta: {} })
		expect(modeButton()).toBe("Auto-approve")
		olderUpdate(2)
		await vi.advanceTimersByTimeAsync(4000)
		expect(shown()).toContain("message 2")
		expect(modeButton()).toBe("Auto-approve")
	})

	it("starts afresh when the newer window lets the chat go: it asks for the chat whole and takes the older window's", async () => {
		await openPage()
		await newerWhole()
		const asked = syncs().length
		relaySends("letGo", {})
		await vi.advanceTimersByTimeAsync(4000)
		expect(syncs()).toHaveLength(asked + 1)
		await answerWhole({ stamp: "older-stamp", autoApprove: AUTO, meta: {} })
		expect(modeButton()).toBe("Auto-approve")
		olderUpdate(2)
		await vi.advanceTimersByTimeAsync(4000)
		expect(shown()).toContain("message 2")
	})
})
