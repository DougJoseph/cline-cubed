import { webcrypto } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The relay's chat page deciding whether this device is paired. The relay answers "not paired"
 * whenever no credential in a request matched a record, which includes a request the browser sent
 * without the device's cookie. A page that was recognized before holds a key pair of its own, whose
 * private half its script cannot copy; Cline Cubed keeps a pairing code encrypted to that key in a file
 * on the relay. Told "not paired", the page decrypts its code and pairs itself, and shows the pair
 * screen only when that fails. It never reloads itself over the answer. What happened is kept in the
 * page's own log, shown on the pair screen, and written to the relay once the device is recognized.
 *
 * Each test opens one page against a stand-in relay, with a stand-in location that counts reloads, a
 * stand-in for the browser's database, and clears the page's timers afterwards.
 */

const realSetTimeout = globalThis.setTimeout
const subtle = webcrypto.subtle
const LOG_KEY = "cline-cubed-relay-log:/cline-cubed/"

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

function jsonResponse(body: unknown, status = 200) {
	return { ok: status < 400, status, headers: { get: () => "application/json" }, json: async () => body }
}

/** The least of the browser's database the page uses: one object store, get and put by key. */
function standInDatabase() {
	const kept = new Map<string, unknown>()
	const request = (result: unknown) => {
		const made: { result: unknown; onsuccess?: () => void; onerror?: () => void } = { result }
		realSetTimeout(() => made.onsuccess?.(), 0)
		return made
	}
	const database = {
		createObjectStore: () => ({}),
		transaction: () => ({
			objectStore: () => ({
				get: (key: string) => request(kept.get(key)),
				put: (value: unknown, key: string) => {
					kept.set(key, value)
					return request(key)
				},
			}),
		}),
	}
	return {
		kept,
		indexedDB: {
			open: () => {
				const made: { result: unknown; onsuccess?: () => void; onupgradeneeded?: () => void; onerror?: () => void } = {
					result: database,
				}
				realSetTimeout(() => made.onsuccess?.(), 0)
				return made
			},
		},
	}
}

const base64 = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("base64")

/** A key pair as the page makes one, with the record the page keeps for it. */
async function makeKey() {
	const pair = await subtle.generateKey(
		{ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
		false,
		["encrypt", "decrypt"],
	)
	const spki = await subtle.exportKey("spki", pair.publicKey)
	const id = Buffer.from(await subtle.digest("SHA-256", spki))
		.toString("hex")
		.slice(0, 32)
	const seal = async (text: string) => base64(await subtle.encrypt({ name: "RSA-OAEP" }, pair.publicKey, Buffer.from(text)))
	return { record: { privateKey: pair.privateKey, spki: base64(spki), id }, id, seal }
}

const original = Object.getOwnPropertyDescriptor(window, "location")!
let reloads = vi.fn()
let requests: string[] = []
let bodies: { route: string; body: any }[] = []
let database = standInDatabase()

interface Relay {
	paired: boolean
	/** Routes answered before the usual ones; undefined falls through. */
	answer?: (route: string, method: string, body: any) => unknown
}

function standInRelay(relay: Relay) {
	return vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
		const route = new URL(url, "http://localhost").searchParams.get("route") ?? ""
		const method = init?.method ?? "GET"
		const body = init?.body ? JSON.parse(init.body) : undefined
		requests.push(`${method} ${route}`)
		bodies.push({ route, body })
		const special = relay.answer?.(route, method, body)
		if (special !== undefined) {
			return special
		}
		if (route === "pairing") {
			return jsonResponse({ paired: relay.paired })
		}
		if (route === "pair") {
			relay.paired = true
			return jsonResponse({ ok: true })
		}
		if (route.startsWith("asset/")) {
			return jsonResponse({ error: "unknown_asset" }, 404)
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
	})
}

