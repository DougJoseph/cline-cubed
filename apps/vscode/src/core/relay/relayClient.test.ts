import { createDecipheriv, createECDH, createHash, type ECDH, hkdfSync, randomBytes } from "node:crypto"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeVapidKeys } from "../notifications/webPush"
import { chatDisplayCodeFor, RELAY_PROTOCOL } from "./relayBundle"
import {
	CLOSED_PAGE_BASE_NOTICE,
	compareDisplayLabels,
	displayLabel,
	newerBaseNotice,
	phpSizeInBytes,
	RELAY_CANNOT_SAVE,
	type RelayEvent,
	RelayLink,
	type RelaySelfCheck,
	type RelayServerDetails,
	relayRequestLimit,
	selfCheckFinding,
	validateRelayUrl,
} from "./relayClient"

const VERSION = "4.1.28"
/** What a current installed base lists beyond the rest: the abilities notices to a closed page need. */
const CURRENT = ["asset-types-by-name", "labelled-headers"]
const KEY = "0".repeat(64)
// What a relay that can report its server answers on the `server` route.
const SERVER_DETAILS: RelayServerDetails = {
	phpVersion: "8.3.1",
	phpInterface: "litespeed",
	os: "Linux",
	webServer: "LiteSpeed",
	extensions: ["json", "gd"],
	settings: { post_max_size: "8M", upload_max_filesize: "2M", file_uploads: "1" },
	dataDirWritable: true,
	diskFreeBytes: 1_000_000_000,
	serverTime: 1_800_000_000,
}

describe("validateRelayUrl", () => {
	it("accepts an https relay", () => {
		const { url, error } = validateRelayUrl("https://example.com/relay")
		expect(error).toBe("")
		expect(url?.host).toBe("example.com")
	})

	it("accepts plain http only on loopback, which is where a relay is tested before install", () => {
		expect(validateRelayUrl("http://127.0.0.1:8787/relay").error).toBe("")
		expect(validateRelayUrl("http://localhost:8787/relay").error).toBe("")
	})

	it("refuses a plain http relay on any other host, because the key would cross the wire in the clear", () => {
		expect(validateRelayUrl("http://example.com/relay").error).toBe("relay_requires_https")
	})

	it("refuses a scheme that is not http at all", () => {
		expect(validateRelayUrl("ftp://example.com/relay").error).toBe("unsupported_protocol")
	})

	it("names a value that is not a URL rather than throwing", () => {
		expect(validateRelayUrl("not a url").error).toBe("not_a_url")
	})
})

/**
 * A stand-in for the generated PHP bundle, so the handshake, the per-chat queues and the retry rules
 * can be tested. Routes arrive as `index.php?route=…`, as the real relay receives them.
 */
const startStubRelay = (
	overrides: {
		version?: string
		failPoll?: boolean
		exposeData?: boolean
		protocol?: number
		displayVersion?: string
		/** What the relay says it can do; undefined for a relay that reports no abilities. */
		abilities?: string[]
		/** The `server` route answers 500. */
		failServer?: boolean
		/** How the second step of a key replacement goes: refused, or done with its answer lost. */
		confirm?: "fails" | "lost"
		/** What the relay's self-check (`check`) answers. */
		check?: RelaySelfCheck
		/** The `display` route answers 500, as a relay that cannot save does. */
		failDisplay?: boolean
		/** Reading the chats store answers 500. */
		failChatsRead?: boolean
		/** Adding to the notices list answers 500. */
		failNotices?: boolean
		/** The chat page the relay's address serves; none when undefined. */
		chatPage?: string
	} = {},
) => {
	// How many times the relay's self-check was asked for.
	const checkReads = { count: 0 }
	// How many times the server's details, and `health`, were asked for.
	const serverReads = { count: 0 }
	const healthReads = { count: 0 }
	// The response headers the relay keeps for its page, and every set of them it was sent.
	const pageHeaders: {
		stored: Record<string, string>
		sent: Array<Record<string, string>>
		labels: Array<string | undefined>
	} = {
		stored: {},
		sent: [],
		labels: [],
	}
	// The key in force on the relay, and a new one made but not yet confirmed.
	const keys = { current: KEY, next: "" }
	const devicesRemovedAll = { count: 0 }
	// The table the relay holds, every table it was sent, and the records in each store by id.
	const table: { held: { settings: Record<string, unknown>; stores: Record<string, unknown> }; sent: unknown[] } = {
		held: { settings: {}, stores: {} },
		sent: [],
	}
	const stores = new Map<string, Map<string, { value: unknown; at: number }>>()
	// The events added to each stream, by `store/stream`, in the order they arrived.
	const streams = new Map<string, unknown[]>()
	// The assets the relay keeps, by name: the type the URL named (or none) and the body as sent.
	const assets = new Map<string, { type: string; body: string }>()
	// Devices as the relay lists them.
	const devices: Array<{ id: string; name: string; createdAt: number; lastUsedAt: number }> = []
	// The chat display code the extension sent, as the relay keeps it.
	const displays: Array<{ version: string; html: string; whole?: boolean }> = []
	const chats = new Map<
		string,
		{
			name: string
			outbound: RelayEvent[]
			inbound: RelayEvent[]
			inboundCursor: number
			/** Every summary sent beside outbound events, in order; none is sent by this version. */
			summaries: Array<{ name?: string; working?: boolean }>
		}
	>()
	const paths: string[] = []
	// A chat whose save the relay cannot make: its poll entry hands out nothing and carries the error.
	const cannotSave = new Set<string>()
	// The chat ids named in each poll's cursors, in order.
	const polled: string[][] = []
	const readJson = async (request: AsyncIterable<unknown>) => {
		const chunks: Buffer[] = []
		for await (const chunk of request) {
			chunks.push(chunk as Buffer)
		}
		return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}
	}
	const json = (response: import("node:http").ServerResponse, status: number, body: unknown) => {
		response.writeHead(status, { "Content-Type": "application/json" })
		response.end(JSON.stringify(body))
	}
	const server: Server = createServer(async (request, response) => {
		const url = new URL(request.url ?? "/", "http://127.0.0.1")
		paths.push(url.pathname)
		const route = url.searchParams.get("route") ?? ""
		const presented = request.headers.authorization ?? ""
		const authorized = presented === `Bearer ${keys.current}`
		// The second step of a key replacement is made with the new key, before it is in force.
		if (request.method === "POST" && route === "key/confirm") {
			if (!keys.next || presented !== `Bearer ${keys.next}` || overrides.confirm === "fails") {
				json(response, overrides.confirm === "fails" ? 500 : 401, { error: "confirm_refused" })
				return
			}
			keys.current = keys.next
			keys.next = ""
			// "lost": the relay switches to the new key, but its answer never arrives.
			json(response, overrides.confirm === "lost" ? 500 : 200, { ok: true })
			return
		}

		if (url.pathname.endsWith("/data/config.json")) {
			if (overrides.exposeData) {
				json(response, 200, { version: VERSION })
				return
			}
			response.writeHead(403).end()
			return
		}
		if (route === "health") {
			healthReads.count += 1
			// With no protocol given, this is a relay from before protocol numbers, which reports none.
			const current = displays.at(-1)?.version ?? overrides.displayVersion
			json(response, 200, {
				ok: true,
				version: overrides.version ?? VERSION,
				installed: true,
				...(overrides.protocol !== undefined
					? { protocol: overrides.protocol, displayVersion: current ?? overrides.version ?? VERSION }
					: {}),
				...(overrides.abilities ? { abilities: overrides.abilities } : {}),
			})
			return
		}
		// The chat page, as a browser loads it, with no credential.
		if (request.method === "GET" && route === "" && overrides.chatPage !== undefined) {
			response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
			response.end(overrides.chatPage)
			return
		}
		if (!authorized) {
			json(response, 401, { error: "invalid_relay_key" })
			return
		}
		if (request.method === "GET" && route === "status") {
			json(response, 200, { version: VERSION, sessions: [], dataDir: "" })
			return
		}
		if (request.method === "POST" && route === "key/replace") {
			keys.next = "b".repeat(64)
			json(response, 200, { key: keys.next })
			return
		}
		if (route === "table") {
			if (request.method === "POST") {
				const body = (await readJson(request)) as { settings: Record<string, unknown>; stores: Record<string, unknown> }
				table.sent.push(body)
				table.held = body
			}
			json(response, 200, { table: table.held })
			return
		}
		const storeRoute = /^store\/([a-z][a-z0-9-]*)(?:\/([A-Za-z0-9_-]+))?$/.exec(route)
		if (storeRoute) {
			const records = stores.get(storeRoute[1]) ?? new Map<string, { value: unknown; at: number }>()
			stores.set(storeRoute[1], records)
			if (request.method === "GET") {
				if (overrides.failChatsRead && storeRoute[1] === "chats") {
					json(response, 500, { error: "boom" })
					return
				}
				json(response, 200, { records: Object.fromEntries(records) })
				return
			}
			const url = new URL(request.url ?? "/", "http://127.0.0.1")
			if (url.searchParams.has("remove")) {
				records.delete(storeRoute[2] ?? "")
			} else if (storeRoute[1] === "notices") {
				// A stream: its events are added in order.
				if (overrides.failNotices) {
					json(response, 500, { error: "relay_save_failed" })
					return
				}
				const body = (await readJson(request)) as { events?: unknown[] }
				const key = `${storeRoute[1]}/${storeRoute[2] ?? ""}`
				streams.set(key, [...(streams.get(key) ?? []), ...(body.events ?? [])])
			} else {
				const body = (await readJson(request)) as { value: unknown }
				records.set(storeRoute[2] ?? "", { value: body.value, at: Math.floor(Date.now() / 1000) })
			}
			json(response, 200, { ok: true })
			return
		}
		if (request.method === "GET" && route === "assets") {
			json(response, 200, {
				assets: [...assets].map(([name, asset]) => ({
					name,
					sha256: createHash("sha256").update(asset.body, "utf8").digest("hex"),
				})),
			})
			return
		}
		const assetRoute = /^asset\/([a-z0-9][a-z0-9._-]*)$/.exec(route)
		if (request.method === "POST" && assetRoute) {
			const chunks: Buffer[] = []
			for await (const chunk of request) {
				chunks.push(chunk as Buffer)
			}
			assets.set(assetRoute[1], { type: url.searchParams.get("type") ?? "", body: Buffer.concat(chunks).toString("utf8") })
			json(response, 200, { ok: true })
			return
		}
		if (request.method === "GET" && route === "devices") {
			json(response, 200, { devices })
			return
		}
		if (request.method === "POST" && route === "pair-code") {
			json(response, 200, { code: "ABCD-1234", expiresInSeconds: 600 })
			return
		}
		if (request.method === "POST" && /^devices\/[A-Za-z0-9_-]+\/remove$/.test(route)) {
			json(response, 200, { ok: true })
			return
		}
		if (request.method === "POST" && route === "devices/remove-all") {
			devicesRemovedAll.count += 1
			json(response, 200, { ok: true, removed: 2 })
			return
		}
		if (route === "headers") {
			if (request.method === "POST") {
				const body = (await readJson(request)) as { headers: Record<string, string>; label?: string }
				pageHeaders.stored = body.headers
				pageHeaders.sent.push(body.headers)
				pageHeaders.labels.push(body.label)
			}
			json(response, 200, { headers: pageHeaders.stored })
			return
		}
		if (request.method === "GET" && route === "check") {
			checkReads.count += 1
			json(response, 200, overrides.check ?? { writes: true, locks: true, files: [], failures: [] })
			return
		}
		if (request.method === "GET" && route === "server") {
			serverReads.count += 1
			if (overrides.failServer) {
				json(response, 500, { error: "boom" })
				return
			}
			json(response, 200, SERVER_DETAILS)
			return
		}
		if (request.method === "POST" && route === "session") {
			const body = (await readJson(request)) as { id: string; name: string }
			const existing = chats.get(body.id)
			chats.set(
				body.id,
				existing
					? { ...existing, name: body.name }
					: { name: body.name, outbound: [], inbound: [], inboundCursor: 0, summaries: [] },
			)
			json(response, 200, { sessionId: body.id })
			return
		}
		if (request.method === "POST" && route === "display" && overrides.failDisplay) {
			json(response, 500, { error: "relay_save_failed" })
			return
		}
		if (request.method === "POST" && route === "display") {
			displays.push((await readJson(request)) as { version: string; html: string })
			json(response, 200, { ok: true })
			return
		}
		if (request.method === "POST" && route === "poll") {
			if (overrides.failPoll) {
				json(response, 500, { error: "boom" })
				return
			}
			const body = (await readJson(request)) as { cursors: Record<string, number> }
			polled.push(Object.keys(body.cursors))
			const sessions: Record<string, { events: RelayEvent[]; cursor: number; dropped: number; error?: string }> = {}
			const missing: string[] = []
			for (const [id, after] of Object.entries(body.cursors)) {
				const chat = chats.get(id)
				if (!chat) {
					missing.push(id)
					continue
				}
				if (cannotSave.has(id)) {
					sessions[id] = { events: [], cursor: after, dropped: 0, error: "relay_save_failed" }
					continue
				}
				const events = chat.inbound.filter((event) => (event.seq ?? 0) > after)
				chat.inbound = []
				sessions[id] = { events, cursor: chat.inboundCursor, dropped: 0 }
			}
			json(response, 200, { sessions, missing })
			return
		}
		const match = route.match(/^session\/([^/]+)\/outbound$/)
		const chat = match ? chats.get(match[1]) : undefined
		if (match && chat && request.method === "POST") {
			const body = (await readJson(request)) as { events?: RelayEvent[]; summary?: { name?: string; working?: boolean } }
			chat.outbound.push(...(body.events ?? []))
			if (body.summary) {
				chat.summaries.push(body.summary)
			}
			json(response, 200, { accepted: (body.events ?? []).length, dropped: 0 })
			return
		}
		json(response, 404, { error: "unknown_route" })
	})

	return new Promise<{
		url: string
		chats: typeof chats
		displays: typeof displays
		paths: string[]
		cannotSave: Set<string>
		polled: string[][]
		serverReads: { count: number }
		checkReads: { count: number }
		healthReads: { count: number }
		pageHeaders: typeof pageHeaders
		table: typeof table
		stores: typeof stores
		streams: typeof streams
		assets: typeof assets
		devices: typeof devices
		/** What the relay's self-check answers from now on. */
		setCheck: (check: RelaySelfCheck) => void
		/** The installed base replaced while the relay runs, as an upload of a new index.php does. */
		replaceBase: (version: string, abilities?: string[]) => void
		keys: { current: string; next: string }
		devicesRemovedAll: { count: number }
		deviceSends: (chatId: string, event: RelayEvent) => void
		close: () => Promise<void>
	}>((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as AddressInfo
			resolve({
				url: `http://127.0.0.1:${port}/relay`,
				chats,
				displays,
				paths,
				cannotSave,
				polled,
				serverReads,
				checkReads,
				healthReads,
				pageHeaders,
				table,
				stores,
				streams,
				assets,
				devices,
				setCheck: (check) => {
					overrides.check = check
				},
				replaceBase: (version, abilities) => {
					overrides.version = version
					overrides.abilities = abilities
				},
				keys,
				devicesRemovedAll,
				deviceSends: (chatId, event) => {
					const target = chats.get(chatId)
					if (target) {
						target.inboundCursor += 1
						target.inbound.push({ ...event, seq: target.inboundCursor })
					}
				},
				close: () =>
					new Promise<void>((done) => {
						server.close(() => done())
					}),
			})
		})
	})
}

