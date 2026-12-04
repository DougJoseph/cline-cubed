import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The relay's chat page deciding whether this device is paired. The relay answers "not paired"
 * whenever no credential in a request matched a record, which includes a request the browser sent
 * without the device's cookie. The page reloads once before believing that answer, and shows the pair
 * screen only if the relay still says "not paired" after the reload.
 *
 * Each test opens one page against a stand-in relay, with a stand-in location that counts reloads (so
 * no hash change reaches a page from an earlier test), and clears the page's timers afterwards.
 */

const RELOAD_MARK = "cline-cubed-relay-unpaired-reload:/cline-cubed/"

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
let reloads = vi.fn()
let requests: string[] = []

/** Opens the page at `hash`, against a relay whose pairing check answers `paired`. */
async function openPage(hash: string, paired: boolean) {
	requests = []
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: { method?: string }) => {
			const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
			requests.push(`${init?.method ?? "GET"} ${route}`)
			if (route === "pairing") {
				return jsonResponse({ paired })
			}
			if (route === "pair") {
				paired = true
				return jsonResponse({ ok: true })
			}
			if (route.startsWith("store/")) {
				return jsonResponse({ ok: true, records: {} })
			}
			if (route === "chats") {
				return jsonResponse({ chats: [] })
			}
			if (route.endsWith("/inbound")) {
				return jsonResponse({ accepted: 1 })
			}
			return jsonResponse({ events: [], cursor: 0, dropped: 0 })
		}),
	)
	vi.stubGlobal("scrollTo", vi.fn())
	Object.defineProperty(window, "location", {
		configurable: true,
		value: { hash, pathname: "/cline-cubed/", search: "", reload: reloads },
	})
	const { markup, script } = pageSource()
	document.body.innerHTML = markup
	new Function(script)()
	await vi.advanceTimersByTimeAsync(50)
}

const pairScreenShown = () => !document.getElementById("pair-view")?.classList.contains("hidden")
const chatShown = () => !document.getElementById("chat-view")?.classList.contains("hidden")

describe("relay chat page — whether this device is paired", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		reloads = vi.fn()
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

	it("a page answered 'not paired' reloads once instead of believing it", async () => {
		await openPage("#session_chat-0001", false)
		expect(reloads).toHaveBeenCalledTimes(1)
		expect(pairScreenShown()).toBe(false)
		expect(window.sessionStorage.getItem(RELOAD_MARK)).not.toBeNull()
	})

	it("after that reload, an answer of paired opens the chat and clears the reload mark", async () => {
		window.sessionStorage.setItem(RELOAD_MARK, "1")
		await openPage("#session_chat-0001", true)
		expect(reloads).not.toHaveBeenCalled()
		expect(chatShown()).toBe(true)
		expect(window.sessionStorage.getItem(RELOAD_MARK)).toBeNull()
	})

	it("after that reload, 'not paired' again shows the pair screen, clears the mark, and reloads no more", async () => {
		window.sessionStorage.setItem(RELOAD_MARK, "1")
		await openPage("#session_chat-0001", false)
		expect(reloads).not.toHaveBeenCalled()
		expect(pairScreenShown()).toBe(true)
		expect(window.sessionStorage.getItem(RELOAD_MARK)).toBeNull()
	})

	it("a pairing link pairs without reloading", async () => {
		await openPage("#pair-ABCD-EFGH", false)
		expect(reloads).not.toHaveBeenCalled()
		expect(requests).toContain("POST pair")
	})

	it("a 'not paired' answer while a paired chat is open reloads once instead of showing the pair screen", async () => {
		await openPage("#session_chat-0001", true)
		expect(chatShown()).toBe(true)
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
				if (route === "pairing") {
					return jsonResponse({ paired: false })
				}
				return {
					ok: false,
					status: 401,
					headers: { get: () => "application/json" },
					json: async () => ({ error: "not_paired" }),
				}
			}),
		)
		await vi.advanceTimersByTimeAsync(5000)
		expect(reloads).toHaveBeenCalledTimes(1)
		expect(pairScreenShown()).toBe(false)
	})
})
