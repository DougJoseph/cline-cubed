import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The relay's chat page and the model's plain-language line for a tool call: a step's summary is the
 * line, or what the step did with the missing line named; a step's detail shows it above the command;
 * the approval card shows it above the exact command.
 *
 * Each test opens one page against a stand-in relay, with a stand-in location, answers the page's own
 * request for the chat whole, and clears the page's timers afterwards (the pattern of
 * relayChatPage.phoneQueue.test.ts).
 */

const NO_SUMMARY_NOTE = "(no summary description given by the AI)"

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
		.join("4.1.39+aaaa1111")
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
let pageListeners: Array<[string, EventListenerOrEventListenerObject]> = []
const addListener = window.addEventListener.bind(window)

async function openPage(messages: unknown[]) {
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
	// The page asks for the chat whole; the window that holds it answers with these messages.
	const request = sent.filter((event) => event.kind === "sync").at(-1)
	expect(request).toBeTruthy()
	queue.push({
		kind: "snapshot",
		seq: ++seq,
		payload: { messages, working: false, title: "A chat", for: request!.payload.requestId },
	})
	await vi.advanceTimersByTimeAsync(2000)
}

const click = async (element: Element | null | undefined) => {
	expect(element).toBeTruthy()
	;(element as HTMLElement).click()
	await vi.advanceTimersByTimeAsync(50)
}
const stepGroup = (label: string) =>
	[...document.querySelectorAll("button.steps")].find((node) => node.textContent?.toLowerCase().includes(label))
const stepRows = () => [...document.querySelectorAll("#sheet .step-row .text")].map((node) => node.textContent ?? "")

describe("relay chat page — the model's line on steps and approvals", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		queue = []
		sent = []
		seq = 0
		window.localStorage.clear()
		window.sessionStorage.clear()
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

	it("a command step's summary is the model's line, and one without names the missing line", async () => {
		await openPage([
			{ ts: 1, type: "say", say: "user_feedback", text: "go", partial: false },
			{ ts: 2, type: "say", say: "command", text: "ls -la", toolSummary: "List the folder", partial: false },
			{ ts: 3, type: "say", say: "command", text: "pwd", partial: false },
			{ ts: 4, type: "say", say: "text", text: "done", partial: false },
		])
		await click(stepGroup("ran 2 commands"))
		expect(stepRows()).toEqual(["List the folder", `pwd ${NO_SUMMARY_NOTE}`])

		// The step's detail shows the line above the command.
		await click(document.querySelectorAll("#sheet .step-row")[0])
		expect(document.querySelector("#sheet .detail-summary")?.textContent).toBe("List the folder")
		expect(document.querySelector("#sheet")?.textContent).toContain("ls -la")
	})

	it("an edit step shows the line; without one, what it did with the missing line named", async () => {
		const edit = (file: string) => JSON.stringify({ tool: "editedExistingFile", path: file, diff: "-a\n+b" })
		await openPage([
			{ ts: 1, type: "say", say: "user_feedback", text: "go", partial: false },
			{ ts: 2, type: "say", say: "tool", text: edit("src/a.ts"), toolSummary: "Change a to b in a.ts", partial: false },
			{ ts: 3, type: "say", say: "tool", text: edit("src/b.ts"), partial: false },
			{ ts: 4, type: "say", say: "text", text: "done", partial: false },
		])
		await click(stepGroup("edited 2 files"))
		const rows = stepRows()
		expect(rows[0]).toBe("Change a to b in a.ts")
		expect(rows[1]).toContain("src/b.ts")
		expect(rows[1].endsWith(NO_SUMMARY_NOTE)).toBe(true)
	})

	it("a command waiting for approval shows the line above the exact command", async () => {
		await openPage([
			{ ts: 1, type: "say", say: "user_feedback", text: "clean up", partial: false },
			{ ts: 2, type: "ask", ask: "command", text: "rm -rf build", toolSummary: "Delete the build folder", partial: false },
		])
		const card = document.querySelector(".waiting") as HTMLElement
		expect(card?.textContent).toContain("Run this command?")
		const line = card.querySelector(".waiting-line") as HTMLElement
		const pre = card.querySelector("pre") as HTMLElement
		expect(line.textContent).toBe("Delete the build folder")
		expect(pre.textContent).toBe("rm -rf build")
		// The line sits above the command, never in place of it.
		expect(line.compareDocumentPosition(pre) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
	})

	it("a command waiting for approval without a line names the missing line", async () => {
		await openPage([
			{ ts: 1, type: "say", say: "user_feedback", text: "clean up", partial: false },
			{ ts: 2, type: "ask", ask: "command", text: "rm -rf build", partial: false },
		])
		expect(document.querySelector(".waiting pre")?.textContent).toBe("rm -rf build")
		expect(document.querySelector(".waiting .waiting-line")?.textContent).toBe(NO_SUMMARY_NOTE)
	})
})
