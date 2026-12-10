import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * "+ New Cline Cubed Session" on the relay's list of shared chats. Each VS Code window with Remote Control
 * connected lists itself in the relay's windows store (its computer and folder). The button shows only
 * when one has; with one window a tap asks it at once, with more a picker asks which. The request goes
 * into the requests store under a new id; the window opens an empty chat under that same id, marked as
 * waiting for its first message, and the page opens it. A waiting chat is left out of the list. Once the
 * chat's first message starts it, the waiting chat says where it moved, and the page follows.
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

/** A stand-in relay: its chats, windows and requests stores, and each chat's outbound queue. */
type Relay = {
	chats: Record<string, { value: Record<string, unknown>; at: number }>
	windows: Win[] | "no store"
	requests: Record<string, { value: unknown }>
	outbound: Record<string, Array<{ kind: string; payload: unknown; seq: number }>>
}

let relay: Relay
let location: { hash: string; pathname: string; search: string; reload: () => void; replace: (to: string) => void }

async function openPage(hash: string, windows: Win[] | "no store", chats: Relay["chats"] = {}) {
	relay = { chats, windows, requests: {}, outbound: {} }
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
			const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
			const method = init?.method ?? "GET"
			if (route === "pairing") {
				return jsonResponse({ paired: true })
			}
			if (route === "store/chats") {
				return jsonResponse({ records: relay.chats })
			}
			if (route.startsWith("store/chats/")) {
				const found = relay.chats[route.slice("store/chats/".length)]
				return found ? jsonResponse({ record: found }) : jsonResponse({ error: "record_not_found" }, 404)
			}
			if (route === "store/windows") {
				if (relay.windows === "no store") {
					return jsonResponse({ error: "store_not_found" }, 404)
				}
				return jsonResponse({
					records: Object.fromEntries(
						relay.windows.map((win) => [win.id, { value: { folder: win.folder, computer: win.computer }, at: 100 }]),
					),
				})
			}
			if (route.startsWith("store/requests/") && method === "POST") {
				relay.requests[route.slice("store/requests/".length)] = JSON.parse(init?.body ?? "{}")
				return jsonResponse({ ok: true })
			}
			const outbound = /^session\/([^/]+)\/outbound$/.exec(route)
			if (outbound) {
				const events = relay.outbound[outbound[1]] ?? []
				const cursor = events.length ? events[events.length - 1].seq : 0
				const after = Number(new URL(url, "http://localhost").searchParams.get("cursor")) || 0
				return jsonResponse({ events: events.filter((event) => event.seq > after), cursor, dropped: 0 })
			}
			return jsonResponse({ accepted: 1, cursor: 0, dropped: 0 })
		}),
	)
	vi.stubGlobal("scrollTo", vi.fn())
	location = { hash, pathname: "/cline-cubed/", search: "", reload: vi.fn(), replace: vi.fn() }
	Object.defineProperty(window, "location", { configurable: true, value: location })
	const { markup, script } = pageSource()
	document.body.innerHTML = markup
	new Function(script)()
	await vi.advanceTimersByTimeAsync(50)
}

const button = () => document.getElementById("new-session") as HTMLButtonElement
const buttonShown = () => !button().classList.contains("hidden")
const note = () => document.getElementById("list-note")?.textContent ?? ""
const requestIds = () => Object.keys(relay.requests)