const waitFor = async (condition: () => boolean, ms = 3000) => {
	const deadline = Date.now() + ms
	while (!condition() && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 30))
	}
}

describe("the relay server's request limit", () => {
	it("reads a size in PHP's shorthand", () => {
		expect(["8M", "512K", "1G", "1048576", " 2m ", "0"].map(phpSizeInBytes)).toEqual([
			8 * 1024 ** 2,
			512 * 1024,
			1024 ** 3,
			1_048_576,
			2 * 1024 ** 2,
			0,
		])
		expect(["", "8MB", "-1", "lots", undefined].map(phpSizeInBytes)).toEqual([null, null, null, null, null])
	})

	it("takes post_max_size less a tenth, and none when the server sets no limit or says nothing", () => {
		expect(relayRequestLimit(SERVER_DETAILS)).toBe(Math.floor(8 * 1024 ** 2 * 0.9))
		expect(relayRequestLimit({ ...SERVER_DETAILS, settings: { post_max_size: "0" } })).toBeNull()
		expect(relayRequestLimit({ ...SERVER_DETAILS, settings: {} })).toBeNull()
		expect(relayRequestLimit(null)).toBeNull()
	})
})

describe("RelayLink", () => {
	let relay: Awaited<ReturnType<typeof startStubRelay>> | null = null

	afterEach(async () => {
		await relay?.close()
		relay = null
	})

	it("refuses to build a link to a relay it would send its key to in the clear", () => {
		expect(() => new RelayLink({ url: "http://example.com/relay", key: KEY, extensionVersion: VERSION })).toThrow(
			/Relay URL rejected \(relay_requires_https\)/,
		)
	})

	it("stays stopped when stopped partway through connecting: it reports no connection and polls no more", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
		const states: string[] = []
		const link = new RelayLink({
			url: relay.url,
			key: KEY,
			extensionVersion: VERSION,
			pollIntervalMs: 50,
			onStatus: (status) => states.push(status.state),
		})
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		const starting = link.start()
		link.stop()
		const stoppedAt = states.length
		await starting
		// Every request the relay is sent; a stopped link sends none after its connect has ended.
		const requests = () => relay?.paths.length ?? 0
		const requestsThen = requests()
		await new Promise((resolve) => setTimeout(resolve, 400))
		expect(states.slice(stoppedAt)).not.toContain("connected")
		expect(requests()).toBe(requestsThen)
	})

	it("connects, registers each shared chat under its own id, and reports the relay's own host", async () => {
		relay = await startStubRelay()
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		const status = await link.start()
		expect(status.state).toBe("connected")
		expect(status.error).toBe("")
		expect(relay.chats.get("chat-0001")?.name).toBe("My chat")
		link.stop()
	})

	it("refuses a relay only when it speaks a different relay protocol, and names the one-time upload", async () => {
		relay = await startStubRelay({ version: "4.1.40", protocol: 2 })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		const status = await link.start()
		expect(status.state).toBe("failed")
		expect(status.error).toContain("relay_protocol_mismatch")
		expect(status.error).toContain("index.php v4.1.40")
		expect(status.error).toContain("Get installer")
		link.stop()
	})

	it("connects to a relay from before protocol numbers, sends it nothing, and says to upload index.php once", async () => {
		relay = await startStubRelay({ version: "4.1.20" })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		const status = await link.start()
		expect(status.state).toBe("connected")
		expect(relay.displays).toHaveLength(0)
		expect(status.notice).toContain("index.php (v4.1.20) predates automatic updates")
		expect(status.noticeKind).toBe("update-needed")
		expect(status.notice).not.toContain("Our goal")
		link.stop()
	})

	it("sends a current relay this version's chat display code when its copy is older", async () => {
		relay = await startStubRelay({ version: "4.1.20", protocol: 1, displayVersion: "4.1.20", abilities: CURRENT })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		const status = await link.start()
		expect(status.state).toBe("connected")
		expect(relay.displays.map((display) => display.version)).toEqual([displayLabel(VERSION, chatDisplayCodeFor(VERSION))])
		expect(relay.displays[0].version).toMatch(new RegExp(`^${VERSION.replace(/\./g, "\\.")}\\+[0-9a-f]{8}$`))
		// The page itself carries the version alone, which is what its About shows.
		expect(relay.displays[0].html).toContain(`"${VERSION}"`)
		// The label is written into the page after it is worked out, so a page can say which code it is.
		expect(relay.displays[0].html).toContain(relay.displays[0].version)
		expect(status.notice).toBe("")
		link.stop()
	})

	it("writes the label into the chat display code without changing the label, and gives it out once the relay holds it", async () => {
		relay = await startStubRelay({ version: "4.1.20", protocol: 1, displayVersion: "4.1.20", abilities: [] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		const label = displayLabel(VERSION, chatDisplayCodeFor(VERSION))
		expect(relay.displays[0].version).toBe(label)
		expect(relay.displays[0].html).toContain(`"${label}"`)
		expect(relay.displays[0].html).not.toContain("__CC_DISPLAY_LABEL__")
		expect(link.currentDisplayLabel).toBe(label)
		link.stop()
	})

	it("with automatic updates off, sends nothing, stays connected, and says the relay is behind", async () => {
		relay = await startStubRelay({ version: "4.1.20", protocol: 1, displayVersion: "4.1.20" })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, autoUpdate: false, pollIntervalMs: 50 })
		const status = await link.start()
		expect(status.state).toBe("connected")
		expect(relay.displays).toHaveLength(0)
		expect(status.notice).toContain("chat display code is v4.1.20")
		expect(status.notice).toContain("Automatic relay updates are off")
		link.stop()
	})

	it("sends nothing to a relay already holding this version's chat display code", async () => {
		relay = await startStubRelay({
			protocol: 1,
			abilities: CURRENT,
			displayVersion: displayLabel(VERSION, chatDisplayCodeFor(VERSION)),
		})
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		const status = await link.start()
		expect(status.state).toBe("connected")
		expect(relay.displays).toHaveLength(0)
		expect(status.notice).toBe("")
		expect(status.displayVersion).toBe(VERSION)
		link.stop()
	})

	it("sends this version's chat display code to a relay holding other code under the same version number, once", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: [], displayVersion: `${VERSION}+00000000` })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		const status = await link.start()
		expect(relay.displays).toHaveLength(1)
		expect(relay.displays[0].version).toBe(displayLabel(VERSION, chatDisplayCodeFor(VERSION)))
		expect(status.displayVersion).toBe(VERSION)
		link.stop()
		const again = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await again.start()
		expect(relay.displays).toHaveLength(1)
		again.stop()
	})

	it("writes the time it sends the code into it, and works out the label without that time", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: [], displayVersion: VERSION })
		const before = Date.now()
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		link.stop()
		const sent = relay.displays[0]
		const written = Number(sent.html.match(/var DISPLAY_SENT_AT = "([0-9]+)"/)?.[1])
		expect(written).toBeGreaterThanOrEqual(before)
		expect(written).toBeLessThanOrEqual(Date.now())
		expect(sent.html).not.toContain("__CC_SENT_AT__")
		expect(sent.version).toBe(displayLabel(VERSION, chatDisplayCodeFor(VERSION)))
		// A later connect finds the same label and sends nothing, whatever the time.
		const again = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await again.start()
		expect(relay.displays).toHaveLength(1)
		again.stop()
	})

	it("leaves code built into index.php without a send time", () => {
		expect(chatDisplayCodeFor(VERSION)).toContain('var DISPLAY_SENT_AT = "__CC_SENT_AT__"')
	})

	it("sends code labeled with the version alone once more, as every relay holds before labels", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: [], displayVersion: VERSION })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		expect(relay.displays).toHaveLength(1)
		link.stop()
	})

	it("with automatic updates off, says nothing about other code under the same version number", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: CURRENT, displayVersion: `${VERSION}+00000000` })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, autoUpdate: false, pollIntervalMs: 50 })
		const status = await link.start()
		expect(relay.displays).toHaveLength(0)
		expect(status.notice).toBe("")
		link.stop()
	})

	describe("which build's chat display code the relay keeps", () => {
		const BUILT = 1_796_524_236
		const ours = displayLabel(VERSION, chatDisplayCodeFor(VERSION), BUILT)
		const connect = async (held: string) => {
			const stub = await startStubRelay({ protocol: 1, abilities: CURRENT, displayVersion: held })
			relay = stub
			const link = new RelayLink({
				url: stub.url,
				key: KEY,
				extensionVersion: VERSION,
				buildTime: BUILT,
				pollIntervalMs: 50,
			})
			const status = await link.start()
			link.stop()
			return { status, link, stub }
		}

		it("labels the code with the build time, within what the installed base accepts", () => {
			expect(ours).toBe(`${displayLabel(VERSION, chatDisplayCodeFor(VERSION))}+${BUILT.toString(36)}`)
			expect(ours).toMatch(/^[0-9A-Za-z.+-]{1,40}$/)
		})

		it("replaces code from an older version", async () => {
			const { status, stub } = await connect("4.1.27+aaaaaaaa+zzzzzz")
			expect(stub.displays.map((display) => display.version)).toEqual([ours])
			expect(status.noticeKind).toBe("")
		})

		it("replaces code from an earlier build of this version", async () => {
			const { status, stub } = await connect(`${VERSION}+aaaaaaaa+${(BUILT - 60).toString(36)}`)
			expect(stub.displays.map((display) => display.version)).toEqual([ours])
			expect(status.noticeKind).toBe("")
		})

		it("replaces code whose label has no build time, at the same version", async () => {
			const { stub } = await connect(`${VERSION}+aaaaaaaa`)
			expect(stub.displays.map((display) => display.version)).toEqual([ours])
		})

		it("leaves code from a newer version in place, gives out no label, and says why", async () => {
			const { status, link, stub } = await connect("4.1.100+aaaaaaaa+1")
			expect(stub.displays).toHaveLength(0)
			expect(link.currentDisplayLabel).toBeUndefined()
			expect(status.noticeKind).toBe("newer-display")
			expect(status.notice).toBe(
				`The relay's chat display code is from a newer Cline Cubed (v4.1.100) than this one (v${VERSION}), so it is left in place. Install v4.1.100 on this computer to match.`,
			)
		})

		it("leaves code from a later build of this version in place", async () => {
			const { status, stub } = await connect(`${VERSION}+aaaaaaaa+${(BUILT + 60).toString(36)}`)
			expect(stub.displays).toHaveLength(0)
			expect(status.noticeKind).toBe("newer-display")
			expect(status.notice).toBe(
				`The relay's chat display code is from a newer build of Cline Cubed v${VERSION} than this one, so it is left in place. Install that build on this computer to match.`,
			)
		})

		describe("the chat page's policy", () => {
			const page = '<html><div id="pair-view"></div><script>var page = 1;</script></html>'
			const policiesSent = async (held: string) => {
				const stub = await startStubRelay({ protocol: 1, abilities: ["headers"], displayVersion: held, chatPage: page })
				relay = stub
				const link = new RelayLink({
					url: stub.url,
					key: KEY,
					extensionVersion: VERSION,
					buildTime: BUILT,
					pollIntervalMs: 50,
				})
				await link.start()
				link.stop()
				return stub.pageHeaders.sent.map((headers) => headers["Content-Security-Policy"]).filter(Boolean)
			}

			it("is sent by a build whose chat display code the relay holds or takes", async () => {
				for (const held of [ours, "4.1.27+aaaaaaaa+zzzzzz"]) {
					const sent = await policiesSent(held)
					expect(sent.length, held).toBeGreaterThan(0)
					expect(sent[0]?.split("; "), held).toContain("worker-src 'self'")
					await relay?.close()
					relay = null
				}
			})

			it("is sent with this build's label, with the page's other headers too, only to a relay that keeps it", async () => {
				const labelsSent = async (abilities: string[]) => {
					const stub = await startStubRelay({ protocol: 1, abilities, displayVersion: ours, chatPage: page })
					relay = stub
					const link = new RelayLink({
						url: stub.url,
						key: KEY,
						extensionVersion: VERSION,
						buildTime: BUILT,
						pollIntervalMs: 50,
					})
					await link.start()
					link.stop()
					const sent = stub.pageHeaders.sent.map((headers, index) => ({
						names: Object.keys(headers),
						label: stub.pageHeaders.labels[index],
					}))
					await stub.close()
					relay = null
					return sent
				}
				const keeps = await labelsSent(["headers", "labelled-headers"])
				// Both senders: the Cache-Control header and the policy.
				expect(keeps.some((write) => write.names.includes("Cache-Control"))).toBe(true)
				expect(keeps.some((write) => write.names.includes("Content-Security-Policy"))).toBe(true)
				expect(keeps.map((write) => write.label)).toEqual(keeps.map(() => ours))
				const before = await labelsSent(["headers"])
				expect(before.length).toBeGreaterThan(0)
				expect(before.map((write) => write.label)).toEqual(before.map(() => undefined))
			})

			describe("once a minute, after connecting", () => {
				type Pass = { deviceKeysAt: { watch: number; codes: number; logs: number }; runDeviceKeyPasses(): Promise<void> }
				/** Runs the once-a-minute pass now, without the device watch and code passes. */
				const minutePass = async (link: RelayLink) => {
					const pass = link as unknown as Pass
					pass.deviceKeysAt = { watch: Date.now(), codes: Date.now(), logs: 0 }
					await pass.runDeviceKeyPasses()
				}
				const keyAbilities = ["devices", "stores", "assets", "headers"]

				it("stops sending its policy once a newer build's code has arrived since it connected", async () => {
					const stub = await startStubRelay({
						protocol: 1,
						abilities: keyAbilities,
						displayVersion: ours,
						chatPage: page,
					})
					relay = stub
					const link = new RelayLink({
						url: stub.url,
						key: KEY,
						extensionVersion: VERSION,
						buildTime: BUILT,
						pollIntervalMs: 60_000,
					})
					await link.start()
					// A newer build's code and its own policy arrive after this link connected.
					stub.displays.push({ version: `${VERSION}+aaaaaaaa+${(BUILT + 60).toString(36)}`, html: page })
					stub.pageHeaders.stored = {
						"Content-Security-Policy": "default-src 'none'; upgrade-insecure-requests",
						"Cache-Control": "no-store",
					}
					stub.pageHeaders.sent.length = 0
					await minutePass(link)
					link.stop()
					expect(stub.pageHeaders.sent).toEqual([])
					expect(stub.pageHeaders.stored["Content-Security-Policy"]).toBe(
						"default-src 'none'; upgrade-insecure-requests",
					)
				})

				it("uses an ability the relay reports after it connected, as after an upload", async () => {
					const stub = await startStubRelay({
						protocol: 1,
						abilities: keyAbilities,
						displayVersion: ours,
						chatPage: page,
					})
					relay = stub
					const link = new RelayLink({
						url: stub.url,
						key: KEY,
						extensionVersion: VERSION,
						buildTime: BUILT,
						pollIntervalMs: 60_000,
					})
					await link.start()
					expect(link.can("labelled-headers")).toBe(false)
					stub.replaceBase(VERSION, [...keyAbilities, "labelled-headers"])
					await minutePass(link)
					link.stop()
					expect(link.can("labelled-headers")).toBe(true)
				})
			})

			it("is left alone by an older build while the relay holds a newer build's code", async () => {
				for (const held of ["4.1.100+aaaaaaaa+1", `${VERSION}+aaaaaaaa+${(BUILT + 60).toString(36)}`]) {
					expect(await policiesSent(held), held).toEqual([])
					await relay?.close()
					relay = null
				}
			})
		})

		it("leaves newer code in place with automatic updates off too", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: [], displayVersion: "4.1.100+aaaaaaaa+1" })
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				buildTime: BUILT,
				autoUpdate: false,
				pollIntervalMs: 50,
			})
			const status = await link.start()
			link.stop()
			expect(relay.displays).toHaveLength(0)
			expect(status.noticeKind).toBe("newer-display")
		})

		it("sends nothing when the relay holds this build's code", async () => {
			const { status, link, stub } = await connect(ours)
			expect(stub.displays).toHaveLength(0)
			expect(link.currentDisplayLabel).toBe(ours)
			expect(status.noticeKind).toBe("")
		})
	})

	describe("compareDisplayLabels", () => {
		it("compares the version part by part as numbers, then the build time", () => {
			expect(compareDisplayLabels("4.1.100+aaaaaaaa", "4.1.36+bbbbbbbb")).toBeGreaterThan(0)
			expect(compareDisplayLabels("4.1.35+aaaaaaaa+zz", "4.1.36+bbbbbbbb+1")).toBeLessThan(0)
			expect(compareDisplayLabels("4.1.36+aaaaaaaa+20", "4.1.36+bbbbbbbb+1z")).toBeGreaterThan(0)
			expect(compareDisplayLabels("4.1.36+aaaaaaaa", "4.1.36+bbbbbbbb+1")).toBeLessThan(0)
			expect(compareDisplayLabels("4.1.36+aaaaaaaa", "4.1.36+bbbbbbbb")).toBe(0)
		})

		it("cannot read a label without a hash or with a version that is not numbers", () => {
			expect(compareDisplayLabels("4.1.36", "4.1.36+bbbbbbbb")).toBeNull()
			expect(compareDisplayLabels("", "4.1.36+bbbbbbbb")).toBeNull()
			expect(compareDisplayLabels("4.1.x+aaaaaaaa", "4.1.36+bbbbbbbb")).toBeNull()
		})
	})

	it("tells a relay on the installed base that lists no abilities that a newer one is available", async () => {
		relay = await startStubRelay({ version: "4.1.32", protocol: 1 })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		const status = await link.start()
		expect(status.state).toBe("connected")
		expect(status.noticeKind).toBe("newer-base")
		expect(status.notice).toBe(newerBaseNotice("4.1.32"))
		expect(status.notice).toMatch(/^Our goal in the last update was a thin-client relay /)
		expect(status.notice).toContain("This relay's index.php (v4.1.32) keeps working.")
		link.stop()
	})

	it("notices a new installed base uploaded while the link is up, without being started again", async () => {
		relay = await startStubRelay({ version: "4.1.32", protocol: 1 })
		const link = new RelayLink({
			url: relay.url,
			key: KEY,
			extensionVersion: VERSION,
			pollIntervalMs: 50,
			healthRereadMs: 100,
		})
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		const status = await link.start()
		expect(status.noticeKind).toBe("newer-base")
		expect(link.can("key")).toBe(false)
		relay.replaceBase("4.1.33", ["devices", "key", "headers", "page", ...CURRENT])
		await waitFor(() => link.currentStatus().noticeKind === "")
		expect(link.currentStatus().noticeKind).toBe("")
		expect(link.currentStatus().installedVersion).toBe("4.1.33")
		expect(link.can("key")).toBe(true)
		expect(link.can("devices")).toBe(true)
		link.stop()
	})

	it("asks a relay without what notices to a closed page need for a new installed base, and takes in the upload at once", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["devices", "stores", "assets", "headers", "page"] })
		const link = new RelayLink({
			url: relay.url,
			key: KEY,
			extensionVersion: VERSION,
			pollIntervalMs: 50,
			healthRereadMs: 100,
		})
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		const status = await link.start()
		expect(status.noticeKind).toBe("newer-base")
		expect(status.notice).toBe(CLOSED_PAGE_BASE_NOTICE)
		expect(link.can("labelled-headers")).toBe(false)
		relay.replaceBase("4.1.39", ["devices", "stores", "assets", "headers", "page", ...CURRENT])
		await waitFor(() => link.currentStatus().noticeKind === "")
		expect(link.currentStatus().notice).toBe("")
		expect(link.can("labelled-headers")).toBe(true)
		expect(link.can("asset-types-by-name")).toBe(true)
		link.stop()
	})

	it("no longer promises the 4.1.32 relay its next index.php is the last", () => {
		expect(newerBaseNotice("4.1.32")).not.toContain("last index.php")
	})

	it("reads health again only while a notice asks for a new installed base", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["page", ...CURRENT] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 30, healthRereadMs: 1 })
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await link.start()
		const afterStart = relay.healthReads.count
		await new Promise((resolve) => setTimeout(resolve, 400))
		expect(relay.healthReads.count).toBe(afterStart)
		link.stop()
	})

	it("asks a relay that takes headers to send its page with Cache-Control: no-store, keeping its other headers", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["headers"] })
		relay.pageHeaders.stored = { "Referrer-Policy": "no-referrer" }
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		expect(relay.pageHeaders.sent).toEqual([{ "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" }])
		link.stop()
		const again = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await again.start()
		expect(relay.pageHeaders.sent).toHaveLength(1)
		again.stop()
	})

	it("sends no headers to a relay that does not take them, or with automatic updates off", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: [] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		link.stop()
		expect(relay.pageHeaders.sent).toHaveLength(0)
		await relay.close()
		relay = await startStubRelay({ protocol: 1, abilities: ["headers"] })
		const off = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, autoUpdate: false, pollIntervalMs: 50 })
		await off.start()
		expect(relay.pageHeaders.sent).toHaveLength(0)
		off.stop()
	})

	it("keeps the newer-installed-base notice after sending that relay this version's chat display code", async () => {
		relay = await startStubRelay({ version: "4.1.32", protocol: 1, displayVersion: "4.1.32" })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		const status = await link.start()
		expect(relay.displays.map((display) => display.version)).toEqual([displayLabel(VERSION, chatDisplayCodeFor(VERSION))])
		expect(status.displayVersion).toBe(VERSION)
		expect(status.noticeKind).toBe("newer-base")
		link.stop()
	})

	it("replaces the relay key in two steps, storing the new key before putting it in force", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["key"] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		expect(link.can("key")).toBe(true)
		const stored: string[] = []
		await link.replaceKey((key) => {
			// When the new key is stored, the relay is still on the old one.
			stored.push(`${key === relay?.keys.current ? "in force" : "not yet in force"}:${key.slice(0, 4)}`)
		})
		expect(stored).toEqual(["not yet in force:bbbb"])
		expect(relay.keys.current).toBe("b".repeat(64))
		link.stop()
	})

	it("keeps the new key stored when the relay took it but its answer was lost", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["key"], confirm: "lost" })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		const stored: string[] = []
		await link.replaceKey((key) => stored.push(key))
		expect(stored).toEqual(["b".repeat(64)])
		expect(relay.keys.current).toBe("b".repeat(64))
		link.stop()
	})

	it("stores the old key back, and reports the failure, when the relay refused the new one", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["key"], confirm: "fails" })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		const stored: string[] = []
		await expect(link.replaceKey((key) => stored.push(key))).rejects.toThrow(/relay_key_confirm_500/)
		expect(stored).toEqual(["b".repeat(64), KEY])
		expect(relay.keys.current).toBe(KEY)
		link.stop()
	})

	it("unpairs every device at once, and knows which relays can", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["devices"] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		expect(link.can("devices")).toBe(true)
		expect(link.can("key")).toBe(false)
		expect(await link.removeAllDevices()).toBe(2)
		expect(relay.devicesRemovedAll.count).toBe(1)
		link.stop()
	})

	it("records a pair code asked for by hand, so the device typed in with it is taken as known", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["devices", "stores", "assets"] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		const before = Date.now()
		await link.createPairingCode()
		const open = relay.stores.get("pairing-open")?.get("")?.value as {
			until: number
			before: string[][]
			admitted: string[]
			taken: number[]
		}
		// One code, with the devices already paired when it was asked for (none on this relay).
		expect(open.before).toEqual([[]])
		expect(open.admitted).toEqual([])
		expect(open.taken).toEqual([])
		expect(open.until).toBeGreaterThanOrEqual(before + 600_000)
		link.stop()
	})

	it("leaves an asset's type out of the upload URL only on a relay that takes it from the name", async () => {
		const uploads = async (abilities: string[]) => {
			relay = await startStubRelay({ protocol: 1, abilities })
			const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await link.start()
			const sent: string[] = []
			const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
				sent.push(decodeURIComponent(String(input)))
				return new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})
			})
			const adapter = (
				link as unknown as { deviceKeyRelay(): { writeAsset(n: string, t: string, b: string): Promise<void> } }
			).deviceKeyRelay()
			await adapter.writeAsset("sw.js", "text/javascript", "self.x = 1")
			await adapter.writeAsset("pair-1.json", "application/json", "{}")
			// A type its ending does not give is still named.
			await adapter.writeAsset("data.js", "application/json", "{}")
			fetchSpy.mockRestore()
			link.stop()
			await relay.close()
			relay = null
			return sent
		}

		const byName = await uploads(["assets", "asset-types-by-name"])
		expect(byName[0]).toMatch(/route=asset\/sw\.js$/)
		expect(byName[1]).toMatch(/route=asset\/pair-1\.json$/)
		expect(byName[2]).toMatch(/route=asset\/data\.js&type=application\/json$/)
		expect(byName.some((url) => url.includes("javascript"))).toBe(false)

		const older = await uploads(["assets"])
		expect(older[0]).toMatch(/route=asset\/sw\.js&type=text\/javascript$/)
		expect(older[1]).toMatch(/route=asset\/pair-1\.json&type=application\/json$/)
	})

	it("records no pair code on a relay that cannot hold device keys", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["devices"] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		await link.createPairingCode()
		expect(relay.stores.has("pairing-open")).toBe(false)
		link.stop()
	})

	it("removes a device's key record with the device, so it cannot pair itself again", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["devices", "stores", "assets"] })
		relay.stores.set(
			"keys",
			new Map([
				["device-1", { value: { key: "not a key" }, at: 1 }],
				["device-2", { value: { key: "not a key" }, at: 1 }],
			]),
		)
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		await link.removeDevice("device-1")
		expect([...(relay.stores.get("keys")?.keys() ?? [])]).toEqual(["device-2"])
		link.stop()
	})

	describe("what the link logs about pairing and recovery", () => {
		const lines = async () => {
			const { Logger } = await import("@/shared/services/Logger")
			const info = vi.spyOn(Logger, "record").mockImplementation(() => {})
			return { info, text: () => info.mock.calls.map(([line]) => String(line)) }
		}

		it("logs each pair code made, with how long it lasts, and never the code", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["devices"] })
			const log = await lines()
			const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await link.start()
			const made = await link.createPairingCode()
			expect(made.code).toBe("ABCD-1234")
			expect(log.text().some((line) => line.endsWith("a pair code was made, good for 600 seconds"))).toBe(true)
			expect(log.text().some((line) => line.includes("ABCD-1234"))).toBe(false)
			link.stop()
			log.info.mockRestore()
		})

		it("logs each device removed, and all devices removed with how many", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["devices"] })
			const log = await lines()
			const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await link.start()
			await link.removeDevice("device-7")
			expect(log.text().some((line) => line.endsWith("device device-7 was removed"))).toBe(true)
			await link.removeAllDevices()
			expect(log.text().some((line) => line.endsWith("all devices were removed (2)"))).toBe(true)
			link.stop()
			log.info.mockRestore()
		})

		it("logs the relay answering again after failures, with how many tries failed and how long it was down", async () => {
			const failing = { failPoll: true }
			relay = await startStubRelay(failing)
			const log = await lines()
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 10,
				backoffCeilingMs: 40,
			})
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			await waitFor(() => link.currentStatus().consecutiveFailures >= 3, 3000)
			expect(log.text().some((line) => line.includes("answering again"))).toBe(false)
			failing.failPoll = false
			await waitFor(() => link.currentStatus().state === "connected", 3000)
			const answered = log.text().filter((line) => line.includes("answering again"))
			expect(answered).toHaveLength(1)
			expect(answered[0]).toMatch(/: answering again after \d+ failed tries, down for \d+ seconds$/)
			link.stop()
			log.info.mockRestore()
		})

		it("logs nothing about answering again when the relay never failed", async () => {
			relay = await startStubRelay({})
			const log = await lines()
			const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 10 })
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			await waitFor(() => (relay?.polled.length ?? 0) >= 3, 3000)
			expect(log.text().some((line) => line.includes("answering again"))).toBe(false)
			link.stop()
			log.info.mockRestore()
		})
	})

	it("reads the server's details from a relay that can report them", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["server"] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		expect(link.server()).toBeNull()
		const status = await link.start()
		expect(status.state).toBe("connected")
		expect(relay.serverReads.count).toBe(1)
		expect(link.server()).toEqual(SERVER_DETAILS)
		link.stop()
	})

	it("does not ask a relay that reports no abilities for its server's details", async () => {
		relay = await startStubRelay({ protocol: 1 })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		const status = await link.start()
		expect(status.state).toBe("connected")
		expect(relay.serverReads.count).toBe(0)
		expect(link.server()).toBeNull()
		link.stop()
	})

	it("stays connected, without the details, when the relay cannot report its server", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["server"], failServer: true })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		const status = await link.start()
		expect(status.state).toBe("connected")
		expect(status.error).toBe("")
		expect(relay.serverReads.count).toBe(1)
		expect(link.server()).toBeNull()
		link.stop()
	})

	it("carries a shared chat's events up to that chat's queue on the relay", async () => {
		relay = await startStubRelay()
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await link.start()
		const event = { kind: "messages", payload: { messages: [] }, sentAt: Date.now() }
		expect(await link.post("chat-0001", [event])).toBe(true)
		expect(relay.chats.get("chat-0001")?.outbound.map((sent) => sent.kind)).toEqual(["messages"])
		expect(await link.post("not-shared", [event])).toBe(false)
		link.stop()
	})

	it("keeps each shared chat's name and working state in the relay's chats store, and sends nothing beside the events", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await link.start()
		const record = () => relay?.stores.get("chats")?.get("chat-0001")?.value
		await waitFor(() => record() !== undefined)
		expect(record()).toEqual({ name: "My chat", working: false })
		const sentAt = Date.now()
		expect(await link.post("chat-0001", [{ kind: "update", payload: { working: true }, sentAt }])).toBe(true)
		await waitFor(() => (record() as { working?: boolean })?.working === true)
		expect(record()).toEqual({ name: "My chat", working: true })
		expect(await link.post("chat-0001", [{ kind: "title", payload: { title: "Renamed" }, sentAt }])).toBe(true)
		await waitFor(() => (record() as { name?: string })?.name === "Renamed")
		expect(record()).toEqual({ name: "Renamed", working: true })
		expect(relay.chats.get("chat-0001")?.summaries).toEqual([])

		// Unshared: its record goes.
		await link.setSharedChats([])
		await waitFor(() => record() === undefined)
		expect(relay.stores.get("chats")?.has("chat-0001")).toBe(false)
		link.stop()
	})

	describe("notices to a phone with its page closed", () => {
		const pushKeys = makeVapidKeys()
		/** A browser's subscription: its key pair and auth secret, kept to read what was pushed to it. */
		const subscriber = (endpoint: string) => {
			const ecdh = createECDH("prime256v1")
			ecdh.generateKeys()
			const auth = randomBytes(16)
			return {
				ecdh,
				auth,
				record: {
					endpoint,
					keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") },
				},
			}
		}
		/** Reads a pushed body as the browser would (RFC 8291). */
		const decrypt = (body: Buffer, ecdh: ECDH, auth: Buffer) => {
			const salt = body.subarray(0, 16)
			const idLength = body[20]
			const asPublic = body.subarray(21, 21 + idLength)
			const sealed = body.subarray(21 + idLength)
			const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic])
			const ikm = Buffer.from(hkdfSync("sha256", ecdh.computeSecret(asPublic), auth, keyInfo, 32))
			const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16))
			const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12))
			const decipher = createDecipheriv("aes-128-gcm", cek, nonce)
			decipher.setAuthTag(sealed.subarray(sealed.length - 16))
			const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()])
			return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString("utf8"))
		}
		/** Answers each push service request with `status` and keeps what was posted, passing every other request on. */
		const pushService = (status: (endpoint: string) => number) => {
			const realFetch = globalThis.fetch.bind(globalThis)
			const posted: Array<{ endpoint: string; body: Buffer; headers: Record<string, string> }> = []
			const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
				const endpoint = String(input)
				if (!endpoint.startsWith("https://push.test/")) {
					return realFetch(input as string, init)
				}
				posted.push({
					endpoint,
					body: Buffer.from(init?.body as Uint8Array),
					headers: init?.headers as Record<string, string>,
				})
				return new Response(null, { status: status(endpoint) })
			})
			return { posted, restore: () => spy.mockRestore() }
		}
		const connect = async (options: { keys?: boolean } = {}) => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 60_000,
				pushKeys: () => (options.keys === false ? undefined : pushKeys),
			})
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			return link
		}
		const now = () => Math.floor(Date.now() / 1000)

		it("pushes only to devices whose page is closed, the event, the chat's name and its id and nothing else", async () => {
			const link = await connect()
			const open = subscriber("https://push.test/open")
			const stale = subscriber("https://push.test/stale")
			const never = subscriber("https://push.test/never")
			relay?.stores.set(
				"push",
				new Map([
					["dev-open", { value: open.record, at: now() }],
					["dev-stale", { value: stale.record, at: now() }],
					["dev-never", { value: never.record, at: now() }],
				]),
			)
			relay?.stores.set(
				"presence",
				new Map([
					["dev-open", { value: {}, at: now() - 30 }],
					["dev-stale", { value: {}, at: now() - 300 }],
					// A device with a closed page and no subscription gets nothing.
					["dev-nosub", { value: {}, at: now() - 300 }],
				]),
			)
			const service = pushService(() => 201)
			try {
				expect(await link.postNotice("chat-0001", "Fix the relay retry", "approval")).toBe(true)
			} finally {
				service.restore()
				link.stop()
			}
			expect(service.posted.map((push) => push.endpoint).sort()).toEqual([
				"https://push.test/never",
				"https://push.test/stale",
			])
			// Each notice is its own notification: its tag is the chat and when the notice was written, the
			// same in every push for it, so a later notice for the chat alerts instead of replacing this one.
			const tags = new Set<string>()
			for (const push of service.posted) {
				const who = push.endpoint.endsWith("stale") ? stale : never
				const payload = decrypt(push.body, who.ecdh, who.auth) as { tag: string }
				expect(payload).toEqual({
					body: "Approval needed: Fix the relay retry",
					chat: "chat-0001",
					tag: expect.stringMatching(/^chat-0001:\d{13}$/),
				})
				tags.add(payload.tag)
				expect(push.headers["Content-Encoding"]).toBe("aes128gcm")
				expect(push.headers.Authorization).toMatch(new RegExp(`^vapid t=.+, k=${pushKeys.publicKey}$`))
			}
			expect(tags.size).toBe(1)
		})

		it("pushes at once to a device whose page marked itself hidden, and not to one still on screen", async () => {
			const link = await connect()
			const away = subscriber("https://push.test/away")
			const showing = subscriber("https://push.test/showing")
			relay?.stores.set(
				"push",
				new Map([
					["dev-away", { value: away.record, at: now() }],
					["dev-showing", { value: showing.record, at: now() }],
				]),
			)
			// Both written seconds ago: one as the page left the screen, one by a page still showing.
			relay?.stores.set(
				"presence",
				new Map([
					["dev-away", { value: { hidden: true }, at: now() - 5 }],
					["dev-showing", { value: {}, at: now() - 5 }],
				]),
			)
			const service = pushService(() => 201)
			try {
				await link.postNotice("chat-0001", "My chat", "approval")
			} finally {
				service.restore()
				link.stop()
			}
			expect(service.posted.map((push) => push.endpoint)).toEqual(["https://push.test/away"])
		})

		it("removes a subscription the push service no longer has, and keeps one it took", async () => {
			const link = await connect()
			relay?.stores.set(
				"push",
				new Map([
					["dev-gone", { value: subscriber("https://push.test/gone").record, at: now() }],
					["dev-kept", { value: subscriber("https://push.test/kept").record, at: now() }],
				]),
			)
			const service = pushService((endpoint) => (endpoint.endsWith("gone") ? 410 : 201))
			try {
				await link.postNotice("chat-0001", "My chat", "finished")
			} finally {
				service.restore()
				link.stop()
			}
			expect([...(relay?.stores.get("push")?.keys() ?? [])]).toEqual(["dev-kept"])
		})

		it("removes a device's subscription with the device", async () => {
			const link = await connect()
			relay?.stores.set("push", new Map([["dev-1", { value: subscriber("https://push.test/one").record, at: now() }]]))
			await link.removeDevice("dev-1")
			link.stop()
			expect(relay?.stores.get("push")?.has("dev-1")).toBe(false)
		})

		it("pushes nothing without a key pair", async () => {
			const link = await connect({ keys: false })
			relay?.stores.set("push", new Map([["dev-1", { value: subscriber("https://push.test/one").record, at: now() }]]))
			const service = pushService(() => 201)
			try {
				expect(await link.postNotice("chat-0001", "My chat", "finished")).toBe(true)
			} finally {
				service.restore()
				link.stop()
			}
			expect(service.posted).toEqual([])
		})

		it("keeps the worker, the manifest and the public key on a relay that takes types by name, sending only what differs", async () => {
			const abilities = ["table", "stores", "assets", "asset-types-by-name"]
			relay = await startStubRelay({ protocol: 1, abilities, displayVersion: VERSION })
			const first = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 60_000,
				pushKeys: () => pushKeys,
			})
			await first.start()
			first.stop()
			expect([...relay.assets.keys()].sort()).toEqual(["manifest.webmanifest", "push.json", "sw.js"])
			// Sent by name: no type in the URL, so no "javascript" in it.
			expect([...relay.assets.values()].map((asset) => asset.type)).toEqual(["", "", ""])
			expect(JSON.parse(relay.assets.get("push.json")?.body ?? "{}")).toEqual({ publicKey: pushKeys.publicKey })
			expect(relay.assets.get("sw.js")?.body).toContain('addEventListener("push"')
			// Unchanged on the next connect: nothing is sent again.
			relay.assets.set("sw.js", { type: "sentinel", body: relay.assets.get("sw.js")?.body ?? "" })
			const second = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 60_000,
				pushKeys: () => pushKeys,
			})
			await second.start()
			second.stop()
			expect(relay.assets.get("sw.js")?.type).toBe("sentinel")
		})

		it("leaves the push assets alone while the relay holds a newer build's chat display code", async () => {
			relay = await startStubRelay({
				protocol: 1,
				abilities: ["table", "stores", "assets", "asset-types-by-name"],
				displayVersion: "4.1.100+aaaaaaaa+1",
			})
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 60_000,
				pushKeys: () => pushKeys,
			})
			await link.start()
			link.stop()
			expect(relay.assets.size).toBe(0)
		})
	})

	describe("the notices list", () => {
		it("adds one notice for a shared chat this window holds: the chat's id, its name and the event, nothing of its content", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			for (const event of ["approval", "question", "finished", "error", "commandRunning"]) {
				expect(await link.postNotice("chat-0001", "Fix the relay retry", event)).toBe(true)
			}
			const added = (relay.streams.get("notices/all") ?? []) as Array<Record<string, unknown>>
			expect(added.map((notice) => notice.event)).toEqual(["approval", "question", "finished", "error", "commandRunning"])
			for (const notice of added) {
				expect(Object.keys(notice).sort()).toEqual(["chat", "event", "name", "sentAt"])
				expect(notice.chat).toBe("chat-0001")
				expect(notice.name).toBe("Fix the relay retry")
				expect(typeof notice.sentAt).toBe("number")
			}
			link.stop()
		})

		it("adds none for a chat that is not shared, nor on a relay without a table", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			expect(await link.postNotice("not-shared", "Other", "finished")).toBe(false)
			expect(relay.streams.get("notices/all")).toBeUndefined()
			link.stop()
			await relay.close()

			relay = await startStubRelay({ protocol: 1 })
			const bare = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await bare.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await bare.start()
			expect(await bare.postNotice("chat-0001", "My chat", "finished")).toBe(false)
			expect(relay.streams.get("notices/all")).toBeUndefined()
			bare.stop()
		})

		it("logs a notice the relay refuses, and stays connected", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"], failNotices: true })
			const { Logger } = await import("@/shared/services/Logger")
			const warn = vi.spyOn(Logger, "warn").mockImplementation(() => {})
			const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			const status = await link.start()
			try {
				expect(await link.postNotice("chat-0001", "My chat", "error")).toBe(false)
				expect(
					warn.mock.calls.some((call) => String(call[0]).includes("could not add a notice for chat chat-0001 (error)")),
				).toBe(true)
				expect(status.state).toBe("connected")
				expect(await link.post("chat-0001", [{ kind: "messages", payload: { messages: [] }, sentAt: Date.now() }])).toBe(
					true,
				)
			} finally {
				warn.mockRestore()
				link.stop()
			}
		})
	})

	it("puts the computer's name and icon kind in each shared chat's record", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
		const link = new RelayLink({
			url: relay.url,
			key: KEY,
			extensionVersion: VERSION,
			pollIntervalMs: 50,
			computer: { name: "MBP-16-2021-M1-Max-02", kind: "laptop" },
		})
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await link.start()
		const record = () => relay?.stores.get("chats")?.get("chat-0001")?.value
		await waitFor(() => record() !== undefined)
		expect(record()).toEqual({
			name: "My chat",
			working: false,
			computer: { name: "MBP-16-2021-M1-Max-02", kind: "laptop" },
		})
		link.stop()
	})

	it("rewrites a chat's record when the link is opened again with another name or icon", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
		const record = () => relay?.stores.get("chats")?.get("chat-0001")?.value as { computer?: unknown } | undefined
		const open = async (computer: { name: string; kind: "laptop" | "desktop" }) => {
			const link = new RelayLink({ url: relay!.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50, computer })
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			return link
		}
		const first = await open({ name: "Laptop", kind: "laptop" })
		await waitFor(() => record() !== undefined)
		first.stop()
		const second = await open({ name: "Studio", kind: "desktop" })
		await waitFor(() => JSON.stringify(record()?.computer) === JSON.stringify({ name: "Studio", kind: "desktop" }))
		expect(record()?.computer).toEqual({ name: "Studio", kind: "desktop" })
		second.stop()
	})

	describe("a new chat asked for from the page", () => {
		const WINDOW = "window-aaaa"
		const REQUEST = "new_0123456789abcdef01234567"
		const windowsStore = () => relay?.stores.get("windows")
		const requestsStore = () => {
			const stores = relay!.stores
			if (!stores.has("requests")) {
				stores.set("requests", new Map())
			}
			return stores.get("requests")!
		}

		it("lists its window in the windows store with its computer and folder, and takes the record away on stopping", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: WINDOW,
				folder: "/Users/me/projects/site",
				computer: { name: "Studio Laptop", kind: "laptop" },
			})
			await link.start()
			await waitFor(() => windowsStore()?.get(WINDOW) !== undefined)
			expect(windowsStore()?.get(WINDOW)?.value).toEqual({
				folder: "/Users/me/projects/site",
				computer: { name: "Studio Laptop", kind: "laptop" },
			})
			link.stop()
			await waitFor(() => windowsStore()?.get(WINDOW) === undefined)
			expect(windowsStore()?.has(WINDOW)).toBe(false)
		})

		it("lists no window without a window id, nor on a relay without a table", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await link.start()
			expect(windowsStore()?.size ?? 0).toBe(0)
			link.stop()
			await relay.close()
			relay = await startStubRelay({ protocol: 1 })
			const old = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: WINDOW,
			})
			await old.start()
			expect(windowsStore()?.size ?? 0).toBe(0)
			old.stop()
		})

		it("takes a request naming its window, removing it from the relay before handing it on, and leaves one naming another", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			requestsStore().set(REQUEST, { value: { window: WINDOW }, at: Math.floor(Date.now() / 1000) })
			requestsStore().set("new_ffffffffffffffffffffffff", {
				value: { window: "window-other" },
				at: Math.floor(Date.now() / 1000),
			})
			const taken: Array<{ id: string; stillOnRelay: boolean }> = []
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: WINDOW,
				onNewChatRequest: (id) => taken.push({ id, stillOnRelay: requestsStore().has(id) }),
			})
			await link.start()
			await waitFor(() => taken.length > 0)
			expect(taken).toEqual([{ id: REQUEST, stillOnRelay: false }])
			expect(requestsStore().has("new_ffffffffffffffffffffffff")).toBe(true)
			link.stop()
		})

		it("drops a request whose id is not of the form the page makes, without handing it on", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			requestsStore().set("not-a-new-chat", { value: { window: WINDOW }, at: Math.floor(Date.now() / 1000) })
			const taken: string[] = []
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: WINDOW,
				onNewChatRequest: (id) => taken.push(id),
			})
			await link.start()
			await waitFor(() => !requestsStore().has("not-a-new-chat"))
			expect(requestsStore().has("not-a-new-chat")).toBe(false)
			expect(taken).toEqual([])
			link.stop()
		})

		it("marks a new chat's record as waiting for its first message, and drops the mark when told", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			const record = () =>
				relay?.stores.get("chats")?.get(REQUEST)?.value as { pending?: boolean; window?: string } | undefined
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: WINDOW,
			})
			await link.start()
			await link.setChatPending(REQUEST, true)
			await link.claimChat(REQUEST)
			await link.setSharedChats([{ id: REQUEST, name: "New chat" }])
			await waitFor(() => record() !== undefined)
			expect(record()).toEqual({ name: "New chat", working: false, window: WINDOW, pending: true })
			await link.setChatPending(REQUEST, false)
			await waitFor(() => record()?.pending === undefined)
			expect(record()).toEqual({ name: "New chat", working: false, window: WINDOW })
			link.stop()
		})

		it("with new chats not allowed here, lists no window and takes no request naming it", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			requestsStore().set(REQUEST, { value: { window: WINDOW }, at: Math.floor(Date.now() / 1000) })
			const taken: string[] = []
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: WINDOW,
				newChatsAllowed: false,
				onNewChatRequest: (id) => taken.push(id),
			})
			await link.start()
			await new Promise((resolve) => setTimeout(resolve, 400))
			expect(windowsStore()?.has(WINDOW) ?? false).toBe(false)
			expect(taken).toEqual([])
			expect(requestsStore().has(REQUEST)).toBe(true)
			link.stop()
		})

		it("removes its window's record when new chats stop being allowed, and lists it again when they are", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: WINDOW,
				folder: "/Users/me/projects/site",
			})
			await link.start()
			await waitFor(() => windowsStore()?.get(WINDOW) !== undefined)
			link.setNewChatsAllowed(false)
			await waitFor(() => windowsStore()?.get(WINDOW) === undefined)
			expect(windowsStore()?.has(WINDOW)).toBe(false)
			link.setNewChatsAllowed(true)
			await waitFor(() => windowsStore()?.get(WINDOW) !== undefined)
			expect(windowsStore()?.get(WINDOW)?.value).toEqual({ folder: "/Users/me/projects/site" })
			link.stop()
		})
	})

	describe("which window owns a shared chat", () => {
		const tableRelay = (overrides: Parameters<typeof startStubRelay>[0] = {}) =>
			startStubRelay({ protocol: 1, abilities: ["table", "stores"], ...overrides })
		const record = (chatId = "chat-0001") => relay?.stores.get("chats")?.get(chatId)?.value as { window?: string } | undefined
		const polledChats = () => new Set((relay?.polled ?? []).flat())
		const otherWindowOwns = (chatId: string) =>
			(relay?.stores.get("chats") ?? relay?.stores.set("chats", new Map()).get("chats"))?.set(chatId, {
				value: { name: "Elsewhere", working: false, window: "other-window" },
				at: 1,
			})

		it("writes this window's id into the record of a chat this window holds, and no record for one it does not", async () => {
			relay = await tableRelay()
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: "window-a",
			})
			await link.setSharedChats([
				{ id: "chat-0001", name: "Mine" },
				{ id: "chat-0002", name: "Not claimed" },
			])
			await link.claimChat("chat-0001")
			await link.start()
			await waitFor(() => record() !== undefined)
			await waitFor(() => polledChats().has("chat-0001"))
			await new Promise((resolve) => setTimeout(resolve, 200))
			expect(record()).toEqual({ name: "Mine", working: false, window: "window-a" })
			// A window that does not hold a chat writes no record for it, and does not poll it.
			expect(record("chat-0002")).toBeUndefined()
			expect(polledChats().has("chat-0001")).toBe(true)
			expect(polledChats().has("chat-0002")).toBe(false)
			link.stop()
		})

		it("a claim writes this window's id into the record now, taking a chat another window had", async () => {
			relay = await tableRelay()
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: "window-a",
			})
			otherWindowOwns("chat-0001")
			await link.setSharedChats([{ id: "chat-0001", name: "Chat" }])
			await link.start()
			await new Promise((resolve) => setTimeout(resolve, 200))
			expect(record()?.window).toBe("other-window")
			await link.claimChat("chat-0001")
			expect(record()?.window).toBe("window-a")
			await waitFor(() => polledChats().has("chat-0001"))
			expect(polledChats().has("chat-0001")).toBe(true)
			link.stop()
		})

		it("polls only the chats it holds: not one whose record names another window, and not one with no record", async () => {
			relay = await tableRelay()
			otherWindowOwns("chat-0001")
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: "window-a",
			})
			await link.setSharedChats([
				{ id: "chat-0001", name: "Elsewhere" },
				{ id: "chat-0002", name: "No record" },
				{ id: "chat-0003", name: "Mine" },
			])
			await link.claimChat("chat-0003")
			await link.start()
			await waitFor(() => polledChats().has("chat-0003"))
			await new Promise((resolve) => setTimeout(resolve, 200))
			expect(polledChats().has("chat-0003")).toBe(true)
			expect(polledChats().has("chat-0002")).toBe(false)
			expect(polledChats().has("chat-0001")).toBe(false)
			expect(link.holds("chat-0003")).toBe(true)
			expect(link.holds("chat-0001")).toBe(false)
			// Its record is still the other window's.
			expect(record()?.window).toBe("other-window")
			link.stop()
		})

		it("claims a chat whose record names no window, then polls it", async () => {
			relay = await tableRelay()
			;(relay.stores.get("chats") ?? relay.stores.set("chats", new Map()).get("chats"))?.set("chat-0001", {
				value: { name: "Chat", working: false },
				at: 1,
			})
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: "window-a",
			})
			await link.setSharedChats([{ id: "chat-0001", name: "Chat" }])
			await link.start()
			await waitFor(() => polledChats().has("chat-0001"))
			expect(polledChats().has("chat-0001")).toBe(true)
			expect(record()?.window).toBe("window-a")
			link.stop()
		})

		it("holds a chat whose record names this window, with nothing remembered, as after a reload", async () => {
			relay = await tableRelay()
			;(relay.stores.get("chats") ?? relay.stores.set("chats", new Map()).get("chats"))?.set("chat-0001", {
				value: { name: "Chat", working: false, window: "window-a" },
				at: 1,
			})
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: "window-a",
			})
			await link.setSharedChats([{ id: "chat-0001", name: "Chat" }])
			await link.start()
			await waitFor(() => polledChats().has("chat-0001"))
			expect(polledChats().has("chat-0001")).toBe(true)
			link.stop()
		})

		it("lets a chat go when its record comes to name another window", async () => {
			relay = await tableRelay()
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: "window-a",
			})
			await link.setSharedChats([{ id: "chat-0001", name: "Chat" }])
			await link.claimChat("chat-0001")
			await link.start()
			await waitFor(() => polledChats().has("chat-0001"))
			otherWindowOwns("chat-0001")
			await waitFor(() => !link.holds("chat-0001"))
			relay.polled.length = 0
			await new Promise((resolve) => setTimeout(resolve, 300))
			expect(polledChats().has("chat-0001")).toBe(false)
			expect(record()?.window).toBe("other-window")
			link.stop()
		})

		it("polls only what it already holds, and says so, when the records cannot be read", async () => {
			relay = await tableRelay({ failChatsRead: true })
			otherWindowOwns("chat-0001")
			const { Logger } = await import("@/shared/services/Logger")
			const warn = vi.spyOn(Logger, "warn").mockImplementation(() => {})
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: "window-a",
			})
			await link.setSharedChats([
				{ id: "chat-0001", name: "Elsewhere" },
				{ id: "chat-0002", name: "Mine" },
			])
			await link.claimChat("chat-0002")
			await link.start()
			await waitFor(() => polledChats().has("chat-0002"))
			await new Promise((resolve) => setTimeout(resolve, 200))
			expect(polledChats().has("chat-0002")).toBe(true)
			expect(polledChats().has("chat-0001")).toBe(false)
			expect(warn.mock.calls.some(([line]) => String(line).includes("only the chats this window already holds"))).toBe(true)
			link.stop()
			warn.mockRestore()
		})

		it("without a window id, polls every shared chat, as a host with no windows does", async () => {
			relay = await tableRelay()
			const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await link.setSharedChats([{ id: "chat-0001", name: "Chat" }])
			await link.start()
			await waitFor(() => polledChats().has("chat-0001"))
			expect(polledChats().has("chat-0001")).toBe(true)
			link.stop()
		})

		it("on a relay without a table, polls only the chats claimed in this window, and writes no record", async () => {
			relay = await startStubRelay({ protocol: 1 })
			otherWindowOwns("chat-0001")
			const link = new RelayLink({
				url: relay.url,
				key: KEY,
				extensionVersion: VERSION,
				pollIntervalMs: 50,
				windowId: "window-a",
			})
			await link.setSharedChats([
				{ id: "chat-0001", name: "Chat" },
				{ id: "chat-0002", name: "Not opened here" },
			])
			await link.claimChat("chat-0001")
			await link.start()
			await waitFor(() => polledChats().has("chat-0001"))
			await new Promise((resolve) => setTimeout(resolve, 200))
			expect(polledChats().has("chat-0001")).toBe(true)
			expect(polledChats().has("chat-0002")).toBe(false)
			// Nothing was written to the chats store: the record is still what it was.
			expect((relay.stores.get("chats")?.get("chat-0001")?.value as { name?: string })?.name).toBe("Elsewhere")
			link.stop()
		})
	})

	it("puts its stores in the relay's table on connecting, keeping the settings already there", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
		relay.table.held = { settings: { pairAttempts: 20 }, stores: {} }
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		expect(relay.table.sent).toHaveLength(1)
		expect(relay.table.held.settings).toEqual({ pairAttempts: 5, pairLockSeconds: 3600 })
		expect(relay.table.held.stores).toEqual({
			chats: { shape: "records", read: "right:read", write: "key", seconds: 86400, max: 1000 },
			presence: { shape: "records", read: "key", write: "owner", seconds: 600, max: 1000 },
			windows: { shape: "records", read: "right:read", write: "key", seconds: 180, max: 1000 },
			requests: { shape: "records", read: "key", write: "right:send", seconds: 120, max: 50 },
			notices: { shape: "stream", read: "right:read", write: "key", seconds: 3600, max: 200 },
			push: { shape: "records", read: "key", write: "owner", seconds: 31536000, max: 1000 },
			keys: { shape: "records", read: "key", write: "owner", seconds: 31536000, max: 1000 },
			proofs: { shape: "records", read: "owner", write: "key", seconds: 600, max: 1000 },
			"page-log": { shape: "records", read: "key", write: "owner", seconds: 2592000, max: 1000 },
			"pairing-open": { shape: "value", read: "key", write: "key", seconds: 3600, max: 1000 },
			"page-log-seen": { shape: "value", read: "key", write: "key", seconds: 31536000, max: 100000 },
			trusted: { shape: "records", read: "key", write: "key", seconds: 31536000, max: 1000 },
			"trusted-started": { shape: "value", read: "key", write: "key", seconds: 31536000, max: 1000 },
		})
		link.stop()
		// A relay already holding these stores is not sent the table again.
		const again = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await again.start()
		expect(relay.table.sent).toHaveLength(1)
		again.stop()
	})

	it("sends no table to a relay without one, and lists its devices as it always did", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["devices"] })
		relay.devices.push({ id: "a1b2c3d4e5f60708", name: "iPhone", createdAt: 1, lastUsedAt: 100 })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		expect(relay.table.sent).toHaveLength(0)
		expect(await link.listDevices()).toEqual([
			{ id: "a1b2c3d4e5f60708", name: "iPhone", createdAt: 1, lastUsedAt: 100, lastSeenAt: 100 },
		])
		link.stop()
	})

	it("takes when each device was last heard from out of the relay's presence store", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores", "devices"] })
		relay.devices.push(
			{ id: "a1b2c3d4e5f60708", name: "iPhone", createdAt: 1, lastUsedAt: 100 },
			{ id: "b1b2c3d4e5f60708", name: "iPad", createdAt: 1, lastUsedAt: 200 },
		)
		relay.stores.set("presence", new Map([["a1b2c3d4e5f60708", { value: {}, at: 5000 }]]))
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.start()
		const listed = await link.listDevices()
		expect(listed.map((device) => [device.name, device.lastSeenAt])).toEqual([
			["iPhone", 5000],
			["iPad", 200],
		])
		link.stop()
	})

	it("sends the whole page to a relay that serves it whole, and the code alone to one that does not", async () => {
		relay = await startStubRelay({ version: "4.1.20", protocol: 1, displayVersion: "4.1.20", abilities: ["page"] })
		const whole = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await whole.start()
		expect(relay.displays).toHaveLength(1)
		expect(relay.displays[0].whole).toBe(true)
		expect(relay.displays[0].html.startsWith("<!doctype html>")).toBe(true)
		expect(relay.displays[0].html.endsWith("</body></html>")).toBe(true)
		expect(relay.displays[0].html).toContain('<div class="brand">')
		expect(relay.displays[0].html).toContain(`"${VERSION}"`)
		whole.stop()
		await relay.close()

		relay = await startStubRelay({ version: "4.1.20", protocol: 1, displayVersion: "4.1.20" })
		const alone = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await alone.start()
		expect(relay.displays).toHaveLength(1)
		expect(relay.displays[0].whole).toBeUndefined()
		expect(relay.displays[0].html.startsWith("<!doctype html>")).toBe(false)
		alone.stop()
	})

	it("delivers what a paired device sent to the chat it was sent to", async () => {
		relay = await startStubRelay()
		const received: Array<{ chatId: string; event: RelayEvent }> = []
		const link = new RelayLink({
			url: relay.url,
			key: KEY,
			extensionVersion: VERSION,
			pollIntervalMs: 40,
			onChatEvent: (chatId, event) => received.push({ chatId, event }),
		})
		await link.setSharedChats([
			{ id: "chat-0001", name: "First" },
			{ id: "chat-0002", name: "Second" },
		])
		await link.start()
		relay.deviceSends("chat-0002", { kind: "message", payload: { text: "from the phone" }, sentAt: Date.now() })
		await waitFor(() => received.length > 0)
		expect(received).toHaveLength(1)
		expect(received[0].chatId).toBe("chat-0002")
		expect((received[0].event.payload as { text: string }).text).toBe("from the phone")
		link.stop()
	})

	it("reports a chat the relay could not save, keeps the other chats flowing, and delivers it once the save works", async () => {
		relay = await startStubRelay()
		const received: Array<{ chatId: string; text: string }> = []
		const link = new RelayLink({
			url: relay.url,
			key: KEY,
			extensionVersion: VERSION,
			pollIntervalMs: 40,
			onChatEvent: (chatId, event) => received.push({ chatId, text: (event.payload as { text: string }).text }),
		})
		await link.setSharedChats([
			{ id: "chat-0001", name: "First" },
			{ id: "chat-0002", name: "Second" },
		])
		await link.start()
		relay.cannotSave.add("chat-0002")
		relay.deviceSends("chat-0001", { kind: "message", payload: { text: "to the first" }, sentAt: Date.now() })
		relay.deviceSends("chat-0002", { kind: "message", payload: { text: "to the second" }, sentAt: Date.now() })
		await waitFor(() => received.length > 0 && link.currentStatus().error === RELAY_CANNOT_SAVE)
		expect(link.currentStatus().state).toBe("connected")
		expect(link.currentStatus().error).toBe(RELAY_CANNOT_SAVE)
		expect(received).toEqual([{ chatId: "chat-0001", text: "to the first" }])

		relay.cannotSave.delete("chat-0002")
		await waitFor(() => received.length > 1 && link.currentStatus().error === "")
		await new Promise((resolve) => setTimeout(resolve, 150))
		expect(link.currentStatus().error).toBe("")
		expect(received).toEqual([
			{ chatId: "chat-0001", text: "to the first" },
			{ chatId: "chat-0002", text: "to the second" },
		])
		link.stop()
	})

	it("backs off on a failing relay instead of hammering it at the poll interval", async () => {
		relay = await startStubRelay({ failPoll: true })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 30 })
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await link.start()
		await waitFor(() => link.currentStatus().consecutiveFailures >= 2, 2000)
		const status = link.currentStatus()
		expect(status.state).toBe("failed")
		expect(status.consecutiveFailures).toBeGreaterThanOrEqual(2)
		expect(status.nextPollInMs).toBeGreaterThan(30)
		expect(status.error).toContain("relay_poll_500")
		link.stop()
	})

	it("keeps trying after its fifth failure in a row, and connects again when the relay answers", async () => {
		const failing = { failPoll: true }
		relay = await startStubRelay(failing)
		const link = new RelayLink({
			url: relay.url,
			key: KEY,
			extensionVersion: VERSION,
			pollIntervalMs: 10,
			backoffCeilingMs: 40,
		})
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await link.start()
		await waitFor(() => link.currentStatus().consecutiveFailures >= 5, 3000)
		failing.failPoll = false
		await waitFor(() => link.currentStatus().state === "connected", 3000)
		expect(link.currentStatus().consecutiveFailures).toBe(0)
		expect(link.currentStatus().error).toBe("")
		link.stop()
	})

	it("past its fifth failure waits no longer than the ceiling between tries, and asks the relay's self-check only once", async () => {
		relay = await startStubRelay({
			failPoll: true,
			protocol: 1,
			abilities: ["check"],
			check: { writes: true, locks: true, files: [], failures: [] },
		})
		const link = new RelayLink({
			url: relay.url,
			key: KEY,
			extensionVersion: VERSION,
			pollIntervalMs: 10,
			backoffCeilingMs: 40,
		})
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await link.start()
		await waitFor(() => link.currentStatus().consecutiveFailures >= 8, 3000)
		const status = link.currentStatus()
		expect(status.state).toBe("failed")
		expect(status.nextPollInMs).toBeLessThanOrEqual(40 + 250)
		expect(status.error).toContain("relay_poll_500")
		expect(status.error).not.toContain("gave up")
		expect(relay.checkReads.count).toBe(1)
		link.stop()
	})

	it("asks a failing relay to check itself once for the failure, and shows what it found", async () => {
		relay = await startStubRelay({
			failPoll: true,
			protocol: 1,
			abilities: ["check"],
			check: { writes: false, locks: true, files: [], failures: [] },
		})
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 30 })
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await link.start()
		await waitFor(() => link.currentStatus().consecutiveFailures >= 3, 3000)
		await waitFor(() => link.currentStatus().checkFinding !== "")
		expect(link.currentStatus().checkFinding).toBe("The relay's own check: it cannot write to its data folder.")
		expect(relay.checkReads.count).toBe(1)
		link.stop()
	})

	describe("watching the relay's check while the link is up", () => {
		const watchLog = async () => {
			const { Logger } = await import("@/shared/services/Logger")
			const warn = vi.spyOn(Logger, "warn").mockImplementation(() => {})
			const info = vi.spyOn(Logger, "record").mockImplementation(() => {})
			return {
				warn,
				info,
				text: () => [...warn.mock.calls, ...info.mock.calls].map(([line]) => String(line)),
				restore: () => {
					warn.mockRestore()
					info.mockRestore()
				},
			}
		}
		const quiet = (extra: Partial<RelaySelfCheck> = {}): RelaySelfCheck => ({
			writes: true,
			locks: true,
			files: [],
			failures: [],
			...extra,
		})
		const watched = (url: string, extra: Partial<ConstructorParameters<typeof RelayLink>[0]> = {}) =>
			new RelayLink({ url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 30, watchMs: 60, ...extra })

		it("asks for the check once a minute while the link is up, and not faster", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["check"], check: quiet() })
			const stub = relay
			const link = new RelayLink({ url: stub.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 20 })
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			await waitFor(() => stub.checkReads.count >= 1)
			await new Promise((resolve) => setTimeout(resolve, 300))
			expect(stub.checkReads.count).toBe(1)
			link.stop()
			const fast = watched(stub.url)
			await fast.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await fast.start()
			const before = stub.checkReads.count
			await waitFor(() => stub.checkReads.count >= before + 3)
			expect(stub.checkReads.count).toBeGreaterThanOrEqual(before + 3)
			fast.stop()
		})

		it("logs nothing for the first reading, and a warning with the time when pair-attempts.json moves, kept as a popover note until cleared", async () => {
			relay = await startStubRelay({
				protocol: 1,
				abilities: ["check"],
				check: quiet({ files: [{ name: "pair-attempts.json", size: 10, changedAt: 1_800_000_000 }] }),
			})
			const stub = relay
			const log = await watchLog()
			const link = watched(stub.url)
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			await waitFor(() => stub.checkReads.count >= 3)
			expect(log.text().some((line) => line.includes("wrong pair code"))).toBe(false)
			expect(link.currentStatus().notes).toBe("")
			stub.setCheck(quiet({ files: [{ name: "pair-attempts.json", size: 20, changedAt: 1_800_000_100 }] }))
			await waitFor(() => link.currentStatus().notes !== "")
			const when = new Date(1_800_000_100 * 1000).toLocaleString("en-US", {
				month: "short",
				day: "numeric",
				hour: "numeric",
				minute: "2-digit",
			})
			expect(link.currentStatus().notes).toBe(`A wrong pair code was sent to the relay at ${when}.`)
			const warned = log.warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("wrong pair code"))
			expect(warned).toHaveLength(1)
			expect(warned[0]).toContain(when)
			// The same change time is not reported again, and the note outlasts later polls.
			await new Promise((resolve) => setTimeout(resolve, 300))
			expect(log.warn.mock.calls.filter(([line]) => String(line).includes("wrong pair code"))).toHaveLength(1)
			expect(link.currentStatus().notes).toBe(`A wrong pair code was sent to the relay at ${when}.`)
			// The note is not put on the self-check's line.
			expect(link.currentStatus().checkFinding).toBe("")
			// Cleared, it stays cleared through later polls, and the clearing is in the log.
			link.clearNotes()
			expect(link.currentStatus().notes).toBe("")
			await new Promise((resolve) => setTimeout(resolve, 300))
			expect(link.currentStatus().notes).toBe("")
			expect(log.info.mock.calls.some(([line]) => String(line).includes("the popover's notes were cleared"))).toBe(true)
			// A new wrong code is noted again.
			stub.setCheck(quiet({ files: [{ name: "pair-attempts.json", size: 30, changedAt: 1_800_000_200 }] }))
			await waitFor(() => link.currentStatus().notes !== "")
			link.stop()
			log.restore()
		})

		it("logs each failure it has not seen before, once", async () => {
			relay = await startStubRelay({
				protocol: 1,
				abilities: ["check"],
				check: quiet({ failures: [{ at: 1_800_000_000, route: "poll", error: "old failure" }] }),
			})
			const stub = relay
			const log = await watchLog()
			const link = watched(stub.url)
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			await waitFor(() => stub.checkReads.count >= 3)
			expect(log.text().some((line) => line.includes("old failure"))).toBe(false)
			stub.setCheck(
				quiet({
					failures: [
						{ at: 1_800_000_000, route: "poll", error: "old failure" },
						{ at: 1_800_000_050, route: "session/outbound", error: "disk full" },
					],
				}),
			)
			await waitFor(() => log.text().some((line) => line.includes("disk full")))
			const reads = stub.checkReads.count
			await waitFor(() => stub.checkReads.count >= reads + 3)
			expect(log.text().filter((line) => line.includes("disk full"))).toHaveLength(1)
			expect(log.text().filter((line) => line.includes("old failure"))).toHaveLength(0)
			expect(log.text().find((line) => line.includes("disk full"))).toContain("(session/outbound)")
			link.stop()
			log.restore()
		})

		it("names each device that appeared or went when devices.json moves, and none at the baseline", async () => {
			relay = await startStubRelay({
				protocol: 1,
				abilities: ["check", "devices"],
				check: quiet({ files: [{ name: "devices.json", size: 10, changedAt: 100 }] }),
			})
			const stub = relay
			stub.devices.push({ id: "a1b2c3d4e5f60708", name: "iPhone", createdAt: 1, lastUsedAt: 1 })
			const log = await watchLog()
			const link = watched(stub.url)
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			await waitFor(() => stub.checkReads.count >= 3)
			expect(log.text().some((line) => line.includes("iPhone"))).toBe(false)
			stub.devices.push({ id: "b1b2c3d4e5f60708", name: "iPad", createdAt: 1, lastUsedAt: 1 })
			stub.setCheck(quiet({ files: [{ name: "devices.json", size: 20, changedAt: 200 }] }))
			await waitFor(() => log.text().some((line) => line.includes('"iPad" appeared')))
			stub.devices.splice(0, 1)
			stub.setCheck(quiet({ files: [{ name: "devices.json", size: 15, changedAt: 300 }] }))
			await waitFor(() => log.text().some((line) => line.includes('"iPhone" went')))
			expect(log.text().filter((line) => line.includes("iPad"))).toHaveLength(1)
			expect(log.text().filter((line) => line.includes("iPhone"))).toHaveLength(1)
			link.stop()
			log.restore()
		})

		it("does not report a device change this extension made itself", async () => {
			relay = await startStubRelay({
				protocol: 1,
				abilities: ["check", "devices"],
				check: quiet({ files: [{ name: "devices.json", size: 10, changedAt: 100 }] }),
			})
			const stub = relay
			stub.devices.push({ id: "a1b2c3d4e5f60708", name: "iPhone", createdAt: 1, lastUsedAt: 1 })
			const log = await watchLog()
			const link = watched(stub.url)
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			await waitFor(() => stub.checkReads.count >= 3)
			stub.devices.splice(0, 1)
			stub.setCheck(quiet({ files: [{ name: "devices.json", size: 5, changedAt: 200 }] }))
			await link.removeDevice("a1b2c3d4e5f60708")
			const reads = stub.checkReads.count
			await waitFor(() => stub.checkReads.count >= reads + 3)
			expect(log.text().some((line) => line.includes("iPhone"))).toBe(false)
			link.stop()
			log.restore()
		})

		it("sends the table's pair settings alongside the settings already there, and only when they differ", async () => {
			relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
			const stub = relay
			stub.table.held = { settings: { other: "kept", pairAttempts: 20 }, stores: {} }
			const link = new RelayLink({ url: stub.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
			await link.start()
			expect(stub.table.held.settings).toEqual({ other: "kept", pairAttempts: 5, pairLockSeconds: 3600 })
			link.stop()
			const stores = stub.table.held.stores
			stub.table.held = { settings: { pairAttempts: 5, pairLockSeconds: 3600 }, stores }
			const sentBefore = stub.table.sent.length
			const again = new RelayLink({ url: stub.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
			await again.start()
			expect(stub.table.sent).toHaveLength(sentBefore)
			again.stop()
		})
	})

	it("never asks a relay that cannot check itself", async () => {
		relay = await startStubRelay({ failPoll: true, protocol: 1, abilities: [] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 30 })
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await link.start()
		await waitFor(() => link.currentStatus().consecutiveFailures >= 2, 2000)
		await new Promise((resolve) => setTimeout(resolve, 100))
		expect(relay.checkReads.count).toBe(0)
		expect(link.currentStatus().checkFinding).toBe("")
		link.stop()
	})

	it("checks a relay that reports it cannot save, and clears the finding once it saves again", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["check"] })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 40 })
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await link.start()
		relay.cannotSave.add("chat-0001")
		await waitFor(() => link.currentStatus().checkFinding !== "")
		expect(link.currentStatus().error).toBe(RELAY_CANNOT_SAVE)
		expect(link.currentStatus().checkFinding).toBe("The relay's own check found no problem.")
		await new Promise((resolve) => setTimeout(resolve, 200))
		// The self-check for the problem, and the first reading of the once-a-minute watch.
		expect(relay.checkReads.count).toBe(2)
		relay.cannotSave.delete("chat-0001")
		await waitFor(() => link.currentStatus().error === "" && link.currentStatus().checkFinding === "")
		expect(link.currentStatus().checkFinding).toBe("")
		link.stop()
	})

	it("checks a relay that could not take the chat display code, and keeps the finding while that stands", async () => {
		relay = await startStubRelay({
			version: "4.1.20",
			protocol: 1,
			displayVersion: "4.1.20",
			abilities: ["check"],
			failDisplay: true,
			check: { writes: false, locks: false, files: [], failures: [] },
		})
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 40 })
		await link.start()
		await waitFor(() => link.currentStatus().checkFinding !== "")
		expect(link.currentStatus().noticeKind).toBe("update-failed")
		expect(link.currentStatus().checkFinding).toBe(
			"The relay's own check: it cannot write to its data folder or lock its files.",
		)
		// The first poll reads the check for the once-a-minute watch; it starts up to 289 ms after the
		// link connects (the poll interval plus its jitter), so it is waited for, not timed.
		await waitFor(() => relay!.checkReads.count >= 2)
		await new Promise((resolve) => setTimeout(resolve, 100))
		expect(link.currentStatus().checkFinding).not.toBe("")
		// The self-check for the problem, and the first reading of the once-a-minute watch.
		expect(relay.checkReads.count).toBe(2)
		link.stop()
	})

	it("puts the self-check's findings in plain words", () => {
		expect(selfCheckFinding({ writes: true, locks: true, failures: [] })).toBe("The relay's own check found no problem.")
		expect(selfCheckFinding({ writes: false, locks: false })).toBe(
			"The relay's own check: it cannot write to its data folder or lock its files.",
		)
		expect(selfCheckFinding({ writes: true, locks: false })).toBe("The relay's own check: it cannot lock its data files.")
		const at = Math.floor(new Date(2026, 10, 30, 5, 31).getTime() / 1000)
		const when = new Date(at * 1000).toLocaleString("en-US", {
			month: "short",
			day: "numeric",
			hour: "numeric",
			minute: "2-digit",
		})
		expect(
			selfCheckFinding({
				writes: true,
				locks: true,
				failures: [
					{ at: at - 60, route: "/poll", error: "relay_save_failed" },
					{ at, route: "/session/x/outbound", error: "relay_save_failed" },
				],
			}),
		).toBe(`The relay's own check: it recorded 2 failures, the last on ${when}: relay_save_failed (/session/x/outbound).`)
	})

	it("names the host and records the last attempt once the relay cannot be reached", async () => {
		const link = new RelayLink({ url: "http://127.0.0.1:1/relay", key: KEY, extensionVersion: VERSION, pollIntervalMs: 20 })
		const status = await link.start()
		expect(status.state).toBe("failed")
		expect(status.host).toBe("127.0.0.1:1")
		expect(status.lastAttemptAt).toBeGreaterThan(0)
		link.stop()
		expect(link.currentStatus().state).toBe("idle")
	})

	it("reaches a relay installed in a subfolder through that folder's own index.php", async () => {
		relay = await startStubRelay()
		const link = new RelayLink({
			url: `${relay.url}/installed-here`,
			key: KEY,
			extensionVersion: VERSION,
			pollIntervalMs: 50,
		})
		const status = await link.start()
		expect(status.state).toBe("connected")
		expect(relay.paths).toContain("/relay/installed-here/index.php")
		link.stop()
	})

	it("refuses to connect to a relay whose data directory is readable over the web", async () => {
		relay = await startStubRelay({ exposeData: true })
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		const status = await link.start()
		expect(status.state).toBe("failed")
		expect(status.error).toContain("relay_exposed")
		// Registration never happens: an exposed relay is not connected, half-working or otherwise.
		expect(relay.chats.size).toBe(0)
		link.stop()
	})

	it("connects when the data probe comes back 403", async () => {
		relay = await startStubRelay()
		const link = new RelayLink({ url: relay.url, key: KEY, extensionVersion: VERSION, pollIntervalMs: 50 })
		const status = await link.start()
		expect(status.state).toBe("connected")
		link.stop()
	})
})

