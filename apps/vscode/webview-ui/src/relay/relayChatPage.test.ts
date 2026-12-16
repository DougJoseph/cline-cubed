import { readFileSync } from "node:fs"
import path from "node:path"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The relay's chat page, run in a browser-like document against a stand-in relay. The page is the
 * text of RELAY_CHAT_PAGE in the extension's source, read as text so this test needs nothing from
 * the extension's build.
 */
/** Where the relay says the served chat display code came from: "sent" by Cline Cubed, or "built-in". */
let displaySource = "sent"
/** When Cline Cubed sent the code, as the extension writes it in; "" leaves the page as built into index.php. */
let sentAt = ""
/** The label of the page's code, as the extension writes it in when it sends the code. */
const PAGE_LABEL = "4.1.33+aaaa1111"

function pageSource(): { markup: string; script: string } {
	const file = readFileSync(path.resolve(__dirname, "../../../src/core/relay/relayChatPage.ts"), "utf8")
	const start = file.indexOf("String.raw`") + "String.raw`".length
	// The extension writes in the version and the icon, and the relay writes in its own version and
	// where the code came from; the test writes in stand-ins the same way.
	const page = file
		.slice(start, file.lastIndexOf("`"))
		.split("__CC_RELAY_VERSION__")
		.join("4.1.32")
		.split("__CC_BRAND_ICON__")
		.join("https://example.test/icon.png")
		.split("__CC_INSTALLED_BASE__")
		.join(displaySource === "sent" ? "4.1.31" : "4.1.32")
		.split("__CC_DISPLAY_SOURCE__")
		.join(displaySource)
		.split("__CC_SENT_AT__")
		.join(sentAt || "__CC_SENT_AT__")
		.split("__CC_DISPLAY_LABEL__")
		.join(PAGE_LABEL)
	const scriptStart = page.indexOf("<script>")
	return { markup: page.slice(0, scriptStart), script: page.slice(scriptStart + 8, page.lastIndexOf("</script>")) }
}

function jsonResponse(body: unknown) {
	return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => body }
}

/** Opens the page on one chat, and lets the test decide what the relay hands it next. */
function openPage(firstContextUsed: number, messages: unknown[] = []) {
	const queue: unknown[] = [
		{
			kind: "snapshot",
			seq: 1,
			payload: {
				messages,
				working: false,
				title: "A chat",
				workspace: "project",
				meta: { context: { used: firstContextUsed, window: 1200, compactAt: 1000 }, usage: {}, allChatsCost: 0 },
			},
		},
	]
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			const route = new URL(url, "http://localhost").searchParams.get("route")
			if (route === "pairing") {
				return jsonResponse({ paired: true })
			}
			if (url.includes("cursor=latest")) {
				return jsonResponse({ events: [], cursor: 0 })
			}
			if (route?.endsWith("/inbound")) {
				return jsonResponse({ accepted: 1 })
			}
			// The page's own presence record; it takes nothing from the chat's queue.
			if (route?.startsWith("store/")) {
				return jsonResponse({ ok: true })
			}
			const events = queue.splice(0)
			return jsonResponse({ events, cursor: events.length ? 99 : 99, dropped: 0 })
		}),
	)
	// The test document does not scroll; the page's scroll-to-bottom is a no-op here.
	vi.stubGlobal("scrollTo", vi.fn())
	const { markup, script } = pageSource()
	document.body.innerHTML = markup
	window.location.hash = "#session_chat-0001"
	new Function(script)()
	return {
		relaySends: (event: unknown) => queue.push(event),
	}
}

/**
 * A tab that is hidden and shown, and a reply that grows. These run first and on ONE page: a page
 * from an earlier test stays attached to the document and would answer the same events, so counting
 * the requests the page makes needs there to be no page before it.
 */
describe("relay chat page — a hidden tab, and a reply that grows", () => {
	type Request = {
		route: string
		method: string
		kinds: string[]
		url: string
		events: Array<{ kind: string; payload?: { label?: string } }>
	}
	const requests: Request[] = []
	const queue: unknown[] = []
	let visibility = "visible"

	const setVisibility = (value: string) => {
		visibility = value
		document.dispatchEvent(new Event("visibilitychange"))
	}
	const polls = () =>
		requests.filter(
			(request) =>
				request.route.endsWith("/outbound") && request.url.includes("cursor=") && !request.url.includes("cursor=latest"),
		)
	const syncs = () => requests.filter((request) => request.route.endsWith("/inbound") && request.kinds.includes("sync"))
	const text = () => document.getElementById("messages")?.textContent ?? ""
	const settle = () => vi.advanceTimersByTimeAsync(50)

	beforeAll(async () => {
		vi.useFakeTimers()
		Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility })
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
				const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
				const body = init?.body ? JSON.parse(init.body) : {}
				requests.push({
					route,
					method: init?.method ?? "GET",
					kinds: (body.events ?? []).map((event: { kind: string }) => event.kind),
					url,
					events: body.events ?? [],
				})
				if (route === "pairing") {
					return jsonResponse({ paired: true })
				}
				if (url.includes("cursor=latest")) {
					return jsonResponse({ events: [], cursor: 99 })
				}
				if (route.endsWith("/inbound")) {
					return jsonResponse({ accepted: 1 })
				}
				if (route.startsWith("store/")) {
					return jsonResponse({ ok: true })
				}
				const events = queue.splice(0)
				return jsonResponse({ events, cursor: 99, dropped: 0 })
			}),
		)
		vi.stubGlobal("scrollTo", vi.fn())
		const { markup, script } = pageSource()
		document.body.innerHTML = markup
		window.location.hash = "#session_chat-0001"
		queue.push({ kind: "snapshot", seq: 1, payload: { messages: [], working: false, title: "A chat", workspace: "project" } })
		new Function(script)()
		await vi.advanceTimersByTimeAsync(200)
	})

	afterAll(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
		delete (document as unknown as Record<string, unknown>).visibilityState
		document.body.innerHTML = ""
	})

	it("a shown tab polls on its own, and sends no request for the whole chat at 60 seconds", async () => {
		requests.length = 0
		await vi.advanceTimersByTimeAsync(125_000)
		expect(polls().length).toBeGreaterThan(10)
		// The page used to ask for the chat whole every 60 seconds; it no longer does.
		expect(syncs()).toEqual([])
	})

	it("a hidden tab reads only the notices list: no chat polls and no presence beats", async () => {
		setVisibility("hidden")
		await settle()
		requests.length = 0
		await vi.advanceTimersByTimeAsync(130_000)
		// The notices list is read while hidden, so a notice can still raise an alert.
		expect(requests.filter((request) => request.route === "store/notices/all").length).toBeGreaterThan(0)
		expect(requests.filter((request) => request.route !== "store/notices/all")).toEqual([])
	})

	it("showing the tab polls at once, sends the chat-whole request once, and beats again", async () => {
		requests.length = 0
		setVisibility("visible")
		await vi.advanceTimersByTimeAsync(1)
		expect(polls().length).toBe(1)
		expect(syncs().length).toBe(1)
		expect(requests.some((request) => request.route === "store/presence/me")).toBe(true)
		// And it goes on polling after.
		await vi.advanceTimersByTimeAsync(5000)
		expect(polls().length).toBeGreaterThan(2)
		expect(syncs().length).toBe(1)
	})

	it("a visibility event while the tab was never hidden sends nothing", async () => {
		requests.length = 0
		setVisibility("visible")
		await vi.advanceTimersByTimeAsync(1)
		expect(syncs()).toEqual([])
	})

	it("a reply that grows is added to, and ends with its whole text", async () => {
		queue.push({
			kind: "update",
			seq: 2,
			payload: { messages: [{ ts: 10, type: "say", say: "text", text: "Hel", partial: true }], order: [10], working: true },
		})
		await vi.advanceTimersByTimeAsync(2000)
		expect(text()).toContain("Hel")
		queue.push({
			kind: "update",
			seq: 3,
			payload: {
				messages: [{ ts: 10, type: "say", say: "text", append: "lo wor", from: 3, partial: true }],
				order: [10],
				working: true,
			},
		})
		queue.push({
			kind: "update",
			seq: 4,
			payload: {
				messages: [{ ts: 10, type: "say", say: "text", append: "ld", from: 9, partial: false }],
				order: [10],
				working: false,
			},
		})
		await vi.advanceTimersByTimeAsync(2000)
		expect(text()).toContain("Hello world")
	})

	it("a message rewritten is sent whole and replaces the text held", async () => {
		queue.push({
			kind: "update",
			seq: 5,
			payload: {
				messages: [{ ts: 10, type: "say", say: "text", text: "Goodbye", partial: false }],
				order: [10],
				working: false,
			},
		})
		await vi.advanceTimersByTimeAsync(2000)
		expect(text()).toContain("Goodbye")
		expect(text()).not.toContain("Hello world")
	})

	it("an update with no order changes its message and keeps every other message, in place", async () => {
		queue.push({
			kind: "update",
			seq: 5,
			payload: {
				messages: [{ ts: 11, type: "say", say: "text", text: "Second", partial: false }],
				order: [10, 11],
				working: false,
			},
		})
		await vi.advanceTimersByTimeAsync(2000)
		queue.push({
			kind: "update",
			seq: 5,
			payload: {
				messages: [{ ts: 11, type: "say", say: "text", text: "Second, changed", partial: false }],
				working: false,
			},
		})
		await vi.advanceTimersByTimeAsync(2000)
		const shown = text()
		expect(shown).toContain("Second, changed")
		expect(shown.indexOf("Goodbye")).toBeGreaterThan(-1)
		expect(shown.indexOf("Goodbye")).toBeLessThan(shown.indexOf("Second, changed"))
	})

	it("an addition to text the page does not hold the start of is not guessed at; the page asks for the chat whole", async () => {
		requests.length = 0
		queue.push({
			kind: "update",
			seq: 6,
			payload: {
				messages: [{ ts: 10, type: "say", say: "text", append: "zzz", from: 99, partial: false }],
				order: [10],
				working: false,
			},
		})
		await vi.advanceTimersByTimeAsync(2000)
		expect(text()).toContain("Goodbye")
		expect(text()).not.toContain("zzz")
		expect(syncs().length).toBe(1)
	})

	it("its request for the chat whole carries the label of its own code", async () => {
		requests.length = 0
		setVisibility("hidden")
		await settle()
		setVisibility("visible")
		await vi.advanceTimersByTimeAsync(1)
		const asked = syncs().flatMap((request) => request.events.filter((event) => event.kind === "sync"))
		expect(asked.length).toBe(1)
		expect(asked[0].payload?.label).toBe(PAGE_LABEL)
	})

	describe("an update carrying the label of other code", () => {
		const reloads = vi.fn()
		const original = Object.getOwnPropertyDescriptor(window, "location")!
		beforeAll(() => {
			// jsdom's location cannot be changed in place, so the page sees a stand-in that counts reloads.
			Object.defineProperty(window, "location", {
				configurable: true,
				value: { hash: window.location.hash, reload: reloads },
			})
			window.sessionStorage.clear()
		})
		afterAll(() => {
			Object.defineProperty(window, "location", original)
		})

		const sendUpdate = (label: string, seq: number) =>
			queue.push({ kind: "update", seq, payload: { messages: [], order: [], working: false, label } })

		it("an update with the page's own label reloads nothing", async () => {
			sendUpdate(PAGE_LABEL, 20)
			await vi.advanceTimersByTimeAsync(2000)
			expect(reloads).not.toHaveBeenCalled()
		})

		it("reloads the page once, and not again for the same label", async () => {
			sendUpdate("4.1.34+bbbb2222", 21)
			await vi.advanceTimersByTimeAsync(2000)
			expect(reloads).toHaveBeenCalledTimes(1)
			sendUpdate("4.1.34+bbbb2222", 22)
			await vi.advanceTimersByTimeAsync(2000)
			expect(reloads).toHaveBeenCalledTimes(1)
		})

		it("reloads again for a label newer still", async () => {
			queue.push({ kind: "snapshot", seq: 23, payload: { messages: [], working: false, label: "4.1.35+cccc3333" } })
			await vi.advanceTimersByTimeAsync(2000)
			expect(reloads).toHaveBeenCalledTimes(2)
		})
	})

	it("the chat list refreshes every 5 seconds while shown, not at all while hidden, and at once when shown again", async () => {
		// One refresh reads `store/chats`, and here also `chats` after it, since this relay's store answers with no records.
		const listReads = () => requests.filter((request) => request.route === "store/chats")
		window.location.hash = ""
		await vi.advanceTimersByTimeAsync(200)
		requests.length = 0
		await vi.advanceTimersByTimeAsync(10_100)
		expect(listReads().length).toBeGreaterThanOrEqual(2)
		setVisibility("hidden")
		await settle()
		requests.length = 0
		await vi.advanceTimersByTimeAsync(60_000)
		expect(listReads()).toEqual([])
		setVisibility("visible")
		await vi.advanceTimersByTimeAsync(1)
		expect(listReads().length).toBe(1)
	})
})