/** Opens the page at `hash` against `relay`. */
async function openPage(hash: string, relay: Relay) {
	requests = []
	bodies = []
	vi.stubGlobal("fetch", standInRelay(relay))
	vi.stubGlobal("scrollTo", vi.fn())
	vi.stubGlobal("indexedDB", database.indexedDB)
	Object.defineProperty(window, "crypto", { configurable: true, value: webcrypto })
	Object.defineProperty(window, "location", {
		configurable: true,
		value: { hash, pathname: "/cline-cubed/", search: "", reload: reloads },
	})
	const { markup, script } = pageSource()
	document.body.innerHTML = markup
	new Function(script)()
	await vi.advanceTimersByTimeAsync(50)
}

/** Lets the page's timers and its cryptography run until `done` holds, or two seconds pass. */
async function until(done: () => boolean) {
	for (let i = 0; i < 200 && !done(); i++) {
		await vi.advanceTimersByTimeAsync(20)
		await new Promise((resolve) => realSetTimeout(resolve, 10))
	}
}

const pairScreenShown = () => !document.getElementById("pair-view")?.classList.contains("hidden")
const chatShown = () => !document.getElementById("chat-view")?.classList.contains("hidden")
const pageLog = (): { kind: string; text: string }[] => JSON.parse(window.localStorage.getItem(LOG_KEY) ?? "[]")
const sent = (route: string) => bodies.filter((entry) => entry.route === route && entry.body !== undefined)

