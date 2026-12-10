import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The Devices section at the top of the relay's list: each computer with a VS Code window connected, and
 * that window's folder beneath it, from the relay's windows store. A tap on a folder asks that window for a
 * new chat, as "+ New Cline Cubed Session" does. "+ Add device" says how to connect another computer: the
 * steps and this relay's address, never its key. The section starts folded, as one button with the number of
 * computers; a tap opens it, and the phone remembers whether it is open.
 *
 * Each test opens one page against a stand-in relay and clears the page's timers afterwards.
 */

type Computer = { name: string; kind: string }
type Win = { id: string; folder: string; computer?: Computer }

const LAPTOP: Computer = { name: "Studio Laptop", kind: "laptop" }
const SERVER: Computer = { name: "build-server", kind: "server" }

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

let windows: Win[] | "no store"
let requests: Record<string, unknown>

async function openPage(listed: Win[] | "no store") {
	windows = listed
	requests = {}
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
			const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
			if (route === "pairing") {
				return jsonResponse({ paired: true })
			}
			if (route === "store/chats") {
				return jsonResponse({ records: {} })
			}
			if (route === "store/windows") {
				if (windows === "no store") {
					return jsonResponse({ error: "store_not_found" }, 404)
				}
				return jsonResponse({
					records: Object.fromEntries(
						windows.map((win) => [win.id, { value: { folder: win.folder, computer: win.computer }, at: 100 }]),
					),
				})
			}
			if (route.startsWith("store/requests/") && init?.method === "POST") {
				requests[route.slice("store/requests/".length)] = JSON.parse(init?.body ?? "{}")
				return jsonResponse({ ok: true })
			}
			if (route.startsWith("store/chats/")) {
				return jsonResponse({ error: "record_not_found" }, 404)
			}
			return jsonResponse({ accepted: 1, cursor: 0, dropped: 0 })
		}),
	)
	vi.stubGlobal("scrollTo", vi.fn())
	Object.defineProperty(window, "location", {
		configurable: true,
		value: {
			hash: "",
			origin: "https://relay.example",
			pathname: "/cline-cubed/",
			search: "",
			reload: vi.fn(),
			replace: vi.fn(),
		},
	})
	const { markup, script } = pageSource()
	document.body.innerHTML = markup
	new Function(script)()
	await vi.advanceTimersByTimeAsync(50)
}

const section = () => document.getElementById("devices") as HTMLElement
const sheet = () => document.getElementById("sheet") as HTMLElement
const rows = () => Array.from(section().querySelectorAll<HTMLButtonElement>(".window-row"))
const head = () => document.getElementById("devices-head") as HTMLButtonElement
const folded = () => section().classList.contains("folded")
async function openSection() {
	head().click()
	await vi.advanceTimersByTimeAsync(10)
}

describe("relay chat page — Devices", () => {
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

	it("lists each computer with its folders, above the shared chats", async () => {
		await openPage([
			{ id: "win-1", folder: "/Users/me/projects/site", computer: LAPTOP },
			{ id: "win-2", folder: "/home/dev/ai-stack", computer: SERVER },
			{ id: "win-3", folder: "/Users/me/projects/api", computer: LAPTOP },
		])
		expect(head().querySelector(".computer-name")?.textContent).toBe("Devices")
		const list = document.getElementById("list-view")!
		expect(Array.from(list.children).indexOf(section())).toBeLessThan(
			Array.from(list.children).indexOf(list.querySelector(".list-head")!),
		)
		const groups = Array.from(section().querySelectorAll(".window-group")).map((group) => group.textContent)
		expect(groups).toEqual(["build-server", "Studio Laptop"])
		expect(section().querySelectorAll(".window-group svg")[0].getAttribute("data-kind")).toBe("server")
		expect(rows().map((row) => row.querySelector(".text")?.firstChild?.textContent)).toEqual(["ai-stack", "api", "site"])
		expect(rows()[1].querySelector(".sub")?.textContent).toBe("/Users/me/projects/api")
		expect(document.getElementById("add-device")?.textContent).toBe("+ Add device")
	})

	it("is folded on a first visit, as one button with the number of computers", async () => {
		await openPage([
			{ id: "win-1", folder: "/Users/me/projects/site", computer: LAPTOP },
			{ id: "win-2", folder: "/home/dev/ai-stack", computer: SERVER },
			{ id: "win-3", folder: "/Users/me/projects/api", computer: LAPTOP },
		])
		expect(folded()).toBe(true)
		expect(head().getAttribute("aria-expanded")).toBe("false")
		expect(head().querySelector(".computer-name")?.textContent).toBe("Devices")
		expect(head().querySelector(".computer-count")?.textContent).toBe("2")
		expect(section().querySelector("#devices-body")?.contains(document.getElementById("add-device"))).toBe(true)
		expect(section().querySelector("#devices-body")?.contains(document.getElementById("device-list"))).toBe(true)
	})

	it("opens on a tap and stays open on a later visit; folds on a tap and stays folded", async () => {
		const listed = [{ id: "win-1", folder: "/Users/me/projects/site", computer: LAPTOP }]
		await openPage(listed)
		await openSection()
		expect(folded()).toBe(false)
		expect(head().getAttribute("aria-expanded")).toBe("true")
		await openPage(listed)
		expect(folded()).toBe(false)
		await openSection()
		expect(folded()).toBe(true)
		await openPage(listed)
		expect(folded()).toBe(true)
		expect(head().getAttribute("aria-expanded")).toBe("false")
	})

	it("shows the heading and + Add device only, with no window listed or no windows store", async () => {
		await openPage([])
		expect(head().querySelector(".computer-count")?.textContent).toBe("0")
		expect(section().classList.contains("hidden")).toBe(false)
		expect(rows()).toHaveLength(0)
		expect(document.getElementById("add-device")).not.toBeNull()
		await openPage("no store")
		expect(section().classList.contains("hidden")).toBe(false)
		expect(rows()).toHaveLength(0)
		expect(document.getElementById("add-device")).not.toBeNull()
	})

	it("asks the folder tapped for a new chat", async () => {
		await openPage([
			{ id: "win-1", folder: "/Users/me/projects/site", computer: LAPTOP },
			{ id: "win-2", folder: "/home/dev/ai-stack", computer: SERVER },
		])
		rows()[1].click()
		await vi.advanceTimersByTimeAsync(10)
		expect(Object.values(requests)).toEqual([{ value: { window: "win-1" } }])
		expect(document.getElementById("list-note")?.textContent).toBe("Opening a new chat in site…")
		rows()[0].click()
		await vi.advanceTimersByTimeAsync(10)
		expect(Object.keys(requests)).toHaveLength(1)
	})

	it("says how to connect another computer, with this relay's address and no key", async () => {
		await openPage([])
		document.getElementById("add-device")!.click()
		await vi.advanceTimersByTimeAsync(10)
		expect(sheet().classList.contains("hidden")).toBe(false)
		expect(sheet().querySelector("h2")?.textContent).toBe("Connect your computer")
		const text = sheet().textContent ?? ""
		expect(text).toContain("Install Cline Cubed in VS Code on that computer.")
		expect(text).toContain("Relay settings")
		expect(text).toContain("https://relay.example/cline-cubed/")
		expect(text).toContain("The key is not shown here.")
		expect(sheet().querySelector("input")).toBeNull()
	})
})