describe("RelayLink polling interval", () => {
	const routes: string[] = []

	beforeEach(() => {
		routes.length = 0
		vi.useFakeTimers()
		vi.spyOn(Math, "random").mockReturnValue(0)
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: string | URL) => {
				const url = new URL(String(input))
				const route = url.searchParams.get("route") ?? url.pathname
				routes.push(route)
				if (url.pathname.endsWith("/data/config.json")) {
					return new Response("", { status: 403 })
				}
				const body =
					route === "health" ? { ok: true, version: VERSION, protocol: RELAY_PROTOCOL, displayVersion: VERSION } : {}
				return new Response(JSON.stringify(route === "poll" ? { sessions: {} } : body), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})
			}),
		)
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	})

	const healthChecks = () => routes.filter((route) => route === "health").length

	it("waits about 30 seconds between polls while no chat is shared", async () => {
		const link = new RelayLink({
			url: "https://relay.example.com/relay",
			key: KEY,
			extensionVersion: VERSION,
			autoUpdate: false,
		})
		await link.start()
		const afterStart = healthChecks()
		// The first poll follows the usual interval; it is the next one that waits.
		await vi.advanceTimersByTimeAsync(1_500)
		const afterFirstPoll = healthChecks()
		expect(afterFirstPoll).toBeGreaterThan(afterStart)
		await vi.advanceTimersByTimeAsync(29_000)
		expect(healthChecks()).toBe(afterFirstPoll)
		await vi.advanceTimersByTimeAsync(1_000)
		expect(healthChecks()).toBeGreaterThan(afterFirstPoll)
		link.stop()
	})

	it("polls promptly again as soon as a chat is shared, and keeps the usual interval while one is", async () => {
		const link = new RelayLink({
			url: "https://relay.example.com/relay",
			key: KEY,
			extensionVersion: VERSION,
			autoUpdate: false,
		})
		await link.start()
		await vi.advanceTimersByTimeAsync(1_500)
		const pollsBefore = routes.filter((route) => route === "poll").length
		expect(pollsBefore).toBe(0)

		await link.setSharedChats([{ id: "chat-0001", name: "My chat" }])
		await vi.advanceTimersByTimeAsync(1_500)
		expect(routes.filter((route) => route === "poll").length).toBe(1)

		await vi.advanceTimersByTimeAsync(3_000)
		expect(routes.filter((route) => route === "poll").length).toBe(3)

		// Un-sharing the last chat puts the long interval back after the next poll.
		await link.setSharedChats([])
		await vi.advanceTimersByTimeAsync(1_500)
		const afterUnshare = routes.length
		await vi.advanceTimersByTimeAsync(29_000)
		expect(routes.length).toBe(afterUnshare)
		link.stop()
	})

	it("registers a newly shared chat with the relay before setSharedChats returns, not at the next poll", async () => {
		const link = new RelayLink({
			url: "https://relay.example.com/relay",
			key: KEY,
			extensionVersion: VERSION,
			autoUpdate: false,
		})
		await link.start()
		await vi.advanceTimersByTimeAsync(1_500)
		routes.length = 0
		// No timer is advanced: the registration must already have been sent when the call returns.
		await link.setSharedChats([{ id: "chat-0002", name: "Shared again" }])
		expect(routes).toContain("session")
		// And the next poll does not register it a second time.
		const registrations = routes.filter((route) => route === "session").length
		await vi.advanceTimersByTimeAsync(1_500)
		expect(routes.filter((route) => route === "session").length).toBe(registrations)
		link.stop()
	})
})