describe("relay chat page — context warning bar", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		document.body.innerHTML = ""
	})

	it("stays hidden below 80% of the way to compaction", async () => {
		openPage(500)
		await vi.waitFor(() => expect(document.getElementById("ring-text")?.textContent).toBe("50%"), { timeout: 4000 })
		expect(document.getElementById("context-bar")?.classList.contains("hidden")).toBe(true)
	})

	it("appears past 80%, and turns to the warning color past 95%", async () => {
		const page = openPage(850)
		const bar = () => document.getElementById("context-bar") as HTMLElement
		await vi.waitFor(() => expect(bar().classList.contains("hidden")).toBe(false), { timeout: 4000 })
		expect(bar().textContent).toContain("Context 85% full")
		expect(bar().classList.contains("warn")).toBe(false)

		page.relaySends({
			kind: "update",
			seq: 2,
			payload: { messages: [], order: [], working: false, meta: { context: { used: 960, window: 1200, compactAt: 1000 } } },
		})
		await vi.waitFor(() => expect(bar().classList.contains("warn")).toBe(true), { timeout: 4000 })
		expect(bar().textContent).toContain("Context 96% full")
		expect(document.getElementById("ring")?.classList.contains("warn")).toBe(true)
	})
})

describe("relay chat page — the chat's name and renaming it", () => {
	// Pages from earlier tests stay attached to the window and wake on an address change. Each change
	// is made while the relay never answers, so they wait quietly instead of taking a later test's events.
	const quietly = async (hash: string) => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		window.location.hash = hash
		await new Promise((resolve) => setTimeout(resolve, 30))
	}

	afterEach(async () => {
		// Back to the address the other tests' pages open on, while this page's elements still exist for
		// the old scripts that wake on it; then cleared.
		await quietly("#session_chat-0001")
		document.body.innerHTML = ""
	})

	it("the menu's Rename reads Rename Chat", () => {
		openPage(0)
		expect(document.getElementById("rename-button")?.textContent).toBe("✎Rename Chat")
	})

	it("tapping the name opens a sheet with the whole name and folder, and its Rename Chat opens the rename box", async () => {
		openPage(100)
		await vi.waitFor(() => expect(document.getElementById("chat-title")?.textContent).toBe("A chat"), { timeout: 4000 })
		document.getElementById("chat-titles")?.click()
		const sheet = document.getElementById("sheet") as HTMLElement
		expect(sheet.classList.contains("hidden")).toBe(false)
		expect(document.getElementById("whole-name")?.textContent).toBe("A chat")
		expect(sheet.querySelector(".name-sheet .folder")?.textContent).toBe(document.getElementById("chat-folder")?.textContent)
		document.getElementById("name-sheet-rename")?.click()
		expect(sheet.classList.contains("hidden")).toBe(true)
		expect(document.getElementById("rename-form")?.classList.contains("hidden")).toBe(false)
		expect((document.getElementById("rename-input") as HTMLInputElement).value).toBe("A chat")
	})

	/** Opens the list of shared chats, recording every event posted to a chat's inbound queue. */
	async function openList(chats: Array<{ id: string; name: string }>) {
		const { markup, script } = pageSource()
		document.body.innerHTML = markup
		await quietly("")
		const posted: Array<{ route: string; events: Array<{ kind: string; payload: { name?: string } }> }> = []
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: { body?: string }) => {
				const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
				if (route === "pairing") {
					return jsonResponse({ paired: true })
				}
				if (route === "chats") {
					return jsonResponse({ chats })
				}
				if (route.endsWith("/inbound")) {
					posted.push({ route, events: JSON.parse(init?.body ?? "{}").events })
					return jsonResponse({ accepted: 1 })
				}
				return jsonResponse({ events: [], cursor: 0, dropped: 0 })
			}),
		)
		vi.stubGlobal("scrollTo", vi.fn())
		new Function(script)()
		return posted
	}

	it("the list's ✎ turns a card into a name box, and Save sends that chat a rename", async () => {
		const posted = await openList([{ id: "chat-77", name: "A very long chat name that the list cuts short" }])
		await vi.waitFor(() => expect(document.querySelector(".chat-link .edit-name")).not.toBeNull(), { timeout: 4000 })
		;(document.querySelector(".chat-link .edit-name") as HTMLButtonElement).click()
		const form = document.querySelector("form.chat-rename") as HTMLFormElement
		const input = form.querySelector("input") as HTMLInputElement
		expect(input.value).toBe("A very long chat name that the list cuts short")
		expect(document.querySelector(".chat-link")).toBeNull()
		input.value = "Shorter"
		form.requestSubmit()
		// The chat is not open, so the rename goes to both of its queues: its own, and the second queue a
		// window on 4.1.38 or later reads.
		await vi.waitFor(() => expect(posted).toHaveLength(2), { timeout: 4000 })
		expect(posted.map((post) => post.route).sort()).toEqual(["session/chat-77-phone/inbound", "session/chat-77/inbound"])
		for (const post of posted) {
			expect(post.events).toMatchObject([{ kind: "rename", payload: { name: "Shorter" } }])
		}
		expect(window.location.hash).toBe("")
	})

	it("Cancel puts the card back and sends nothing", async () => {
		const posted = await openList([{ id: "chat-78", name: "Keep me" }])
		await vi.waitFor(() => expect(document.querySelector(".chat-link .edit-name")).not.toBeNull(), { timeout: 4000 })
		;(document.querySelector(".chat-link .edit-name") as HTMLButtonElement).click()
		const cancel = Array.from(document.querySelectorAll("form.chat-rename button")).find(
			(button) => button.textContent === "Cancel",
		) as HTMLButtonElement
		cancel.click()
		await vi.waitFor(() => expect(document.querySelector(".chat-link .chat-name")?.textContent).toBe("Keep me"), {
			timeout: 4000,
		})
		expect(posted).toHaveLength(0)
	})
})

