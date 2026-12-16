import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The relay's chat page and the chat's second queue: what the phone sends goes there once a copy of the
 * open chat carrying the chat's mode has come (so only a window on this build, which holds the chat,
 * reads it), and to the chat's own queue before that. A setting change that has not shown up is sent
 * again; a message never is.
 *
 * Adapted from the page test for two versions of Cline Cubed, whose notes follow.
 *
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
let sent: Array<{ kind: string; payload: any; route: string }> = []
// Set to make the relay answer that the chat's second queue is not there.
let secondQueueMissing = false
// How many of the next sends to the relay never reach it, as a dropped connection does.
let sendsLost = 0
// The chat records the list is drawn from.
let listRecords: Record<string, unknown> = {}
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

async function openPage(hash = "#session_chat-0001") {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
			const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
			if (route === "pairing") {
				return jsonResponse({ paired: true })
			}
			if (route.startsWith("store/")) {
				return jsonResponse({ ok: true, records: listRecords })
			}
			if (route === "chats") {
				return jsonResponse({ chats: [] })
			}
			if (route.endsWith("/inbound")) {
				if (sendsLost > 0) {
					sendsLost--
					throw new TypeError("Failed to fetch")
				}
				if (secondQueueMissing && route.includes("-phone/")) {
					return {
						ok: false,
						status: 404,
						headers: { get: () => "application/json" },
						json: async () => ({ error: "session_not_found" }),
					}
				}
				for (const event of JSON.parse(init?.body ?? "{}").events ?? []) {
					sent.push({ ...event, route })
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
		value: { hash, pathname: "/cline-cubed/", search: "", reload: vi.fn() },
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
	effort: "low",
	effortLevels: ["none", "low", "high"],
	presets: ["manual", "acceptEdits"],
	modes: { manual: { label: "Manual", description: "" }, acceptEdits: { label: "Accept edits", description: "" } },
}
const AUTO = { readFiles: true }
const OWN = "session/chat-0001/inbound"
const SECOND = "session/chat-0001-phone/inbound"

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
const newerWhole = () => answerWhole({ stamp: "newer-stamp", autoApprove: AUTO, meta: { chatMode: MODE } })
const click = async (element: Element | null | undefined) => {
	expect(element).toBeTruthy()
	;(element as HTMLElement).click()
	await vi.advanceTimersByTimeAsync(50)
}
const openSheet = () => click(document.getElementById("mode-button"))
const presetRow = (label: string) =>
	[...document.querySelectorAll("#sheet .preset-row")].find((row) => row.textContent?.includes(label))
const effortButton = (label: string) =>
	[...document.querySelectorAll("#sheet .effort-row button")].find((button) => button.textContent === label)
const of = (kind: string) => sent.filter((event) => event.kind === kind)

describe("relay chat page — what the phone sends goes to the chat's second queue", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		queue = []
		sent = []
		seq = 0
		secondQueueMissing = false
		sendsLost = 0
		listRecords = {}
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

	it("sends to the chat's own queue until a copy with the mode has come, and to the second queue after", async () => {
		await openPage()
		expect(syncs()[0].route).toBe(OWN)
		await newerWhole()
		await openSheet()
		await click(presetRow("Manual"))
		expect(of("mode").at(-1)).toMatchObject({ route: SECOND, payload: { preset: "manual" } })
	})

	it("goes back to the chat's own queue after a let-go, and asks for the chat whole there", async () => {
		await openPage()
		await newerWhole()
		relaySends("letGo", {})
		await vi.advanceTimersByTimeAsync(4000)
		expect(syncs().at(-1)!.route).toBe(OWN)
	})

	it("sends to the chat's own queue when the relay has no second queue for the chat", async () => {
		secondQueueMissing = true
		await openPage()
		await newerWhole()
		await openSheet()
		await click(effortButton("High"))
		await vi.advanceTimersByTimeAsync(500)
		expect(of("effort").at(-1)).toMatchObject({ route: OWN, payload: { effort: "high" } })
	})

	it("sends an effort change again while it has not shown up, and a message only once", async () => {
		await openPage()
		await newerWhole()
		await openSheet()
		await click(effortButton("High"))
		expect(of("effort")).toHaveLength(1)
		await vi.advanceTimersByTimeAsync(9000)
		expect(of("effort").length).toBeGreaterThan(1)
		expect(of("effort").every((event) => event.payload.effort === "high")).toBe(true)
		// Once the chat shows it, nothing more is sent.
		relaySends("update", {
			messages: [],
			working: false,
			autoApprove: AUTO,
			meta: { chatMode: { ...MODE, effort: "high" } },
			stamp: "newer-stamp",
		})
		await vi.advanceTimersByTimeAsync(2000)
		const confirmed = of("effort").length
		await vi.advanceTimersByTimeAsync(9000)
		expect(of("effort")).toHaveLength(confirmed)
		await click(document.querySelector("#sheet .sheet-head button"))
		const input = document.getElementById("message-input") as HTMLTextAreaElement
		input.value = "hello from the phone"
		document.getElementById("composer")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }))
		await vi.advanceTimersByTimeAsync(20000)
		expect(of("message")).toHaveLength(1)
		expect(of("message")[0].route).toBe(SECOND)
	})

	it("keeps a mode, effort or auto-approve change whose send never reached the relay, and sends it again", async () => {
		await openPage()
		await newerWhole()
		await openSheet()
		sendsLost = 1
		await click(presetRow("Manual"))
		expect(of("mode")).toHaveLength(0)
		expect(presetRow("Manual")?.classList.contains("pending")).toBe(true)
		await vi.advanceTimersByTimeAsync(4000)
		expect(of("mode")).toMatchObject([{ route: SECOND, payload: { preset: "manual" } }])
		relaySends("update", {
			messages: [],
			working: false,
			autoApprove: AUTO,
			meta: { chatMode: { ...MODE, preset: "manual" } },
			stamp: "newer-stamp",
		})
		await vi.advanceTimersByTimeAsync(2000)
		sendsLost = 1
		await click(effortButton("High"))
		expect(of("effort")).toHaveLength(0)
		await vi.advanceTimersByTimeAsync(4000)
		expect(of("effort")).toMatchObject([{ route: SECOND, payload: { effort: "high" } }])
		relaySends("update", {
			messages: [],
			working: false,
			autoApprove: AUTO,
			meta: { chatMode: { ...MODE, preset: "manual", effort: "high" } },
			stamp: "newer-stamp",
		})
		await vi.advanceTimersByTimeAsync(2000)
		sendsLost = 1
		await click(document.querySelector("#sheet .auto-row button"))
		expect(of("autoApprove")).toHaveLength(0)
		await vi.advanceTimersByTimeAsync(4000)
		expect(of("autoApprove")).toHaveLength(1)
		expect(of("autoApprove")[0].route).toBe(SECOND)
	})

	it("draws the five Auto-approve options as one row of toggles, each icon and name in one button", async () => {
		await openPage()
		await newerWhole()
		await openSheet()
		const row = document.querySelector("#sheet .auto-row")
		expect(row).toBeTruthy()
		const toggles = [...row!.querySelectorAll("button")]
		expect(toggles.map((button) => button.querySelector(".auto-name")?.textContent)).toEqual([
			"Read",
			"Edit",
			"Commands",
			"Web Fetch",
			"MCP",
		])
		for (const button of toggles) {
			expect(button.querySelector("svg")).toBeTruthy()
		}
		// Read is on in the chat's settings; the rest are off.
		expect(toggles.map((button) => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false", "false"])
		expect(toggles[0].classList.contains("on")).toBe(true)
		expect(toggles[1].classList.contains("on")).toBe(false)
		expect(toggles[0].getAttribute("aria-label")).toBe("Read, on")
		expect(toggles[1].getAttribute("aria-label")).toBe("Edit, off")
		await click(toggles[1])
		await vi.advanceTimersByTimeAsync(100)
		expect(of("autoApprove")).toMatchObject([{ payload: { action: "editFiles", enabled: true } }])
	})

	it("sends a rename from the list to both of the chat's queues", async () => {
		listRecords = { "chat-0001": { value: { name: "A chat", working: false, window: "w1" }, at: 1 } }
		await openPage("")
		await vi.advanceTimersByTimeAsync(500)
		await click(document.querySelector("#chat-list .edit-name"))
		const input = document.querySelector("form.chat-rename input") as HTMLInputElement
		input.value = "A new name"
		document.querySelector("form.chat-rename")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }))
		await vi.advanceTimersByTimeAsync(500)
		expect(
			of("rename")
				.map((event) => event.route)
				.sort(),
		).toEqual([OWN, SECOND].sort())
		expect(of("rename").every((event) => event.payload.name === "A new name")).toBe(true)
	})
})