/**
 * A Relay URL pointing at the wrong place does not answer with a verification page; it answers with
 * whatever is at that address — a 404 page, a login redirect, another site entirely. The failure names
 * the address that was asked and what came back, so the field with the typo in it is the one the person
 * looks at, rather than a cause nothing checked.
 */
describe("an address that is not the relay", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	/** Answers every relay route with one status and one content type, as a wrong address does. */
	const answerWith = (status: number, contentType: string, body: string) => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: string | URL) => {
				const url = new URL(String(input))
				if (url.pathname.endsWith("/data/config.json")) {
					return new Response("", { status: 403 })
				}
				return new Response(body, { status, headers: { "Content-Type": contentType } })
			}),
		)
	}

	it("names the address, the status and what came back, instead of claiming a verification page", async () => {
		answerWith(404, "text/html; charset=UTF-8", "<html><body>Not found</body></html>")
		const link = new RelayLink({
			url: "https://relay.example.com/wrong-folder",
			key: KEY,
			extensionVersion: VERSION,
			autoUpdate: false,
		})
		const status = await link.start()
		expect(status.state).toBe("failed")
		// What was actually observed, including the address that answered — that is what shows the typo.
		expect(status.error).toContain("relay_not_json")
		expect(status.error).toContain("https://relay.example.com/wrong-folder/index.php?route=health")
		expect(status.error).toContain("404")
		expect(status.error).toContain("text/html")
		// And not the cause this never checked, which sent a search for host bot protection after a typo.
		expect(status.error).not.toContain("the host answered with a verification page instead of the relay")
		link.stop()
	})

	it("still connects when the relay answers in JSON", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: string | URL) => {
				const url = new URL(String(input))
				if (url.pathname.endsWith("/data/config.json")) {
					return new Response("", { status: 403 })
				}
				const route = url.searchParams.get("route") ?? ""
				const body =
					route === "health"
						? { ok: true, installed: true, version: VERSION, protocol: RELAY_PROTOCOL, displayVersion: VERSION }
						: {}
				return new Response(JSON.stringify(body), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})
			}),
		)
		const link = new RelayLink({
			url: "https://relay.example.com/relay",
			key: KEY,
			extensionVersion: VERSION,
			autoUpdate: false,
		})
		const status = await link.start()
		expect(status.state).toBe("connected")
		link.stop()
	})
})