describe("relay chat page — a notice is quiet, an error is not", () => {
	// The page keeps polling after a test; a relay that never answers again leaves it waiting quietly.
	afterEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		document.body.innerHTML = ""
	})

	it("draws a notice as a quiet reply and an error as an error", async () => {
		openPage(0, [
			{
				ts: 1,
				type: "say",
				say: "notice",
				text: "3 always-remembered file(s) are being sent to a remote model endpoint on every request.",
				partial: false,
			},
			{ ts: 2, type: "say", say: "error", text: "Failed to start task: boom", partial: false },
		])
		await vi.waitFor(() => expect(document.body.textContent).toContain("Failed to start task"), { timeout: 4000 })
		const replies = Array.from(document.querySelectorAll(".reply"))
		const notice = replies.find((node) => node.textContent?.includes("remote model endpoint")) as HTMLElement
		const error = replies.find((node) => node.textContent?.includes("Failed to start task")) as HTMLElement
		expect(notice.classList.contains("notice")).toBe(true)
		expect(notice.classList.contains("error")).toBe(false)
		expect(error.classList.contains("error")).toBe(true)
	})

	it("draws a waiting question's choices as buttons, and a tap sends that choice", async () => {
		const question = { question: "Which way?", options: ["The first way", "The second way"] }
		const page = openPage(0, [{ ts: 1, type: "ask", ask: "followup", text: JSON.stringify(question), partial: false }])
		await vi.waitFor(() => expect(document.querySelectorAll(".choices .choice").length).toBe(2), { timeout: 4000 })
		const choices = Array.from(document.querySelectorAll(".choices .choice")) as HTMLButtonElement[]
		expect(choices.map((choice) => choice.textContent)).toEqual(["The first way", "The second way"])
		choices[1].click()
		const fetchMock = vi.mocked(fetch)
		await vi.waitFor(
			() => {
				const sent = fetchMock.mock.calls
					.map(([, init]) => (init as { body?: string } | undefined)?.body ?? "")
					.filter((body) => body.includes('"kind":"message"'))
				expect(sent.length).toBe(1)
				expect(JSON.parse(sent[0]).events[0].payload).toEqual({ text: "The second way" })
			},
			{ timeout: 4000 },
		)
		// VS Code shows the choice in the chat, so the page counts it delivered and stops waiting on it;
		// a page still waiting would go on drawing its chat over the next test's page.
		page.relaySends({
			kind: "update",
			seq: 2,
			payload: {
				messages: [{ ts: 2, type: "say", say: "user_feedback", text: "The second way", partial: false }],
				order: [1, 2],
				working: false,
			},
		})
		await vi.waitFor(() => expect(document.querySelectorAll(".choices .choice").length).toBe(0), { timeout: 4000 })
	})

	it("draws no choices for a question that is no longer the chat's last message", async () => {
		const question = { response: "Here is my plan.", options: ["Go ahead", "Change it"] }
		openPage(0, [
			{ ts: 1, type: "ask", ask: "plan_mode_respond", text: JSON.stringify(question), partial: false },
			{ ts: 2, type: "say", say: "user_feedback", text: "Go ahead", partial: false },
		])
		await vi.waitFor(() => expect(document.body.textContent).toContain("Here is my plan."), { timeout: 4000 })
		expect(document.querySelectorAll(".choices .choice").length).toBe(0)
	})

	it("draws the model's reply in Plan mode as it draws one in Act mode", async () => {
		openPage(0, [
			{ ts: 1, type: "say", say: "plan_completion_result", text: "Here is the plan.", partial: false },
			{ ts: 2, type: "say", say: "completion_result", text: "Here is the result.", partial: false },
		])
		await vi.waitFor(() => expect(document.body.textContent).toContain("Here is the result."), { timeout: 4000 })
		const replies = Array.from(document.querySelectorAll(".reply.md.done"))
		expect(replies.map((node) => node.textContent?.includes("Here is the plan."))).toContain(true)
		expect(replies.map((node) => node.textContent?.includes("Here is the result."))).toContain(true)
	})
})

describe("relay chat page — a markdown table", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		document.body.innerHTML = ""
	})

	it("lets a wide table scroll: its cells wrap only between words, never inside one", () => {
		// The page breaks words anywhere (`#app{overflow-wrap:anywhere}`), which let a table squeeze to any
		// width, one letter per line, so its box never scrolled. The test document does no layout, so this
		// reads the cell rule itself.
		const rule = pageSource().markup.match(/\.md-table th,\.md-table td\{[^}]*\}/)?.[0] ?? ""
		expect(rule).toContain("overflow-wrap:normal")
		expect(rule).toContain("word-break:normal")
		expect(rule).not.toContain("break-word")
	})

	it("draws a markdown table as a table inside a sideways-scrolling box", async () => {
		// One message, with a cell unique to this test: earlier pages stay alive in this file, so the
		// table is looked for only inside the message carrying this marker.
		openPage(0, [
			{
				ts: 1,
				type: "say",
				say: "text",
				text: "| Item | Note |\n| --- | --- |\n| Alpha | zebra-marker-9 |\n| Beta | broken \\| pipe |",
				partial: false,
			},
		])
		await vi.waitFor(() => expect(document.body.textContent).toContain("zebra-marker-9"), { timeout: 4000 })

		const reply = Array.from(document.querySelectorAll(".reply")).find((node) => node.textContent?.includes("zebra-marker-9"))
		expect(reply).toBeTruthy()
		const wrap = reply?.querySelector(".md-table-wrap")
		expect(wrap).not.toBeNull()
		const table = reply?.querySelector("table.md-table")
		expect(table).not.toBeNull()

		const header = Array.from(table?.querySelectorAll("thead th") ?? []).map((cell) => cell.textContent)
		expect(header).toEqual(["Item", "Note"])

		const rows = Array.from(table?.querySelectorAll("tbody tr") ?? []).map((row) =>
			Array.from(row.querySelectorAll("td")).map((cell) => cell.textContent),
		)
		expect(rows).toEqual([
			["Alpha", "zebra-marker-9"],
			["Beta", "broken | pipe"],
		])

		// The separator row is drawn as a table, not left as raw markdown pipes and dashes.
		expect(reply?.textContent).not.toContain("---")
	})
})

describe("relay chat page — opening a chat while the network drops", () => {
	// The page keeps polling after a test; a relay that never answers again leaves it waiting quietly.
	afterEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		document.body.innerHTML = ""
	})

	it("tries the open again until it goes through, and shows the chat without being reopened", async () => {
		let failOpen = true
		// Pages from earlier tests stay alive and poll the same stand-in relay. The open hands this page
		// a position no earlier page holds, and only a poll from that position is given the chat, so the
		// chat can appear only through an open of this page that went through.
		const OPENED_AT = 4242
		const queue: unknown[] = [
			{
				kind: "snapshot",
				seq: 1,
				payload: {
					messages: [{ ts: 1, type: "say", say: "user_feedback", text: "Opened after the drop", partial: false }],
					working: false,
					title: "A chat",
					workspace: "project",
					meta: { context: { used: 0, window: 1200, compactAt: 1000 }, usage: {}, allChatsCost: 0 },
				},
			},
		]
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				const route = new URL(url, "http://localhost").searchParams.get("route")
				if (route === "pairing") {
					return jsonResponse({ paired: true })
				}
				if (url.includes("cursor=latest")) {
					if (failOpen) {
						// What Safari's fetch throws when the network goes away mid-request.
						throw new TypeError("Load failed")
					}
					return jsonResponse({ events: [], cursor: OPENED_AT })
				}
				if (route?.endsWith("/inbound")) {
					return jsonResponse({ accepted: 1 })
				}
				if (route?.startsWith("store/")) {
					return jsonResponse({ ok: true })
				}
				if (!url.includes(`cursor=${OPENED_AT}`)) {
					return jsonResponse({ events: [], cursor: 99, dropped: 0 })
				}
				const events = queue.splice(0)
				return jsonResponse({ events, cursor: OPENED_AT + 1, dropped: 0 })
			}),
		)
		vi.stubGlobal("scrollTo", vi.fn())
		const { markup, script } = pageSource()
		document.body.innerHTML = markup
		window.location.hash = "#session_chat-0001"
		new Function(script)()

		await vi.waitFor(() => expect(document.getElementById("status-line")?.textContent).toContain("Load failed"), {
			timeout: 4000,
		})
		failOpen = false
		await vi.waitFor(() => expect(document.body.textContent).toContain("Opened after the drop"), { timeout: 9000 })
		await vi.waitFor(() => expect(document.getElementById("status-line")?.textContent).toBe(""), { timeout: 4000 })
	}, 20_000)
})