describe("relay chat page — a new Cline Cubed session", () => {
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

	it("shows no button while no window has listed itself, nor on a relay without the windows store", async () => {
		await openPage("", [])
		expect(buttonShown()).toBe(false)
		await openPage("", "no store")
		expect(buttonShown()).toBe(false)
	})

	it("with one window, asks it for a new chat at once and opens the chat when the window lists it", async () => {
		await openPage("", [{ id: "win-1", folder: "/Users/me/projects/site", computer: LAPTOP }])
		expect(buttonShown()).toBe(true)
		expect(button().textContent).toBe("+ New Cline Cubed Session")

		button().click()
		await vi.advanceTimersByTimeAsync(10)
		expect(document.getElementById("sheet")?.classList.contains("hidden")).toBe(true)
		expect(requestIds()).toHaveLength(1)
		const id = requestIds()[0]
		expect(id).toMatch(/^new_[a-f0-9]{24}$/)
		expect(relay.requests[id]).toEqual({ value: { window: "win-1" } })
		expect(note()).toBe("Opening a new chat in site…")
		expect(button().disabled).toBe(true)

		await vi.advanceTimersByTimeAsync(2100)
		expect(location.hash).toBe("")
		relay.chats[id] = { value: { name: "New chat", working: false, pending: true, computer: LAPTOP }, at: 200 }
		await vi.advanceTimersByTimeAsync(1100)
		expect(location.hash).toBe(`#session_${id}`)
	})

	it("with several windows, asks which, under the computer each is on, and asks the one tapped", async () => {
		await openPage("", [
			{ id: "win-1", folder: "/Users/me/projects/site", computer: LAPTOP },
			{ id: "win-2", folder: "/home/dev/ai-stack", computer: SERVER },
			{ id: "win-3", folder: "/Users/me/projects/api", computer: LAPTOP },
		])
		button().click()
		await vi.advanceTimersByTimeAsync(10)
		const sheet = document.getElementById("sheet")!
		expect(sheet.classList.contains("hidden")).toBe(false)
		expect(requestIds()).toHaveLength(0)
		const groups = Array.from(sheet.querySelectorAll(".window-group")).map((group) => group.textContent)
		expect(groups).toEqual(["build-server", "Studio Laptop"])
		const rows = Array.from(sheet.querySelectorAll<HTMLButtonElement>(".window-row"))
		expect(rows.map((row) => row.querySelector(".text")?.firstChild?.textContent)).toEqual(["ai-stack", "api", "site"])
		expect(rows[1].querySelector(".sub")?.textContent).toBe("/Users/me/projects/api")
		expect(sheet.querySelectorAll(".window-group svg")[0].getAttribute("data-kind")).toBe("server")

		rows[1].click()
		await vi.advanceTimersByTimeAsync(10)
		expect(sheet.classList.contains("hidden")).toBe(true)
		expect(Object.values(relay.requests)).toEqual([{ value: { window: "win-3" } }])
	})

	it("says the window did not answer after 30 seconds with no chat, and lets the button be tapped again", async () => {
		await openPage("", [{ id: "win-1", folder: "/Users/me/projects/site", computer: LAPTOP }])
		button().click()
		await vi.advanceTimersByTimeAsync(29_000)
		expect(note()).toBe("Opening a new chat in site…")
		await vi.advanceTimersByTimeAsync(2_000)
		expect(note()).toBe("That VS Code window did not answer. It may be closed or asleep.")
		expect(button().disabled).toBe(false)
		expect(location.hash).toBe("")
	})

	it("leaves a chat still waiting for its first message out of the list", async () => {
		await openPage("", [{ id: "win-1", folder: "/x/site", computer: LAPTOP }], {
			shared: { value: { name: "A shared chat", working: false, computer: LAPTOP }, at: 100 },
			new_0123456789abcdef01234567: {
				value: { name: "New chat", working: false, pending: true, computer: LAPTOP },
				at: 200,
			},
		})
		const names = Array.from(document.querySelectorAll(".chat-link .chat-name")).map((name) => name.textContent)
		expect(names).toEqual(["A shared chat"])
	})

	it("follows a new chat to its own id once its first message has started it", async () => {
		const id = "new_0123456789abcdef01234567"
		await openPage(`#session_${id}`, [], {
			[id]: { value: { name: "New chat", working: false, pending: true }, at: 200 },
		})
		expect(location.replace).not.toHaveBeenCalled()
		relay.outbound[id] = [{ kind: "moved", payload: { to: "1796175535926_scwx4" }, seq: 1 }]
		await vi.advanceTimersByTimeAsync(1600)
		expect(location.replace).toHaveBeenCalledWith("#session_1796175535926_scwx4")
	})
})