describe("RelayLink the chat's second queue, for what the phone sends", () => {
	let relay: Awaited<ReturnType<typeof startStubRelay>> | undefined
	afterEach(async () => {
		await relay?.close()
		relay = undefined
	})
	const record = (chatId = "chat-0001") => relay?.stores.get("chats")?.get(chatId)?.value as { window?: string } | undefined
	const polledIds = () => new Set((relay?.polled ?? []).flat())
	const waitFor = async (condition: () => boolean, ms = 3000) => {
		const deadline = Date.now() + ms
		while (!condition() && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 30))
		}
		return condition()
	}
	const link = (received: Array<{ chatId: string; kind: string; queue?: string }>) =>
		new RelayLink({
			url: relay!.url,
			key: KEY,
			extensionVersion: VERSION,
			pollIntervalMs: 50,
			windowId: "window-a",
			onChatEvent: (chatId, event, queue) => received.push({ chatId, kind: event.kind, queue }),
		})

	it("registers a second queue for a chat it holds, polls it, and passes on what the phone sends there as that chat's", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
		const received: Array<{ chatId: string; kind: string; queue?: string }> = []
		const a = link(received)
		await a.setSharedChats([{ id: "chat-0001", name: "Mine" }])
		await a.claimChat("chat-0001")
		await a.start()
		expect(await waitFor(() => relay!.chats.has("chat-0001-phone"))).toBe(true)
		expect(await waitFor(() => polledIds().has("chat-0001-phone"))).toBe(true)
		relay.deviceSends("chat-0001-phone", { kind: "effort", payload: { effort: "high" }, sentAt: Date.now() })
		relay.deviceSends("chat-0001", { kind: "sync", payload: {}, sentAt: Date.now() })
		expect(await waitFor(() => received.length === 2)).toBe(true)
		expect(received).toContainEqual({ chatId: "chat-0001", kind: "effort", queue: "second" })
		expect(received).toContainEqual({ chatId: "chat-0001", kind: "sync", queue: "own" })
		// The relay's list of chats is not where a chat's second queue is named as a chat.
		expect([...relay.chats.keys()].filter((id) => id.endsWith("-phone"))).toEqual(["chat-0001-phone"])
		a.stop()
	})

	it("neither registers nor polls the second queue of a chat another window holds", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
		const chats = relay.stores.get("chats") ?? relay.stores.set("chats", new Map()).get("chats")!
		chats.set("chat-0002", { value: { name: "Elsewhere", working: false, window: "other-window" }, at: 1 })
		const a = link([])
		await a.setSharedChats([
			{ id: "chat-0001", name: "Mine" },
			{ id: "chat-0002", name: "Elsewhere" },
		])
		await a.claimChat("chat-0001")
		await a.start()
		expect(await waitFor(() => polledIds().has("chat-0001-phone"))).toBe(true)
		await new Promise((resolve) => setTimeout(resolve, 300))
		expect(relay.chats.has("chat-0002-phone")).toBe(false)
		expect(polledIds().has("chat-0002-phone")).toBe(false)
		a.stop()
	})

	it("registers the second queue again when the relay has forgotten it", async () => {
		relay = await startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
		const a = link([])
		await a.setSharedChats([{ id: "chat-0001", name: "Mine" }])
		await a.claimChat("chat-0001")
		await a.start()
		expect(await waitFor(() => relay!.chats.has("chat-0001-phone"))).toBe(true)
		relay.chats.delete("chat-0001-phone")
		expect(await waitFor(() => relay!.chats.has("chat-0001-phone"))).toBe(true)
		a.stop()
	})

	it("writes the chat's record again, naming this window, when its claim is renewed", async () => {
		relay = await tableRelayFor()
		const a = link([])
		await a.setSharedChats([{ id: "chat-0001", name: "Mine" }])
		await a.claimChat("chat-0001")
		await a.start()
		expect(await waitFor(() => record()?.window === "window-a")).toBe(true)
		// The record drifts while this window still holds the chat in its own memory.
		relay.stores.get("chats")!.set("chat-0001", { value: { name: "Mine", working: false, window: "gone-window" }, at: 2 })
		await a.renewClaim("chat-0001")
		expect(record()?.window).toBe("window-a")
		a.stop()
	})

	async function tableRelayFor() {
		return startStubRelay({ protocol: 1, abilities: ["table", "stores"] })
	}
})