describe("relay chat page — a message's images", () => {
	// The page keeps polling after a test; a relay that never answers again leaves it waiting quietly.
	afterEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		document.body.innerHTML = ""
	})

	const sent = (extra: Record<string, unknown>) => ({
		ts: 1,
		type: "say",
		say: "user_feedback",
		text: "Here they are",
		partial: false,
		...extra,
	})

	it("shows [image] for one image", async () => {
		openPage(0, [sent({ hasImages: true, imageCount: 1 })])
		await vi.waitFor(() => expect(document.body.textContent).toContain("Here they are"), { timeout: 4000 })
		expect(document.body.textContent).toContain("[image]")
		expect(document.body.textContent).not.toContain("images]")
	})

	it("shows how many when there are several", async () => {
		openPage(0, [sent({ hasImages: true, imageCount: 3 })])
		await vi.waitFor(() => expect(document.body.textContent).toContain("[3 images]"), { timeout: 4000 })
		expect(document.body.textContent).not.toContain("[image]")
	})

	it("shows [image] when told only that there are images, as an earlier Cline Cubed tells it", async () => {
		openPage(0, [sent({ hasImages: true })])
		await vi.waitFor(() => expect(document.body.textContent).toContain("[image]"), { timeout: 4000 })
	})
})

describe("relay chat page — each message's time", () => {
	// The page keeps polling after a test; a relay that never answers again leaves it waiting quietly.
	afterEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		document.body.innerHTML = ""
	})

	const made = Date.UTC(2026, 10, 30, 19, 52, 5, 803)
	// The formatter puts an ordinary or a narrow no-break space before AM/PM depending on its ICU
	// build; the comparisons treat every kind of space alike.
	const spaces = (text: string | null | undefined) => (text ?? "").replace(/\s/g, " ")
	// What VS Code's label holds in full, and what it shows collapsed, for the same moment.
	const full = (at: number) =>
		new Intl.DateTimeFormat("en-US", {
			month: "short",
			day: "numeric",
			year: "numeric",
			hour: "numeric",
			minute: "2-digit",
			second: "2-digit",
			fractionalSecondDigits: 3,
			hour12: true,
		}).format(new Date(at))
	const short = (at: number) =>
		new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(at))
	/** The text drawn at full size: everything outside the collapsed detail pieces. */
	const collapsed = (label: Element) =>
		Array.from(label.childNodes)
			.filter((node) => !(node instanceof HTMLElement && node.classList.contains("msg-time-detail")))
			.map((node) => node.textContent)
			.join("")

	it("shows the time of a post and of a response at the top of each, short, as VS Code does", async () => {
		openPage(0, [
			{ ts: 1, type: "say", say: "user_feedback", text: "My question", partial: false, createdAt: made },
			{ ts: 2, type: "say", say: "text", text: "The answer", partial: false, createdAt: made + 60_000 },
		])
		await vi.waitFor(() => expect(document.body.textContent).toContain("The answer"), { timeout: 4000 })
		const replies = Array.from(document.querySelectorAll(".reply"))
		const labels = replies.map((reply) => reply.querySelector(".msg-time") as Element)
		expect(spaces(collapsed(labels[0]))).toBe(spaces(short(made)))
		expect(spaces(collapsed(labels[1]))).toBe(spaces(short(made + 60_000)))
		expect(collapsed(labels[0])).toMatch(/^\d{1,2}:\d{2}\s[AP]M$/)
		expect(replies[0].firstElementChild?.className).toBe("msg-time")
	})

	it("holds the full date, seconds and milliseconds, and a tap expands it and another shrinks it", async () => {
		openPage(0, [{ ts: 1, type: "say", say: "user_feedback", text: "My question", partial: false, createdAt: made }])
		await vi.waitFor(() => expect(document.body.textContent).toContain("My question"), { timeout: 4000 })
		const label = document.querySelector(".msg-time") as HTMLElement
		expect(spaces(label.textContent)).toBe(spaces(full(made)))
		expect(label.textContent).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}:\d{2}\.\d{3}\s[AP]M$/)
		expect(label.querySelectorAll(".msg-time-detail")).toHaveLength(2)
		expect(label.classList.contains("open")).toBe(false)
		label.click()
		expect(label.classList.contains("open")).toBe(true)
		label.click()
		expect(label.classList.contains("open")).toBe(false)
	})

	it("shows no time for a message that has none, as one from an older chat's history", async () => {
		openPage(0, [{ ts: 1, type: "say", say: "text", text: "From history", partial: false }])
		await vi.waitFor(() => expect(document.body.textContent).toContain("From history"), { timeout: 4000 })
		expect(document.querySelector(".msg-time")).toBeNull()
	})
})

describe("relay chat page — text boxes an iPhone will not zoom in on", () => {
	// The page keeps polling after a test; a relay that never answers again leaves it waiting quietly.
	afterEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		document.body.innerHTML = ""
	})

	it("gives the message box, the pairing code box and the rename box 16-pixel text", async () => {
		// The page's own base style, as the relay serves it around the page, sets 15-pixel text.
		const base = document.createElement("style")
		base.textContent = "body{font:15px/1.5 system-ui,sans-serif}input,button{font:inherit}"
		document.head.appendChild(base)
		openPage(0)
		const boxes = [
			document.querySelector(".composer textarea"),
			document.getElementById("pair-code"),
			document.getElementById("rename-input"),
		]
		for (const box of boxes) {
			expect(box).not.toBeNull()
			expect(getComputedStyle(box as Element).fontSize).toBe("16px")
		}
		base.remove()
	})
})

describe("relay chat page — sending messages back to back", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		document.body.innerHTML = ""
	})

	/**
	 * Opens the page on one chat with a relay that holds each message post open until the test
	 * answers it, and records the text of every message posted.
	 */
	function openHeldPage() {
		const posted: string[] = []
		const held: Array<(failed?: boolean) => void> = []
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: { body?: string }) => {
				const route = new URL(url, "http://localhost").searchParams.get("route")
				if (route === "pairing") {
					return jsonResponse({ paired: true })
				}
				if (route?.endsWith("/inbound")) {
					const body = JSON.parse(init?.body ?? "{}") as { events: Array<{ kind: string; payload: { text?: string } }> }
					const message = body.events.find((event) => event.kind === "message")
					if (!message) {
						return jsonResponse({ accepted: 1 })
					}
					posted.push(message.payload.text ?? "")
					return new Promise((resolve) => {
						held.push((failed) =>
							resolve(
								failed
									? {
											ok: false,
											status: 500,
											headers: { get: () => "application/json" },
											json: async () => ({ error: "relay_save_failed" }),
										}
									: jsonResponse({ accepted: 1 }),
							),
						)
					})
				}
				return jsonResponse({ events: [], cursor: 0, dropped: 0 })
			}),
		)
		vi.stubGlobal("scrollTo", vi.fn())
		const { markup, script } = pageSource()
		document.body.innerHTML = markup
		window.location.hash = "#session_chat-0001"
		new Function(script)()
		const box = () => document.getElementById("message-input") as HTMLTextAreaElement
		const submit = (text: string) => {
			box().value = text
			document.getElementById("composer")?.dispatchEvent(new Event("submit", { cancelable: true }))
		}
		return { posted, held, box, submit }
	}

	it("keeps what is typed while the previous message is still sending", async () => {
		const page = openHeldPage()
		page.submit("message 1")
		await vi.waitFor(() => expect(page.posted).toEqual(["message 1"]))
		const boxAfterSend = page.box().value
		// The next message is typed while the first is still on its way, and the first then lands.
		page.box().value = "message 2"
		page.held[0]()
		await new Promise((resolve) => setTimeout(resolve, 50))
		const boxAfterFirstLands = page.box().value
		page.submit(page.box().value)
		await new Promise((resolve) => setTimeout(resolve, 50))
		expect({ boxAfterSend, boxAfterFirstLands, posted: page.posted }).toEqual({
			boxAfterSend: "",
			boxAfterFirstLands: "message 2",
			posted: ["message 1", "message 2"],
		})
	})

	it("puts a message back in the box when its send fails", async () => {
		const page = openHeldPage()
		page.submit("message 3")
		await vi.waitFor(() => expect(page.posted).toEqual(["message 3"]))
		page.held[0](true)
		await vi.waitFor(() => expect(page.box().value).toBe("message 3"))
	})
})