describe("relay chat page — whether this device is paired", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		reloads = vi.fn()
		database = standInDatabase()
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

	it("an answer of paired opens the chat", async () => {
		await openPage("#session_chat-0001", { paired: true })
		expect(chatShown()).toBe(true)
		expect(reloads).not.toHaveBeenCalled()
	})

	it("a page holding a key, told 'not paired' with its file there, pairs itself and opens the chat", async () => {
		const key = await makeKey()
		database.kept.set("/cline-cubed/", key.record)
		const code = await key.seal("ABCD-EFGH")
		await openPage("#session_chat-0001", {
			paired: false,
			answer: (route) =>
				route === `asset/pair-${key.id}.json` ? jsonResponse({ code, until: Date.now() + 600000 }) : undefined,
		})
		await until(chatShown)
		expect(sent("pair")[0]?.body.code).toBe("ABCD-EFGH")
		expect(chatShown()).toBe(true)
		expect(pairScreenShown()).toBe(false)
		expect(reloads).not.toHaveBeenCalled()
	})

	it("a page with no key, told 'not paired', shows the pair screen without reloading, and says what happened", async () => {
		await openPage("#session_chat-0001", { paired: false })
		await until(pairScreenShown)
		expect(pairScreenShown()).toBe(true)
		expect(reloads).not.toHaveBeenCalled()
		expect(requests).not.toContain("POST pair")
		expect(document.getElementById("pair-facts")?.textContent).toContain("no key")
		expect(pageLog().some((entry) => entry.kind === "refusal")).toBe(true)
	})

	it("a code whose time has passed is not sent", async () => {
		const key = await makeKey()
		database.kept.set("/cline-cubed/", key.record)
		const code = await key.seal("ABCD-EFGH")
		await openPage("#session_chat-0001", {
			paired: false,
			answer: (route) =>
				route === `asset/pair-${key.id}.json` ? jsonResponse({ code, until: Date.now() - 1000 }) : undefined,
		})
		await until(pairScreenShown)
		expect(pairScreenShown()).toBe(true)
		expect(requests).not.toContain("POST pair")
	})

	it("a code the relay refused is not sent a second time", async () => {
		const key = await makeKey()
		database.kept.set("/cline-cubed/", key.record)
		const code = await key.seal("ABCD-EFGH")
		const relay: Relay = {
			paired: false,
			answer: (route) => {
				if (route === `asset/pair-${key.id}.json`) {
					return jsonResponse({ code, until: Date.now() + 600000 })
				}
				return route === "pair" ? jsonResponse({ error: "pair_code_invalid" }, 403) : undefined
			},
		}
		await openPage("#session_chat-0001", relay)
		await until(pairScreenShown)
		expect(sent("pair")).toHaveLength(1)
		await openPage("#session_chat-0001", relay)
		await until(pairScreenShown)
		expect(sent("pair")).toHaveLength(0)
	})

	it("a recognized page with no key makes one and gives the relay its public half", async () => {
		await openPage("", { paired: true })
		await until(() => sent("store/keys/me").length > 0)
		const value = sent("store/keys/me")[0]?.body.value
		// It was recognized by its cookie, so it does not say it paired itself.
		expect(value.how).toBeUndefined()
		expect(value.id).toMatch(/^[a-f0-9]{32}$/)
		const kept = database.kept.get("/cline-cubed/") as { spki: string; id: string; privateKey: CryptoKey }
		expect(value).toEqual({ key: kept.spki, id: kept.id })
		expect(kept.privateKey.extractable).toBe(false)
	})

	it("a page that paired itself returns the value Cline Cubed sealed to its key", async () => {
		const key = await makeKey()
		database.kept.set("/cline-cubed/", key.record)
		const code = await key.seal("ABCD-EFGH")
		const challenge = await key.seal("proof-value-0123456789")
		await openPage("", {
			paired: false,
			answer: (route, method) => {
				if (route === `asset/pair-${key.id}.json`) {
					return jsonResponse({ code, until: Date.now() + 600000 })
				}
				if (route === "store/proofs/me" && method === "GET") {
					return jsonResponse({ records: { device1: { value: { challenge }, at: 1, by: "key" } } })
				}
				return undefined
			},
		})
		await until(() => sent("store/keys/me").some((entry) => entry.body.value.proof))
		expect(sent("store/keys/me").some((entry) => entry.body.value.proof === "proof-value-0123456789")).toBe(true)
		// Every record it writes says it paired itself, so no code asked for by hand is spent on it.
		expect(sent("store/keys/me").every((entry) => entry.body.value.how === "self")).toBe(true)
	})

	it("a pairing link pairs without reloading", async () => {
		await openPage("#pair-ABCD-EFGH", { paired: false })
		expect(reloads).not.toHaveBeenCalled()
		expect(sent("pair")[0]?.body.code).toBe("ABCD-EFGH")
	})

	it("a 'not paired' answer while a chat is open pairs the page again instead of reloading", async () => {
		const key = await makeKey()
		database.kept.set("/cline-cubed/", key.record)
		const code = await key.seal("ABCD-EFGH")
		const relay: Relay = { paired: true }
		await openPage("#session_chat-0001", relay)
		expect(chatShown()).toBe(true)
		relay.paired = false
		relay.answer = (route) => {
			if (route === `asset/pair-${key.id}.json`) {
				return jsonResponse({ code, until: Date.now() + 600000 })
			}
			if (route === "pairing" || route === "pair" || relay.paired) {
				return undefined
			}
			return jsonResponse({ error: "not_paired" }, 401)
		}
		await vi.advanceTimersByTimeAsync(5000)
		await until(() => sent("pair").length > 0 && chatShown())
		expect(sent("pair")[0]?.body.code).toBe("ABCD-EFGH")
		expect(reloads).not.toHaveBeenCalled()
		expect(pairScreenShown()).toBe(false)
	})

	it("a script error and a failed request each reach the page's log", async () => {
		await openPage("", {
			paired: true,
			answer: (route) =>
				route === "store/chats" ? jsonResponse({ error: "relay_busy", hint: "The relay is busy." }, 503) : undefined,
		})
		window.dispatchEvent(new ErrorEvent("error", { message: "boom", filename: "page", lineno: 7 }))
		await until(() => pageLog().some((entry) => entry.kind === "request"))
		expect(pageLog().some((entry) => entry.kind === "error" && entry.text.includes("boom"))).toBe(true)
		expect(pageLog().some((entry) => entry.kind === "request" && entry.text.includes("store/chats"))).toBe(true)
	})

	it("a recognized page writes its log to the relay", async () => {
		window.localStorage.setItem(LOG_KEY, JSON.stringify([{ at: 5, kind: "refusal", text: "earlier", code: "x" }]))
		await openPage("", { paired: true })
		await until(() => sent("store/page-log/me").length > 0)
		expect(sent("store/page-log/me")[0]?.body.value.entries[0]).toMatchObject({ at: 5, kind: "refusal", text: "earlier" })
	})
})