describe("relay chat page — the suggested reply", () => {
	// Pages from earlier tests are still running, and follow the address to the next test's chat.
	// Each page here is handed its own fetch, which stops answering once its test ends, and the
	// global fetch the earlier pages use never answers, so only this test's page sees its events.
	const ended: Array<() => void> = []
	beforeEach(() => {
		vi.stubGlobal("fetch", () => new Promise(() => {}))
	})
	afterEach(async () => {
		for (const end of ended.splice(0)) {
			end()
		}
		// An answer already on its way lands before the document is cleared.
		await new Promise((resolve) => setTimeout(resolve, 100))
		vi.unstubAllGlobals()
		vi.stubGlobal("fetch", () => new Promise(() => {}))
		document.body.innerHTML = ""
	})
	let chatNumber = 0

	const meta = (suggestion: string) => ({
		context: { used: 0, window: 1200, compactAt: 1000 },
		usage: {},
		allChatsCost: 0,
		suggestion,
	})

	/** Opens the page on a chat whose snapshot carries this suggestion, recording each message posted. */
	function openSuggestionPage(suggestion: string, working = false) {
		chatNumber++
		const chatId = `chat-suggest-${chatNumber}`
		const posted: string[] = []
		const queue: unknown[] = []
		// Sent whenever the page asks for the chat whole, as the extension does.
		const snapshot = [
			{
				kind: "snapshot",
				seq: 1,
				payload: {
					messages: [
						{ ts: 1, type: "say", say: "text", text: "Should I write the plan?", partial: false, hasImages: false },
					],
					working,
					title: "A chat",
					workspace: "project",
					meta: meta(suggestion),
				},
			},
		]
		let live = true
		ended.push(() => {
			live = false
		})
		const pageFetch = vi.fn(async (url: string, init?: { body?: string }) => {
			if (!live) {
				return new Promise(() => {})
			}
			const route = new URL(url, "http://localhost").searchParams.get("route")
			if (route === "pairing") {
				return jsonResponse({ paired: true })
			}
			if (url.includes("cursor=latest")) {
				return jsonResponse({ events: [], cursor: 0 })
			}
			if (route === `session/${chatId}/inbound`) {
				const body = JSON.parse(init?.body ?? "{}") as { events: Array<{ kind: string; payload: { text?: string } }> }
				for (const event of body.events) {
					if (event.kind === "message") {
						posted.push(event.payload.text ?? "")
					}
					if (event.kind === "sync") {
						queue.push(...snapshot)
					}
				}
				return jsonResponse({ accepted: 1 })
			}
			if (route !== `session/${chatId}/outbound`) {
				return jsonResponse({ events: [], cursor: 99, dropped: 0 })
			}
			const events = queue.splice(0)
			return jsonResponse({ events, cursor: 99, dropped: 0 })
		})
		vi.stubGlobal("scrollTo", vi.fn())
		const { markup, script } = pageSource()
		document.body.innerHTML = markup
		window.location.hash = `#session_${chatId}`
		new Function("fetch", script)(pageFetch)
		const box = () => document.getElementById("message-input") as HTMLTextAreaElement
		const tab = () => document.getElementById("suggestion-tab") as HTMLButtonElement
		const press = (init: KeyboardEventInit) => {
			const event = new KeyboardEvent("keydown", { cancelable: true, ...init })
			box().dispatchEvent(event)
			return event
		}
		return { posted, box, tab, press, relaySends: (event: unknown) => queue.push(event) }
	}

	it("shows the suggestion in the empty box with a Tab button", async () => {
		const page = openSuggestionPage("yes, write the plan")
		await vi.waitFor(() => expect(page.tab().classList.contains("hidden")).toBe(false), { timeout: 4000 })
		expect(page.box().placeholder).toBe("yes, write the plan")
		expect(page.box().value).toBe("")
	})

	it("a tap on Tab puts the suggestion in the box and sends nothing", async () => {
		const page = openSuggestionPage("yes, write the plan")
		await vi.waitFor(() => expect(page.tab().classList.contains("hidden")).toBe(false), { timeout: 4000 })
		page.tab().click()
		expect(page.box().value).toBe("yes, write the plan")
		expect(page.tab().classList.contains("hidden")).toBe(true)
		await new Promise((resolve) => setTimeout(resolve, 50))
		expect(page.posted).toEqual([])
	})

	it("the Tab key puts it in the box, but not with Shift held or with text in the box", async () => {
		const page = openSuggestionPage("yes, write the plan")
		await vi.waitFor(() => expect(page.tab().classList.contains("hidden")).toBe(false), { timeout: 4000 })
		const shifted = page.press({ key: "Tab", shiftKey: true })
		expect({ value: page.box().value, prevented: shifted.defaultPrevented }).toEqual({ value: "", prevented: false })

		page.box().value = "n"
		page.box().dispatchEvent(new Event("input"))
		expect(page.tab().classList.contains("hidden")).toBe(true)
		const typed = page.press({ key: "Tab" })
		expect({ value: page.box().value, prevented: typed.defaultPrevented }).toEqual({ value: "n", prevented: false })

		page.box().value = ""
		page.box().dispatchEvent(new Event("input"))
		const plain = page.press({ key: "Tab" })
		expect({ value: page.box().value, prevented: plain.defaultPrevented }).toEqual({
			value: "yes, write the plan",
			prevented: true,
		})
	})

	it("is hidden while the model is working, and goes when an update carries none", async () => {
		const page = openSuggestionPage("yes, write the plan", true)
		await vi.waitFor(() => expect(document.getElementById("working")?.classList.contains("hidden")).toBe(false), {
			timeout: 4000,
		})
		expect(page.tab().classList.contains("hidden")).toBe(true)
		expect(page.box().placeholder).toBe("Message this chat")

		page.relaySends({ kind: "update", seq: 2, payload: { messages: [], order: [1], working: false, meta: meta("yes, go") } })
		await vi.waitFor(() => expect(page.tab().classList.contains("hidden")).toBe(false), { timeout: 4000 })
		page.relaySends({ kind: "update", seq: 3, payload: { messages: [], order: [1], working: false, meta: meta("") } })
		await vi.waitFor(() => expect(page.tab().classList.contains("hidden")).toBe(true), { timeout: 4000 })
		expect(page.box().placeholder).toBe("Message this chat")
	})

	it("sends the suggestion once it is in the box and Enter is pressed", async () => {
		const page = openSuggestionPage("yes, write the plan")
		await vi.waitFor(() => expect(page.tab().classList.contains("hidden")).toBe(false), { timeout: 4000 })
		page.tab().click()
		page.press({ key: "Enter" })
		await vi.waitFor(() => expect(page.posted).toEqual(["yes, write the plan"]))
	})
})

describe("relay chat page — About", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		document.body.innerHTML = ""
	})

	afterEach(() => {
		displaySource = "sent"
		sentAt = ""
	})

	it("About says when Cline Cubed last updated the chat display code, in this device's time zone", async () => {
		const sent = Date.UTC(2026, 10, 29, 22, 44)
		sentAt = String(sent)
		openPage(100)
		await vi.waitFor(() => expect(document.getElementById("ring-text")?.textContent).toBe("10%"), { timeout: 4000 })
		document.getElementById("menu-button")?.click()
		document.getElementById("about-button")?.click()
		const about = document.getElementById("sheet")?.querySelector(".about") as HTMLElement
		const lines = Array.from(about.querySelectorAll("div")).map((line) => line.textContent)
		expect(lines.at(-1)).toBe(
			`Last updated: ${new Date(sent).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`,
		)
		expect(lines).toHaveLength(5)
	})

	it("About shows no update time for code that was never sent", async () => {
		openPage(100)
		await vi.waitFor(() => expect(document.getElementById("ring-text")?.textContent).toBe("10%"), { timeout: 4000 })
		document.getElementById("menu-button")?.click()
		document.getElementById("about-button")?.click()
		const about = document.getElementById("sheet")?.querySelector(".about") as HTMLElement
		const lines = Array.from(about.querySelectorAll("div")).map((line) => line.textContent ?? "")
		expect(lines.some((line) => line.startsWith("Last updated"))).toBe(false)
	})

	it("About in the menu opens a sheet with the logo, the installed base's version, and the chat display code's", async () => {
		openPage(100)
		await vi.waitFor(() => expect(document.getElementById("ring-text")?.textContent).toBe("10%"), { timeout: 4000 })
		document.getElementById("menu-button")?.click()
		document.getElementById("about-button")?.click()
		const sheet = document.getElementById("sheet") as HTMLElement
		expect(sheet.classList.contains("hidden")).toBe(false)
		expect(document.getElementById("menu")?.classList.contains("hidden")).toBe(true)
		const about = sheet.querySelector(".about") as HTMLElement
		expect(about.querySelector("img")?.getAttribute("src")).toBe("https://example.test/icon.png")
		expect(Array.from(about.querySelectorAll("div")).map((line) => line.textContent)).toEqual([
			"Cline Cubed",
			"Remote Control Relay",
			"Installed base (index.php): v4.1.31",
			"Chat display code: v4.1.32 (auto-updated by Cline Cubed)",
		])
	})

	it("About says the chat display code came from the installed base when none was sent", async () => {
		displaySource = "built-in"
		openPage(100)
		await vi.waitFor(() => expect(document.getElementById("ring-text")?.textContent).toBe("10%"), { timeout: 4000 })
		document.getElementById("menu-button")?.click()
		document.getElementById("about-button")?.click()
		const about = document.getElementById("sheet")?.querySelector(".about") as HTMLElement
		expect(
			Array.from(about.querySelectorAll("div"))
				.map((line) => line.textContent)
				.slice(2),
		).toEqual(["Installed base (index.php): v4.1.32", "Chat display code: v4.1.32 (from the installed base)"])
	})
})

describe("relay chat page — the composer's buttons, images, and talk to text", () => {
	// As in the suggested-reply tests: each page gets its own fetch, which goes quiet when its test ends.
	const ended: Array<() => void> = []
	const originalCreate = URL.createObjectURL
	const originalRevoke = URL.revokeObjectURL
	const originalGetContext = HTMLCanvasElement.prototype.getContext
	const originalToBlob = HTMLCanvasElement.prototype.toBlob
	beforeEach(() => {
		vi.stubGlobal("fetch", () => new Promise(() => {}))
		URL.createObjectURL = () => "blob:stand-in"
		URL.revokeObjectURL = () => {}
		// A stand-in canvas: its JPEG grows with its pixels and its quality, so shrinking has something to work on.
		HTMLCanvasElement.prototype.getContext = (() => ({
			fillStyle: "",
			fillRect: () => {},
			drawImage: () => {},
		})) as unknown as typeof HTMLCanvasElement.prototype.getContext
		HTMLCanvasElement.prototype.toBlob = function (callback: BlobCallback, type?: string, quality?: number) {
			const bytes = Math.round((this.width * this.height * (quality ?? 0.92)) / 4)
			callback(new Blob([new Uint8Array(bytes)], { type }))
		}
		// A stand-in photo, 2000 by 1500, that loads as soon as it is given a source.
		vi.stubGlobal(
			"Image",
			class {
				naturalWidth = 2000
				naturalHeight = 1500
				onload: (() => void) | null = null
				onerror: (() => void) | null = null
				set src(_value: string) {
					setTimeout(() => this.onload?.(), 0)
				}
			},
		)
	})
	afterEach(async () => {
		for (const end of ended.splice(0)) {
			end()
		}
		await new Promise((resolve) => setTimeout(resolve, 100))
		vi.useRealTimers()
		vi.unstubAllGlobals()
		vi.stubGlobal("fetch", () => new Promise(() => {}))
		URL.createObjectURL = originalCreate
		URL.revokeObjectURL = originalRevoke
		HTMLCanvasElement.prototype.getContext = originalGetContext
		HTMLCanvasElement.prototype.toBlob = originalToBlob
		document.body.innerHTML = ""
	})
	let chatNumber = 0

	type Options = {
		/** The chat's per-image limit from Settings, in bytes. */
		chatImageLimit?: number
		/** The most the relay's server takes in one request, as the extension read it from the relay. */
		relayRequestBytes?: number
		/**
		 * How the relay answers each image post in turn: "413" from a server in front of it, "accepted 0"
		 * for a body the server emptied before the relay read it. Past the list, each is taken.
		 */
		imageAnswers?: Array<"413" | "accepted 0">
	}

	/** Opens the page on one chat, recording each message posted and each image sent. */
	function openComposerPage(options: Options = {}) {
		chatNumber++
		const chatId = `chat-composer-${chatNumber}`
		const posted: Array<{ text?: string; imageIds?: string[] }> = []
		const uploads: Array<{ answer: string; bytes: number; imageId: string; mime: string }> = []
		const answers = [...(options.imageAnswers ?? [])]
		const queue: unknown[] = []
		let live = true
		ended.push(() => {
			live = false
		})
		const snapshot = {
			kind: "snapshot",
			seq: 1,
			payload: {
				messages: [],
				working: false,
				title: "A chat",
				workspace: "project",
				meta: {
					context: { used: 0, window: 1200, compactAt: 1000 },
					usage: {},
					allChatsCost: 0,
					suggestion: "",
					images: {
						maxTotalBytes: 8_000_000,
						maxImageEncodedBytes: 5_000_000,
						maxImageDecodedBytes: options.chatImageLimit ?? 6_000_000,
						maxPerMessage: 20,
						...(options.relayRequestBytes ? { relayRequestBytes: options.relayRequestBytes } : {}),
					},
				},
			},
		}
		const pageFetch = vi.fn(async (url: string, init?: { body?: unknown }) => {
			if (!live) {
				return new Promise(() => {})
			}
			const route = new URL(url, "http://localhost").searchParams.get("route")
			if (route === "pairing") {
				return jsonResponse({ paired: true })
			}
			if (url.includes("cursor=latest")) {
				return jsonResponse({ events: [], cursor: 0 })
			}
			if (route === `session/${chatId}/inbound`) {
				const body = JSON.parse(String(init?.body ?? "{}")) as {
					events: Array<{
						kind: string
						payload: { text?: string; imageIds?: string[]; imageId?: string; mime?: string; data?: string }
					}>
				}
				const image = body.events.find((event) => event.kind === "image")
				if (image) {
					const answer = answers.shift() ?? "taken"
					uploads.push({
						answer,
						bytes: Buffer.from(image.payload.data ?? "", "base64").length,
						imageId: image.payload.imageId ?? "",
						mime: image.payload.mime ?? "",
					})
					if (answer === "413") {
						return { ok: false, status: 413, headers: { get: () => "text/html" }, json: async () => ({}) }
					}
					return jsonResponse({ accepted: answer === "accepted 0" ? 0 : 1, dropped: 0 })
				}
				for (const event of body.events) {
					if (event.kind === "message") {
						posted.push(event.payload)
					}
					if (event.kind === "sync") {
						queue.push(snapshot)
					}
				}
				return jsonResponse({ accepted: 1 })
			}
			if (route !== `session/${chatId}/outbound`) {
				return jsonResponse({ events: [], cursor: 99, dropped: 0 })
			}
			return jsonResponse({ events: queue.splice(0), cursor: 99, dropped: 0 })
		})
		vi.stubGlobal("scrollTo", vi.fn())
		const { markup, script } = pageSource()
		document.body.innerHTML = markup
		window.location.hash = `#session_${chatId}`
		new Function("fetch", script)(pageFetch)
		const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
		const box = () => byId<HTMLTextAreaElement>("message-input")
		const note = () => byId<HTMLElement>("composer-note")
		const attach = (count: number) => {
			const input = byId<HTMLInputElement>("attach-input")
			const files = Array.from(
				{ length: count },
				(_, i) => new File([new Uint8Array(10)], `photo-${i}.jpg`, { type: "image/jpeg" }),
			)
			Object.defineProperty(input, "files", { value: files, configurable: true })
			input.dispatchEvent(new Event("change"))
		}
		const submit = () => byId<HTMLFormElement>("composer").dispatchEvent(new Event("submit", { cancelable: true }))
		// The page shows the chat once the snapshot lands; its meta then carries the chat's image limits.
		const ready = () => vi.waitFor(() => expect(byId("chat-title").textContent).toBe("A chat"), { timeout: 4000 })
		return { posted, uploads, byId, box, note, attach, submit, ready }
	}

	it("puts +, Tab, the microphone and Send in one round button style, + shown on every relay", () => {
		const page = openComposerPage()
		const buttons = ["attach", "suggestion-tab", "mic"].map((id) => page.byId(id).className)
		const send = page.byId("composer").querySelector("button[type=submit]") as HTMLElement
		expect({ buttons, send: send.className }).toEqual({
			buttons: ["icon-button quiet", "icon-button quiet suggestion-tab hidden", "icon-button quiet mic hidden"],
			send: "icon-button",
		})
	})

	it("shows each chosen image as a thumbnail with an ×, which removes it", async () => {
		const page = openComposerPage()
		await page.ready()
		page.attach(2)
		const thumbs = () => page.byId("attachments").querySelectorAll(".thumb")
		expect(thumbs().length).toBe(2)
		;(thumbs()[0].querySelector("button") as HTMLButtonElement).click()
		expect({ left: thumbs().length, alt: (thumbs()[0].querySelector("img") as HTMLImageElement).alt }).toEqual({
			left: 1,
			alt: "photo-1.jpg",
		})
	})

	it("shrinks an image under the chat's limit, sends it as its own event, then the message naming it", async () => {
		const page = openComposerPage({ chatImageLimit: 100_000 })
		await page.ready()
		page.attach(1)
		page.box().value = "look at this"
		page.submit()
		await vi.waitFor(() => expect(page.posted.length).toBe(1), { timeout: 4000 })
		expect({
			answers: page.uploads.map((upload) => upload.answer),
			underLimit: page.uploads[0].bytes <= 100_000,
			mime: page.uploads[0].mime,
			posted: page.posted,
			thumbnails: page.byId("attachments").querySelectorAll(".thumb").length,
		}).toEqual({
			answers: ["taken"],
			underLimit: true,
			mime: "image/jpeg",
			posted: [{ text: "look at this", imageIds: [page.uploads[0].imageId] }],
			thumbnails: 0,
		})
		expect(page.uploads[0].imageId).toMatch(/^[a-f0-9]{32}$/)
	})

	it("shrinks an image so its request fits what the relay's server takes, before sending it", async () => {
		// The chat would take 6 MB; the server takes 120,000 bytes in one request.
		const page = openComposerPage({ relayRequestBytes: 120_000 })
		await page.ready()
		page.attach(1)
		page.submit()
		await vi.waitFor(() => expect(page.posted.length).toBe(1), { timeout: 4000 })
		expect({
			answers: page.uploads.map((upload) => upload.answer),
			// Sent once, its base64 within the server's limit.
			fits: Math.ceil(page.uploads[0].bytes / 3) * 4 <= 120_000,
		}).toEqual({ answers: ["taken"], fits: true })
	})

	it("on a 413, sends the image again at half the size, once", async () => {
		const page = openComposerPage({ imageAnswers: ["413"] })
		await page.ready()
		page.attach(1)
		page.submit()
		await vi.waitFor(() => expect(page.posted.length).toBe(1), { timeout: 4000 })
		expect({
			answers: page.uploads.map((upload) => upload.answer),
			retryUnderHalf: page.uploads[1].bytes <= page.uploads[0].bytes / 2,
			posted: page.posted,
		}).toEqual({
			answers: ["413", "taken"],
			retryUnderHalf: true,
			posted: [{ text: "", imageIds: [page.uploads[1].imageId] }],
		})
	})

	it("when the relay takes nothing, as when a server emptied the request, sends the image again at half the size", async () => {
		const page = openComposerPage({ imageAnswers: ["accepted 0"] })
		await page.ready()
		page.attach(1)
		page.submit()
		await vi.waitFor(() => expect(page.posted.length).toBe(1), { timeout: 4000 })
		expect({
			answers: page.uploads.map((upload) => upload.answer),
			retryUnderHalf: page.uploads[1].bytes <= page.uploads[0].bytes / 2,
		}).toEqual({ answers: ["accepted 0", "taken"], retryUnderHalf: true })
	})

	it("after a second refusal, sends nothing, says so, and puts the text and image back", async () => {
		const page = openComposerPage({ imageAnswers: ["413", "accepted 0"] })
		await page.ready()
		page.attach(1)
		page.box().value = "with a photo"
		page.submit()
		await vi.waitFor(() => expect(page.note().classList.contains("hidden")).toBe(false), { timeout: 4000 })
		await vi.waitFor(() => expect(page.note().textContent).toContain("Not sent"), { timeout: 4000 })
		expect({
			uploads: page.uploads.length,
			posted: page.posted,
			note: page.note().textContent,
			box: page.box().value,
			thumbnails: page.byId("attachments").querySelectorAll(".thumb").length,
		}).toEqual({
			uploads: 2,
			posted: [],
			note: "Not sent: The image is larger than the relay's server accepts.",
			box: "with a photo",
			thumbnails: 1,
		})
	})

	/** A stand-in for the browser's speech recognition; the test speaks through it. */
	function standInRecognition() {
		const recognizers: Array<{
			started: boolean
			stopped: boolean
			onresult: ((event: unknown) => void) | null
			onerror: ((event: unknown) => void) | null
			onend: (() => void) | null
		}> = []
		class Recognizer {
			started = false
			stopped = false
			continuous = false
			interimResults = false
			lang = ""
			onresult: ((event: unknown) => void) | null = null
			onerror: ((event: unknown) => void) | null = null
			onend: (() => void) | null = null
			start() {
				this.started = true
				recognizers.push(this)
			}
			stop() {
				this.stopped = true
				this.onend?.()
			}
		}
		vi.stubGlobal("webkitSpeechRecognition", Recognizer)
		const speak = (words: string, isFinal: boolean) =>
			recognizers.at(-1)?.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: words }], { isFinal })] })
		return { recognizers, speak }
	}

	it("hides the microphone where the browser has no speech recognition", () => {
		const page = openComposerPage()
		expect(page.byId("mic").classList.contains("hidden")).toBe(true)
	})

	it("puts the words in the box after what was typed, as they are spoken, until tapped again", async () => {
		const speech = standInRecognition()
		const page = openComposerPage()
		await page.ready()
		const mic = page.byId("mic")
		page.box().value = "Typed first"
		mic.click()
		const listening = mic.classList.contains("listening")
		speech.speak("and then", false)
		const whileSpeaking = page.box().value
		speech.speak("and then spoken", true)
		const afterFinal = page.box().value
		mic.click()
		expect({
			shown: !mic.classList.contains("hidden"),
			listening,
			whileSpeaking,
			afterFinal,
			stopped: speech.recognizers[0].stopped,
			listeningAfter: mic.classList.contains("listening"),
			posted: page.posted,
		}).toEqual({
			shown: true,
			listening: true,
			whileSpeaking: "Typed first and then",
			afterFinal: "Typed first and then spoken",
			stopped: true,
			listeningAfter: false,
			posted: [],
		})
	})

	it("stops listening when Send is pressed", async () => {
		const speech = standInRecognition()
		const page = openComposerPage()
		await page.ready()
		page.byId("mic").click()
		speech.speak("send this", true)
		page.submit()
		await vi.waitFor(() => expect(page.posted).toEqual([{ text: "send this" }]), { timeout: 4000 })
		expect({ stopped: speech.recognizers[0].stopped, listening: page.byId("mic").classList.contains("listening") }).toEqual({
			stopped: true,
			listening: false,
		})
	})

	it("says so when the microphone is not allowed", async () => {
		const speech = standInRecognition()
		const page = openComposerPage()
		await page.ready()
		page.byId("mic").click()
		speech.recognizers[0].onerror?.({ error: "not-allowed" })
		expect({ note: page.note().textContent, listening: page.byId("mic").classList.contains("listening") }).toEqual({
			note: "The microphone is not allowed for this page. Allow it in your browser's settings for this site.",
			listening: false,
		})
	})

	it("stops after ten seconds with no words, naming the microphone to check", async () => {
		const speech = standInRecognition()
		const page = openComposerPage()
		await page.ready()
		vi.useFakeTimers({ shouldAdvanceTime: true })
		page.byId("mic").click()
		await vi.advanceTimersByTimeAsync(10_000)
		expect({
			note: page.note().textContent,
			stopped: speech.recognizers[0].stopped,
			listening: page.byId("mic").classList.contains("listening"),
		}).toEqual({ note: "No speech heard. Check which microphone your browser is using.", stopped: true, listening: false })
	})
})

describe("relay chat page — a chat whose record starts over", () => {
	/**
	 * A stand-in relay for one chat. The test sets what its queue holds and its current position, can
	 * make every read fail as a relay with no such chat does, and sets the stamp and name Cline Cubed
	 * would send; it answers a page's sync as Cline Cubed does, with the chat whole as the next event.
	 */
	async function standInRelay(start: { cursor: number }) {
		// Pages from earlier tests stay attached and open whatever chat the address names. Each address
		// change is made while the relay never answers, so they wait on it for good and send nothing here,
		// and with this page's elements in place, so they find what they reach for.
		const { markup, script } = pageSource()
		document.body.innerHTML = markup
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		window.location.hash = "#quiet"
		await new Promise((resolve) => setTimeout(resolve, 30))
		window.location.hash = "#session_chat-0001"
		await new Promise((resolve) => setTimeout(resolve, 30))
		const relay = {
			cursor: start.cursor,
			/** The chat's stamp and name, as Cline Cubed sends them when a page asks for the chat whole. */
			stamp: "stamp-first-1",
			title: "Before",
			events: [] as Array<{ kind: string; seq: number; payload: Record<string, unknown> }>,
			gone: false,
			syncs: 0,
		}
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: { body?: string }) => {
				const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
				if (route === "pairing") {
					return jsonResponse({ paired: true })
				}
				// The list of shared chats, as Cline Cubed keeps it in the relay's chats store.
				if (route === "store/chats") {
					return jsonResponse({ records: relay.gone ? {} : { "chat-0001": { value: { name: relay.title } } } })
				}
				if (relay.gone && route.startsWith("session/")) {
					return {
						ok: false,
						status: 404,
						headers: { get: () => "application/json" },
						json: async () => ({ error: "session_not_found" }),
					}
				}
				if (route.endsWith("/inbound")) {
					const events = JSON.parse(init?.body ?? "{}").events as Array<{ kind: string }>
					if (events.some((event) => event.kind === "sync")) {
						relay.syncs += 1
						relay.cursor += 1
						relay.events.push(whole(relay.cursor, relay.title, relay.stamp))
					}
					return jsonResponse({ accepted: 1 })
				}
				if (url.includes("cursor=latest")) {
					return jsonResponse({ events: [], cursor: relay.cursor, dropped: 0 })
				}
				const after = Number(new URL(url, "http://localhost").searchParams.get("cursor") ?? 0)
				const events = relay.events.filter((event) => event.seq > after)
				return jsonResponse({ events, cursor: Math.max(after, ...events.map((event) => event.seq)), dropped: 0 })
			}),
		)
		vi.stubGlobal("scrollTo", vi.fn())
		// A fresh copy of the elements for this page; the address already names the chat, so only this
		// page opens it.
		document.body.innerHTML = markup
		new Function(script)()
		return relay
	}

	const whole = (seq: number, title: string, stamp: string) => ({
		kind: "snapshot",
		seq,
		payload: {
			messages: [],
			working: false,
			title,
			workspace: "project",
			stamp,
			meta: { context: { used: 0, window: 1000, compactAt: 900 } },
		},
	})
	const title = () => document.getElementById("chat-title")?.textContent
	const status = () => document.getElementById("status-line")?.textContent ?? ""

	afterEach(async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		window.location.hash = "#session_chat-0001"
		await new Promise((resolve) => setTimeout(resolve, 30))
		document.body.innerHTML = ""
	})

	it("asks for the chat whole again when Cline Cubed tells the chat's queue a new stamp", async () => {
		const relay = await standInRelay({ cursor: 40 })
		await vi.waitFor(() => expect(title()).toBe("Before"), { timeout: 4000 })
		expect(relay.syncs).toBe(1)

		// Cline Cubed started again: the chat's record is as it was, and its queue is told a new stamp.
		relay.title = "After starting again"
		relay.stamp = "stamp-second-2"
		relay.cursor += 1
		relay.events.push({ kind: "stamp", seq: relay.cursor, payload: { stamp: "stamp-second-2" } })
		await vi.waitFor(() => expect(title()).toBe("After starting again"), { timeout: 8000 })
		expect(relay.syncs).toBe(2)
	}, 20_000)

	it("asks once, not again, for a stamp it already holds", async () => {
		const relay = await standInRelay({ cursor: 40 })
		await vi.waitFor(() => expect(title()).toBe("Before"), { timeout: 4000 })
		relay.cursor += 1
		relay.events.push({
			kind: "title",
			seq: relay.cursor,
			payload: { title: "Renamed", workspace: "project", stamp: "stamp-first-1" },
		})
		await vi.waitFor(() => expect(title()).toBe("Renamed"), { timeout: 4000 })
		expect(relay.syncs).toBe(1)
	}, 15_000)

	it("leaves a chat that is unshared, clears it from the page, and lists it again once it is shared again", async () => {
		const relay = await standInRelay({ cursor: 10 })
		await vi.waitFor(() => expect(title()).toBe("Before"), { timeout: 4000 })
		relay.cursor += 1
		const withMessage = whole(relay.cursor, "Before", "stamp-first-1")
		withMessage.payload.messages = [{ ts: 1, type: "say", say: "text", text: "something private", partial: false }]
		relay.events.push(withMessage)
		await vi.waitFor(() => expect(document.getElementById("messages")?.textContent).toContain("something private"), {
			timeout: 4000,
		})
		relay.gone = true
		const listView = () => document.getElementById("list-view") as HTMLElement
		const chatView = () => document.getElementById("chat-view") as HTMLElement
		const note = () => document.getElementById("list-note") as HTMLElement
		await vi.waitFor(() => expect(listView().classList.contains("hidden")).toBe(false), { timeout: 6000 })
		expect(chatView().classList.contains("hidden")).toBe(true)
		expect(note().textContent).toBe("That chat is no longer shared.")
		expect(note().classList.contains("hidden")).toBe(false)
		expect(document.getElementById("messages")?.textContent).toBe("")
		expect(title()).toBe("")
		expect(document.getElementById("chat-list")?.textContent).toBe("")
		expect(window.location.hash).toBe("")

		// Shared again: the chat is in the list, and opening it shows it, with the note gone.
		relay.gone = false
		relay.cursor = 0
		relay.events = []
		relay.stamp = "stamp-second-2"
		relay.title = "Shared again"
		await vi.waitFor(() => expect(document.getElementById("chat-list")?.textContent).toContain("Shared again"), {
			timeout: 8000,
		})
		window.location.hash = "#session_chat-0001"
		await vi.waitFor(() => expect(title()).toBe("Shared again"), { timeout: 8000 })
		expect(note().classList.contains("hidden")).toBe(true)
		expect(status()).toBe("")
	}, 30_000)

	it("finds a chat whose numbering started over below its cursor, and asks for it whole again", async () => {
		const relay = await standInRelay({ cursor: 30 })
		await vi.waitFor(() => expect(title()).toBe("Before"), { timeout: 4000 })
		// The chat was unshared and shared again between two of the page's polls.
		relay.cursor = 0
		relay.events = []
		relay.stamp = "stamp-second-2"
		relay.title = "Started over"
		await vi.waitFor(() => expect(title()).toBe("Started over"), { timeout: 15000 })
	}, 30_000)

	it("asks for the chat whole when a recreated chat's numbering has already passed where the page was", async () => {
		const relay = await standInRelay({ cursor: 2 })
		await vi.waitFor(() => expect(title()).toBe("Before"), { timeout: 4000 })
		// Recreated and already at 10: the page, at 3, is handed changes it has no base for. They carry
		// the new stamp, which is how it knows.
		relay.stamp = "stamp-second-2"
		relay.title = "Past the page"
		relay.cursor = 10
		relay.events = [
			{ kind: "update", seq: 9, payload: { messages: [], order: [], working: false, stamp: "stamp-second-2" } },
			{ kind: "update", seq: 10, payload: { messages: [], order: [], working: true, stamp: "stamp-second-2" } },
		]
		await vi.waitFor(() => expect(title()).toBe("Past the page"), { timeout: 8000 })
		expect(relay.syncs).toBe(2)
	}, 20_000)
})

describe("relay chat page — the list of chats and the device's presence", () => {
	/**
	 * Opens the page on its list, against a relay the test describes: what its chats store holds
	 * (undefined for a relay without stores), and what its 4.1.32 list holds. Records every post the
	 * page makes to the presence store.
	 */
	async function openOn(relay: {
		store?: Record<string, { name: string; working: boolean }>
		listed: Array<{ id: string; name: string; working?: boolean }>
	}) {
		const { markup, script } = pageSource()
		document.body.innerHTML = markup
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		window.location.hash = "#quiet-list"
		await new Promise((resolve) => setTimeout(resolve, 30))
		window.location.hash = ""
		await new Promise((resolve) => setTimeout(resolve, 30))
		const presence: string[] = []
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: { method?: string }) => {
				const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
				if (route === "pairing") {
					return jsonResponse({ paired: true })
				}
				if (route.startsWith("store/")) {
					if (relay.store === undefined) {
						return {
							ok: false,
							status: 404,
							headers: { get: () => "application/json" },
							json: async () => ({ error: "unknown_route" }),
						}
					}
					if (route.startsWith("store/presence")) {
						presence.push(`${init?.method ?? "GET"} ${route}`)
						return jsonResponse({ ok: true })
					}
					const records = Object.fromEntries(Object.entries(relay.store).map(([id, value]) => [id, { value, at: 1 }]))
					return jsonResponse({ records })
				}
				if (route === "chats") {
					return jsonResponse({ chats: relay.listed })
				}
				return jsonResponse({ events: [], cursor: 0, dropped: 0 })
			}),
		)
		vi.stubGlobal("scrollTo", vi.fn())
		document.body.innerHTML = markup
		new Function(script)()
		return { presence }
	}

	const shown = () =>
		Array.from(document.querySelectorAll(".chat-link")).map((link) => [
			link.querySelector(".chat-name")?.textContent,
			link.querySelector(".pill")?.textContent,
			link.getAttribute("href"),
		])

	afterEach(async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		)
		window.location.hash = "#session_chat-0001"
		await new Promise((resolve) => setTimeout(resolve, 30))
		document.body.innerHTML = ""
	})

	it("lists the chats from the relay's chats store, with whether each is working", async () => {
		await openOn({
			store: { "chat-0001": { name: "From the store", working: true }, "chat-0002": { name: "Idle", working: false } },
			listed: [{ id: "chat-0001", name: "From the 4.1.32 list" }],
		})
		await vi.waitFor(() => expect(shown().length).toBe(2), { timeout: 4000 })
		expect(shown()).toEqual([
			["From the store", "Working", "#session_chat-0001"],
			["Idle", "", "#session_chat-0002"],
		])
	})

	it("lists the chats from the relay's own list where the relay has no stores", async () => {
		await openOn({ listed: [{ id: "chat-0009", name: "From the 4.1.32 list", working: true }] })
		await vi.waitFor(() => expect(shown().length).toBe(1), { timeout: 4000 })
		expect(shown()).toEqual([["From the 4.1.32 list", "Working", "#session_chat-0009"]])
	})

	it("writes its own presence to the relay as soon as it opens, and nothing where the relay has no stores", async () => {
		const withStores = await openOn({ store: {}, listed: [] })
		await vi.waitFor(() => expect(withStores.presence.length).toBeGreaterThan(0), { timeout: 4000 })
		expect(withStores.presence[0]).toBe("POST store/presence/me")

		const without = await openOn({ listed: [] })
		await new Promise((resolve) => setTimeout(resolve, 600))
		expect(without.presence).toEqual([])
	})
})

describe("relay chat page — the mic while it listens", () => {
	it("fills the listening mic with the page's blue, never the error red", () => {
		const { markup } = pageSource()
		const rule = markup.match(/\.composer \.mic\.listening\{[^}]*\}/)?.[0] ?? ""
		expect(rule).not.toBe("")
		expect(rule).toContain("background:var(--accent)")
		expect(rule).toContain("border-color:var(--accent)")
		expect(rule).toContain("color:var(--accent-fg)")
		expect(rule).not.toContain("--fail")
	})
})
