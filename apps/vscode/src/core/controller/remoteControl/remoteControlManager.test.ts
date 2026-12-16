import { strict as assert } from "node:assert"
import { randomBytes } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, it, vi } from "vitest"
import { ExtensionRegistryInfo } from "@/registry"

const { store, hub, relay } = vi.hoisted(() => ({
	store: { enabled: false, shared: [] as string[] },
	// Remote Control starts no hub: any call to start one is counted, and every test expects none.
	hub: { starts: 0 },
	relay: { url: "", key: "", pollIntervalMs: 1500, computerName: "", computerIcon: "auto" },
}))

vi.mock("@cline/core", () => ({
	readRemoteControlEnabledGlobally: () => store.enabled,
	setRemoteControlEnabledGlobally: (value: boolean) => {
		store.enabled = value
	},
	readRelaySettingsGlobally: () => ({ ...relay }),
	// No key pair is ever kept here, so these tests push no notice to a phone.
	readRelayPushKeysGlobally: () => undefined,
	setRelayPushKeysGlobally: () => {},
	readRemoteSharedChatsGlobally: () => [...store.shared],
	setRemoteChatSharedGlobally: (chatId: string, shared: boolean) => {
		store.shared = store.shared.filter((id) => id !== chatId)
		if (shared) {
			store.shared.push(chatId)
		}
		return [...store.shared]
	},
	resolveCompactionTriggerTokens: ({ contextWindow }: { contextWindow?: number }) =>
		contextWindow ? contextWindow * 0.81 : undefined,
	createLocalHubScheduleRuntimeHandlers: () => ({}),
	ensureHubServer: async () => {
		hub.starts++
		throw new Error("Remote Control must not start the hub")
	},
}))

// The computer the link names in each chat's record, fixed so no test asks the machine running it.
vi.mock("../../relay/computerIdentity", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../relay/computerIdentity")>()),
	detectedComputer: async () => ({ name: "test-computer", kind: "laptop" }),
}))

vi.mock("@/shared/services/Logger", () => ({
	Logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), record: vi.fn(), debug: vi.fn() },
}))

import { Logger } from "@/shared/services/Logger"
import { RelayLink } from "../../relay/relayClient"
import { RemoteControlManager } from "./remoteControlManager"

const freshManager = () => {
	store.enabled = false
	store.shared = []
	hub.starts = 0
	vi.mocked(Logger.warn).mockClear()
	vi.mocked(Logger.record).mockClear()
	vi.mocked(Logger.error).mockClear()
	vi.mocked(Logger.info).mockClear()
	relay.url = ""
	relay.key = ""
	relay.pollIntervalMs = 1500
	relay.computerName = ""
	relay.computerIcon = "auto"
	return new RemoteControlManager()
}

describe("RemoteControlManager", () => {
	it("stays disconnected when the stored choice is off, and opens no link", async () => {
		const manager = freshManager()
		const status = await manager.ensureRestored()

		assert.equal(status.state, "disconnected")
		assert.equal(status.enabled, false)
		assert.equal(status.relayState, "")
		assert.equal(hub.starts, 0)
		await manager.dispose()
	})

	it("adds a chat's notice to the relay's list only for a chat this window holds, with its name and event", async () => {
		const manager = freshManager()
		const added: string[][] = []
		const access = manager as unknown as { relay?: unknown }
		access.relay = {
			holds: (chatId: string) => chatId === "chat-held",
			postNotice: async (chatId: string, name: string, event: string) => {
				added.push([chatId, name, event])
				return true
			},
		}
		try {
			await manager.postNotice("chat-held", "finished", "Fix the relay retry")
			await manager.postNotice("chat-elsewhere", "finished", "Another window's chat")
			assert.deepEqual(added, [["chat-held", "Fix the relay retry", "finished"]])
		} finally {
			access.relay = undefined
			await manager.dispose()
		}
	})

	it("opens the relay link when the stored choice was left on, and starts no hub", async () => {
		const stub = await startRelayStub()
		const manager = freshManager()
		store.enabled = true
		relay.url = stub.url
		relay.key = "test-key"

		try {
			const status = await manager.ensureRestored()
			assert.equal(status.state, "connected", JSON.stringify(status))
			assert.equal(status.enabled, true)
			assert.equal(status.relayState, "connected")
			assert.equal(status.url, "")
			assert.equal(hub.starts, 0, "Remote Control started the hub")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("reads the stored choice once per process", async () => {
		const manager = freshManager()
		await manager.ensureRestored()
		store.enabled = true

		const status = await manager.ensureRestored()

		assert.equal(status.state, "disconnected")
		await manager.dispose()
	})

	it("toggle turns the mode on, persists it, and the state follows the relay link", async () => {
		const stub = await startRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"

		try {
			const status = await manager.toggle()
			assert.equal(status.state, "connected", JSON.stringify(status))
			assert.equal(status.enabled, true)
			assert.equal(store.enabled, true)
			assert.equal(hub.starts, 0)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("toggle again turns the mode off and stops the link", async () => {
		const stub = await startRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"

		try {
			await manager.toggle()
			const status = await manager.toggle()
			assert.equal(status.state, "disconnected")
			assert.equal(status.enabled, false)
			assert.equal(status.relayState, "")
			assert.equal(store.enabled, false)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("is on but not connected when no relay is set up, and keeps the stored choice", async () => {
		const manager = freshManager()

		const status = await manager.toggle()

		assert.equal(status.state, "disconnected")
		assert.equal(status.enabled, true)
		assert.equal(status.error, "")
		assert.equal(store.enabled, true)
		assert.equal(hub.starts, 0)
		await manager.dispose()
	})

	it("shows Failed with the link's reason when the relay cannot be reached, and the link logs it", async () => {
		const stub = await startRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		await stub.close()

		const status = await manager.toggle()

		assert.equal(status.state, "failed", JSON.stringify(status))
		assert.equal(status.enabled, true)
		assert.notEqual(status.error, "", "Failed was shown with no reason")
		assert.equal(status.error, status.relayError)
		assert.ok(
			vi.mocked(Logger.warn).mock.calls.length + vi.mocked(Logger.error).mock.calls.length > 0,
			"Failed was shown with no log line",
		)
		await manager.dispose()
	})

	it("joins one in-flight toggle rather than racing a start against a stop", async () => {
		const manager = freshManager()

		const [first, second] = await Promise.all([manager.toggle(), manager.toggle()])

		assert.equal(first.enabled, true)
		assert.deepEqual(second, first)
		await manager.dispose()
	})

	it("dispose stops the link without erasing the choice the next activation reads", async () => {
		const stub = await startRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"

		try {
			await manager.toggle()
			await manager.dispose()
			assert.equal(store.enabled, true)
			assert.equal(manager.status().relayState, "")
		} finally {
			await stub.close()
		}
	})
})

describe("RemoteControlManager following the computer's stored choice and relay settings", () => {
	const until = async (check: () => boolean, ms = 2_000) => {
		const deadline = Date.now() + ms
		while (Date.now() < deadline && !check()) {
			await new Promise((resolve) => setTimeout(resolve, 10))
		}
		return check()
	}
	const followingManager = () => {
		freshManager()
		return new RemoteControlManager({ followStoredMs: 20 })
	}

	it("stops its link when another window turns Remote Control off, and starts it when one turns it on", async () => {
		// The relay answers its status route slowly, so the link reports connected well before the start
		// finishes; the state shown must say connected from that moment, not only once the start is done.
		const stub = await startRelayStub({ statusDelayMs: 300 })
		const manager = followingManager()
		relay.url = stub.url
		relay.key = "test-key"
		store.enabled = true

		try {
			await manager.ensureRestored()
			assert.equal(manager.status().relayState, "connected")

			store.enabled = false // another window's Off
			assert.ok(await until(() => manager.status().enabled === false), "the window did not follow Off")
			assert.equal(manager.status().state, "disconnected")
			assert.equal(manager.status().relayState, "")

			store.enabled = true // another window's On
			assert.ok(await until(() => manager.status().relayState === "connected"), "the window did not follow On")
			assert.equal(manager.status().state, "connected")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("opens its link again when another window changes the relay settings", async () => {
		const first = await startRelayStub()
		const second = await startRelayStub()
		const manager = followingManager()
		relay.url = first.url
		relay.key = "test-key"
		store.enabled = true

		try {
			await manager.ensureRestored()
			assert.equal(manager.status().relayHost, first.host)

			relay.url = second.url // another window saved new relay settings
			assert.ok(
				await until(() => manager.status().relayHost === second.host && manager.status().relayState === "connected"),
				`the window stayed on the old relay: ${JSON.stringify(manager.status())}`,
			)
		} finally {
			await manager.dispose()
			await first.close()
			await second.close()
		}
	})

	it("stops following once disposed", async () => {
		const manager = followingManager()
		await manager.ensureRestored()
		await manager.dispose()

		store.enabled = true
		await new Promise((resolve) => setTimeout(resolve, 80))

		assert.equal(manager.status().enabled, false)
	})
})

describe("RemoteControlManager stopped while it is still turning on", () => {
	const until = async (check: () => boolean, ms = 2_000) => {
		const deadline = Date.now() + ms
		while (Date.now() < deadline && !check()) {
			await new Promise((resolve) => setTimeout(resolve, 10))
		}
		return check()
	}

	it("sends nothing to the panel after it is disposed, though the relay answers afterward", async () => {
		const stub = await startRelayStub({ statusDelayMs: 300 })
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		let disposed = false
		let sentAfterDispose = 0
		manager.setStatusListener(() => {
			if (disposed) {
				sentAfterDispose++
			}
		})

		try {
			const turningOn = manager.toggle()
			assert.ok(await until(() => manager.status().relayState === "connected"), "the link never connected")
			await manager.dispose()
			disposed = true
			await turningOn
			await new Promise((resolve) => setTimeout(resolve, 400)) // past the relay's held answer

			assert.equal(sentAfterDispose, 0, "the panel was sent an update after Remote Control was disposed")
		} finally {
			await stub.close()
		}
	})

	it("shows the new relay's data folder when the relay settings change while it is turning on", async () => {
		const first = await startRelayStub({ statusDelayMs: 600, dataDir: "/home/relay/first" })
		const second = await startRelayStub({ dataDir: "/home/relay/second" })
		const manager = freshManager()
		relay.url = first.url
		relay.key = "test-key"

		try {
			const turningOn = manager.toggle()
			assert.ok(await until(() => manager.status().relayHost === first.host), "the first link never started")
			relay.url = second.url // new relay settings saved while the first start is still waiting
			await manager.applyRelaySettings()
			await turningOn
			await new Promise((resolve) => setTimeout(resolve, 700)) // past the first relay's held answer
			// The second link may still be finishing its start on a slow run: wait for it, not a fixed time.
			await until(() => manager.status().relayState === "connected" && manager.status().relayDataDir !== "")

			const status = manager.status()
			assert.equal(status.relayHost, second.host)
			assert.equal(status.relayState, "connected")
			assert.equal(status.relayDataDir, "/home/relay/second", "the panel shows the old relay's data folder")
		} finally {
			await manager.dispose()
			await first.close()
			await second.close()
		}
	})
})

/** A relay that answers the handshake and registers a session, so the manager's link can be proven. */
function startRelayStub(
	options: { healthDelayMs?: number; statusDelayMs?: number; dataDir?: string } = {},
): Promise<{ url: string; host: string; close: () => Promise<void> }> {
	const server = createServer(async (request, response) => {
		// Routes arrive as index.php?route=…, as the real relay receives them.
		const url = new URL(request.url ?? "/", "http://127.0.0.1")
		const route = url.searchParams.get("route") ?? ""
		const json = (status: number, payload: unknown) => {
			response.writeHead(status, { "Content-Type": "application/json" })
			response.end(JSON.stringify(payload))
		}
		if (url.pathname.endsWith("/data/config.json")) {
			response.writeHead(404).end()
			return
		}
		if (route === "health") {
			// A relay slow to answer, so a link can be stopped while it is still connecting.
			if (options.healthDelayMs) {
				await new Promise((resolve) => setTimeout(resolve, options.healthDelayMs))
			}
			json(200, { ok: true, version: ExtensionRegistryInfo.version, installed: true })
			return
		}
		if ((request.headers.authorization ?? "") !== "Bearer test-key") {
			json(401, { error: "invalid_relay_key" })
			return
		}
		if (route === "session") {
			json(200, { sessionId: "stub-session" })
			return
		}
		if (route === "status") {
			// A relay slow to answer its status route, which the link asks after it has connected.
			if (options.statusDelayMs) {
				await new Promise((resolve) => setTimeout(resolve, options.statusDelayMs))
			}
			json(200, {
				version: ExtensionRegistryInfo.version,
				sessions: [],
				dataDir: options.dataDir ?? "/home/relay/.cline-cubed-relay/abc",
			})
			return
		}
		json(404, { error: "unknown_route" })
	})
	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as AddressInfo
			resolve({
				url: `http://127.0.0.1:${port}/relay`,
				host: `127.0.0.1:${port}`,
				// A request still being answered would otherwise hold the close for the client's keep-alive time.
				close: () =>
					new Promise<void>((done) => {
						server.closeAllConnections()
						server.close(() => done())
					}),
			})
		})
	})
}

describe("RemoteControlManager relay link", () => {
	it("reports no relay state at all when none is configured", async () => {
		const manager = freshManager()
		const status = await manager.toggle()

		assert.equal(status.state, "disconnected")
		assert.equal(status.enabled, true)
		assert.equal(status.relayState, "")
		assert.equal(status.relayHost, "")
		assert.equal(status.relayError, "")
		await manager.dispose()
	})

	it("names the refusal when the stored relay URL would send the key in the clear", async () => {
		const manager = freshManager()
		relay.url = "http://relay.example.com/relay"
		relay.key = "test-key"

		const status = await manager.toggle()

		assert.equal(status.relayState, "failed")
		assert.equal(status.relayError, "relay_requires_https")
		await manager.dispose()
	})

	it("opens the outbound link to a reachable relay and reports it", async () => {
		const stub = await startRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"

		try {
			const status = await manager.toggle()
			assert.equal(status.relayState, "connected", JSON.stringify(status))
			assert.equal(status.relayHost, stub.host)
			assert.equal(status.relayError, "")
			await manager.dispose()
			assert.equal(manager.status().relayState, "")
		} finally {
			await stub.close()
		}
	})

	it("re-opens the link from the new values when the settings change", async () => {
		const first = await startRelayStub()
		const second = await startRelayStub()
		const manager = freshManager()
		relay.url = first.url
		relay.key = "test-key"

		try {
			const started = await manager.toggle()
			assert.equal(started.relayHost, first.host)

			relay.url = second.url
			const updated = await manager.applyRelaySettings()
			assert.equal(updated.relayHost, second.host, JSON.stringify(updated))
			assert.equal(updated.relayState, "connected")
			await manager.dispose()
		} finally {
			await first.close()
			await second.close()
		}
	})

	it("shows the state of the relay it was last pointed at, not a late answer from one it was moved off", async () => {
		const slow = await startRelayStub({ healthDelayMs: 300 })
		const unreachable = await startRelayStub()
		await unreachable.close()
		const manager = freshManager()
		relay.url = slow.url
		relay.key = "test-key"
		try {
			// Pointed at the slow relay, then moved off it before it has answered.
			const turningOn = manager.toggle()
			await new Promise((resolve) => setTimeout(resolve, 50))
			relay.url = unreachable.url
			await manager.applyRelaySettings()
			await turningOn
			await new Promise((resolve) => setTimeout(resolve, 600)) // past the slow relay's held answer
			// The new link may still be starting on a slow run: wait for it to report the new relay.
			await waitUntil(() => manager.status().relayHost === unreachable.host)
			const status = manager.status()
			assert.equal(status.relayHost, unreachable.host, JSON.stringify(status))
			assert.notEqual(status.relayState, "connected", JSON.stringify(status))
		} finally {
			await manager.dispose()
			await slow.close()
		}
	})

	it("does not open the relay's notice again on a reconnect once it was closed", async () => {
		// This relay predates automatic updates, so connecting to it raises a notice.
		const stub = await startRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		try {
			const started = await manager.toggle()
			assert.equal(started.relayNoticeKind, "update-needed")
			assert.match(started.relayNoticePopupTitle, /^Cline Cubed - Remote Control Relay - /)
			manager.dismissRelayNotice()
			// A reconnect, as after a new relay key or Save relay, finds the same notice.
			const again = await manager.applyRelaySettings()
			assert.equal(again.relayState, "connected")
			assert.equal(again.relayNoticeKind, "update-needed", "the popover still carries the notice")
			assert.equal(again.relayNoticePopupTitle, "", "the closed box does not open again")
			await manager.dispose()
		} finally {
			await stub.close()
		}
	})

	it("clears the popover's notes on the relay link when asked, and reports no notes", async () => {
		const stub = await startRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		const cleared = vi.spyOn(RelayLink.prototype, "clearNotes")
		try {
			const started = await manager.toggle()
			assert.equal(started.relayState, "connected")
			assert.equal(started.relayNotes, "")
			const after = manager.clearRelayNotes()
			assert.equal(cleared.mock.calls.length, 1)
			assert.equal(after.relayNotes, "")
			await manager.dispose()
		} finally {
			cleared.mockRestore()
			await stub.close()
		}
	})
})

/**
 * A relay that holds per-chat queues, hands the extension what a device sent through one combined
 * poll, and records what the extension posts — failing the next N posts on request.
 */
function startChatRelayStub() {
	const inbound = new Map<string, Array<{ kind: string; payload: unknown; sentAt: number; seq: number; from?: string }>>()
	// The paired devices the relay lists, by id and the name each gave when it paired.
	const devices: Array<{ id: string; name: string; createdAt: number; lastUsedAt: number }> = []
	const outbound: Array<{ chatId: string; kind: string; payload: any; to?: string }> = []
	const control = { failPosts: 0, failedPosts: 0 }
	// A relay that reports protocol numbers keeps the chat display code it is sent, and says which label it holds.
	const display = { report: false, held: "" }
	// A relay that reports its server's details, with this request limit (PHP's post_max_size), when set.
	const serverInfo = { postMax: "" }
	// A relay with a table keeps the chats store; `records` is what it holds there, by chat id.
	const table = {
		enabled: false,
		// Set to make the read of the chats store fail.
		failReads: false,
		records: new Map<string, { name?: string; working?: boolean; window?: string; pending?: boolean }>(),
		// The other stores it keeps (`windows`, `requests`), by store name and record id.
		others: new Map<string, Map<string, unknown>>(),
	}
	// Every name a chat was registered under, in order.
	const registrations: Array<{ id: string; name: string }> = []
	// Every chat the extension has asked for in a poll.
	const polled = new Set<string>()
	let seq = 0
	const server = createServer(async (request, response) => {
		const url = new URL(request.url ?? "/", "http://127.0.0.1")
		const route = url.searchParams.get("route") ?? ""
		const chunks: Buffer[] = []
		for await (const chunk of request) {
			chunks.push(chunk as Buffer)
		}
		const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}
		const json = (status: number, payload: unknown) => {
			response.writeHead(status, { "Content-Type": "application/json" })
			response.end(JSON.stringify(payload))
		}
		if (url.pathname.endsWith("/data/config.json")) {
			response.writeHead(404).end()
			return
		}
		if (route === "health") {
			json(
				200,
				table.enabled
					? {
							ok: true,
							version: ExtensionRegistryInfo.version,
							installed: true,
							protocol: 1,
							displayVersion: display.held || ExtensionRegistryInfo.version,
							abilities: ["table", "stores"],
						}
					: display.report
						? {
								ok: true,
								version: ExtensionRegistryInfo.version,
								installed: true,
								protocol: 1,
								displayVersion: display.held || ExtensionRegistryInfo.version,
								...(serverInfo.postMax ? { abilities: ["server"] } : {}),
							}
						: { ok: true, version: ExtensionRegistryInfo.version, installed: true },
			)
			return
		}
		if (route === "server") {
			json(200, {
				phpVersion: "8.3.0",
				phpInterface: "cli-server",
				os: "Linux",
				webServer: "",
				extensions: [],
				settings: { post_max_size: serverInfo.postMax },
				dataDirWritable: true,
				diskFreeBytes: null,
				serverTime: 0,
			})
			return
		}
		if (route === "table") {
			json(200, { table: body })
			return
		}
		const otherStore = /^store\/(windows|requests)(?:\/([A-Za-z0-9_-]+))?$/.exec(route)
		if (otherStore) {
			const records = table.others.get(otherStore[1]) ?? new Map<string, unknown>()
			table.others.set(otherStore[1], records)
			if (request.method === "GET") {
				json(200, {
					records: Object.fromEntries([...records].map(([id, value]) => [id, { value, at: 0, by: "device-1" }])),
				})
			} else if (url.searchParams.has("remove")) {
				records.delete(otherStore[2] ?? "")
				json(200, { ok: true })
			} else {
				records.set(otherStore[2] ?? "", body.value)
				json(200, { ok: true })
			}
			return
		}
		const storeRoute = /^store\/chats(?:\/([A-Za-z0-9_-]+))?$/.exec(route)
		if (storeRoute) {
			if (request.method === "GET" && table.failReads) {
				json(500, { error: "boom" })
			} else if (request.method === "GET") {
				json(200, { records: Object.fromEntries([...table.records].map(([id, value]) => [id, { value, at: 0 }])) })
			} else if (url.searchParams.has("remove")) {
				table.records.delete(storeRoute[1] ?? "")
				json(200, { ok: true })
			} else {
				table.records.set(storeRoute[1] ?? "", body.value)
				json(200, { ok: true })
			}
			return
		}
		if (route === "display") {
			display.held = body.version
			json(200, { ok: true })
			return
		}
		if (route === "status") {
			json(200, { version: ExtensionRegistryInfo.version, sessions: [], dataDir: "" })
			return
		}
		if (route === "session") {
			registrations.push({ id: body.id, name: body.name })
			inbound.set(body.id, inbound.get(body.id) ?? [])
			json(200, { sessionId: body.id })
			return
		}
		if (route === "devices") {
			json(200, { devices })
			return
		}
		if (route === "poll") {
			const sessions: Record<string, unknown> = {}
			for (const id of Object.keys(body.cursors ?? {})) {
				polled.add(id)
				const events = inbound.get(id) ?? []
				inbound.set(id, [])
				sessions[id] = { events, cursor: seq, dropped: 0 }
			}
			json(200, { sessions, missing: [] })
			return
		}
		const match = route.match(/^session\/([^/]+)\/outbound$/)
		if (match) {
			if (control.failPosts > 0) {
				control.failPosts--
				control.failedPosts++
				json(500, { error: "boom" })
				return
			}
			for (const event of body.events ?? []) {
				outbound.push({
					chatId: match[1],
					kind: event.kind,
					payload: event.payload,
					...(event.to ? { to: event.to } : {}),
				})
			}
			json(200, { accepted: (body.events ?? []).length, dropped: 0 })
			return
		}
		json(404, { error: "unknown_route" })
	})
	return new Promise<{
		url: string
		outbound: typeof outbound
		control: typeof control
		display: typeof display
		serverInfo: typeof serverInfo
		table: typeof table
		registrations: typeof registrations
		polled: typeof polled
		devices: typeof devices
		deviceSendsImage: (chatId: string, mime: string, data: string) => string
		deviceSends: (chatId: string, kind: string, payload: unknown, from?: string) => void
		close: () => Promise<void>
	}>((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as AddressInfo
			// `from` as the relay marks an event a paired device sent: that device's id.
			const deviceSends = (chatId: string, kind: string, payload: unknown, from?: string) => {
				seq++
				inbound.get(chatId)?.push({ kind, payload, sentAt: Date.now(), seq, ...(from ? { from } : {}) })
			}
			resolve({
				url: `http://127.0.0.1:${port}/relay`,
				outbound,
				control,
				display,
				serverInfo,
				table,
				registrations,
				polled,
				devices,
				// As the page sends one: an image is its own event in the chat's inbound queue, ahead of its message.
				deviceSendsImage: (chatId, mime, data) => {
					const imageId = randomBytes(16).toString("hex")
					deviceSends(chatId, "image", { imageId, mime, data })
					return imageId
				},
				deviceSends,
				close: () => new Promise<void>((done) => server.close(() => done())),
			})
		})
	})
}

const waitUntil = async (condition: () => boolean, ms = 6000) => {
	const deadline = Date.now() + ms
	while (!condition() && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 25))
	}
	return condition()
}

/** A chat the manager can read and drive, recording what it was asked to do. */
function fakeChat(messages: Array<{ ts: number; type: string; ask?: string; say?: string; text?: string; partial?: boolean }>) {
	const calls = {
		decide: [] as Array<{ ts: number; approve: boolean }>,
		send: [] as string[],
		images: [] as string[][],
		/** The paired device's name each message was sent from, as handed to the chat; undefined for none. */
		from: [] as Array<string | undefined>,
	}
	const access = {
		view: async () => ({
			messages: messages as any,
			working: false,
			title: "A chat",
			workspace: "project",
			contextUsed: 0,
			usage: { tokensIn: 0, tokensOut: 0, cacheWrites: 0, cacheReads: 0, cost: 0 },
			running: false,
			isActive: true,
		}),
		send: async (_chatId: string, text: string, images: string[] = [], fromDevice?: string) => {
			calls.send.push(text)
			calls.images.push(images)
			calls.from.push(fromDevice)
		},
		decide: async (_chatId: string, ts: number, approve: boolean) => {
			calls.decide.push({ ts, approve })
		},
		name: async (_chatId: string) => ({ title: "A chat", isActive: true }),
		rename: async (_chatId: string, _name: string) => {},
		getAutoApprove: async (): Promise<Record<string, boolean>> => ({ readFiles: true }),
		setAutoApprove: async (_chatId: string | undefined, _action: string, _enabled: boolean) => {},
		contextLimits: async () => ({ window: 1000, compactAt: 810 }),
		allChatsCost: async () => 0,
		compact: async () => "",
		consentSuggestionEnabled: async () => true,
		imageLimits: async () => ({ maxTotalBytes: 8_000_000, maxImageEncodedBytes: 5_000_000, maxImageDecodedBytes: 6_000_000 }),
	}
	return { access, calls }
}

describe("RemoteControlManager shared chats", () => {
	it("posts a chat's changes again after a failed post, so nothing is lost", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const messages = [{ ts: 1, type: "say", say: "text", text: "first" }]
		const { access } = fakeChat(messages)
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "snapshot")), "no snapshot was posted")

			// The next post fails; the change must still arrive on the one after.
			stub.control.failPosts = 1
			messages.push({ ts: 2, type: "say", say: "text", text: "second" })
			const arrived = await waitUntil(() =>
				stub.outbound.some(
					(event) => event.kind === "update" && (event.payload.messages ?? []).some((message: any) => message.ts === 2),
				),
			)
			assert.equal(stub.control.failedPosts, 1, "the failing post was never attempted")
			assert.ok(arrived, "the change was lost after the failed post")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("applies Approve or Deny only to the request still waiting", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access, calls } = fakeChat([
			{ ts: 4, type: "ask", ask: "command", text: "ls", partial: false },
			{ ts: 5, type: "ask", ask: "command", text: "pwd", partial: false },
		])
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			// A late tap on an older request is ignored.
			stub.deviceSends("chat-0001", "decision", { ts: 4, approve: true })
			// A tap on the request still waiting is applied.
			stub.deviceSends("chat-0001", "decision", { ts: 5, approve: false })
			assert.ok(await waitUntil(() => calls.decide.length > 0), "no decision was applied")
			await new Promise((resolve) => setTimeout(resolve, 200))
			assert.deepEqual(calls.decide, [{ ts: 5, approve: false }])
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	/** The info lines logged since the last clear. */
	const infoLines = () => vi.mocked(Logger.record).mock.calls.map(([line]) => String(line))

	it("logs each message a device sends, with the device's name and the chat id, and never the message text", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		stub.devices.push({ id: "device-1", name: "Test Phone", createdAt: 1, lastUsedAt: 1 })
		const { access, calls } = fakeChat([])
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "message", { text: "secret words" }, "device-1")
			assert.ok(await waitUntil(() => calls.send.includes("secret words")), "the message did not reach the chat")
			assert.ok(
				infoLines().includes('Remote control: a message for chat chat-0001 from the device "Test Phone"'),
				`no line for the message in: ${JSON.stringify(infoLines())}`,
			)
			assert.equal(
				infoLines().some((line) => line.includes("secret words")),
				false,
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("applies nothing a device sends while that device has not shown its key", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const held = vi.spyOn(RelayLink.prototype, "deviceHeld").mockImplementation((id) => id === "device-held")
		const { access, calls } = fakeChat([])
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "message", { text: "from the held device" }, "device-held")
			stub.deviceSends("chat-0001", "message", { text: "from a trusted device" }, "device-1")
			assert.ok(
				await waitUntil(() => calls.send.includes("from a trusted device")),
				"the trusted device's message was lost",
			)
			await new Promise((resolve) => setTimeout(resolve, 200))
			assert.deepEqual(calls.send, ["from a trusted device"])
		} finally {
			held.mockRestore()
			await manager.dispose()
			await stub.close()
		}
	})

	it("logs a message from a device the relay does not list as from a device with no name", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access, calls } = fakeChat([])
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "message", { text: "hello" })
			assert.ok(await waitUntil(() => calls.send.includes("hello")), "the message did not reach the chat")
			assert.ok(infoLines().includes("Remote control: a message for chat chat-0001 from a device with no name"))
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("logs each Approve and Deny a device sends, with the device's name and the chat id", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		stub.devices.push({ id: "device-1", name: "Test Phone", createdAt: 1, lastUsedAt: 1 })
		const { access, calls } = fakeChat([{ ts: 5, type: "ask", ask: "command", text: "pwd", partial: false }])
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "decision", { ts: 5, approve: false }, "device-1")
			assert.ok(await waitUntil(() => calls.decide.length === 1), "no decision was applied")
			stub.deviceSends("chat-0001", "decision", { ts: 5, approve: true }, "device-1")
			assert.ok(
				await waitUntil(() =>
					infoLines().includes('Remote control: an Approve for chat chat-0001 from the device "Test Phone"'),
				),
				`no line for the Approve in: ${JSON.stringify(infoLines())}`,
			)
			assert.ok(infoLines().includes('Remote control: a Deny for chat chat-0001 from the device "Test Phone"'))
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("logs each read that fails, and carries on without it", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([{ ts: 1, type: "say", say: "text", text: "first" }])
		manager.setChatAccess({
			...access,
			contextLimits: async () => {
				throw new Error("limits down")
			},
			allChatsCost: async () => {
				throw new Error("cost down")
			},
			imageLimits: async () => {
				throw new Error("image limits down")
			},
			getAutoApprove: async () => {
				throw new Error("auto-approve down")
			},
		})
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "snapshot")), "no snapshot was posted")
			const snapshot = stub.outbound.find((event) => event.kind === "snapshot")
			assert.equal(snapshot?.payload.autoApprove, undefined)
			assert.equal(snapshot?.payload.meta.context.window, 0)
			assert.equal(snapshot?.payload.meta.allChatsCost, 0)
			assert.equal(snapshot?.payload.meta.images, undefined)
			const warned = vi.mocked(Logger.warn).mock.calls.map(([line]) => String(line))
			for (const line of [
				"Remote control could not read the model limits: limits down",
				"Remote control could not read the all-chats cost: cost down",
				"Remote control could not read the image limits: image limits down",
				"Remote control could not read the auto-approve settings: auto-approve down",
			]) {
				assert.ok(warned.includes(line), `missing: ${line} in ${JSON.stringify(warned)}`)
			}
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("builds the relay's list of shared chats from their names alone, reading no chat's messages", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001", "chat-0002", "chat-0003"]
		const { access } = fakeChat([])
		let views = 0
		const names: string[] = []
		manager.setChatAccess({
			...access,
			view: async () => {
				views++
				return access.view()
			},
			name: async (chatId: string) => {
				names.push(chatId)
				return { title: `Chat ${chatId}`, isActive: false }
			},
		})
		try {
			await manager.toggle()
			await manager.setChatShared("chat-0004", true)
			await manager.setChatShared("chat-0002", false)
			assert.ok(await waitUntil(() => stub.registrations.some((entry) => entry.id === "chat-0004")), "never registered")
			assert.equal(views, 0, "a chat's messages were read to list it")
			assert.equal(stub.registrations.find((entry) => entry.id === "chat-0004")?.name, "Chat chat-0004")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("logs a chat that cannot be read, and posts nothing for it", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([])
		manager.setChatAccess({
			...access,
			view: async () => {
				throw new Error("view down")
			},
		})
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(
				await waitUntil(() =>
					vi
						.mocked(Logger.warn)
						.mock.calls.some(
							([line]) => String(line) === "Remote control could not read a chat's messages: view down",
						),
				),
				"the failed read was not logged",
			)
			assert.equal(
				stub.outbound.some((event) => event.kind === "snapshot"),
				false,
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("applies a page's events one at a time, in the order they arrived", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access, calls } = fakeChat([{ ts: 1, type: "say", say: "text", text: "ready" }])
		// Stored the way VS Code stores them: a flip reads the whole settings, changes one switch and
		// writes the whole settings back, and the read takes a moment.
		let settings: Record<string, boolean> = {
			readFiles: false,
			editFiles: false,
			executeSafeCommands: false,
			useBrowser: false,
			useMcp: false,
		}
		const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
		access.getAutoApprove = async () => ({ ...settings })
		access.setAutoApprove = async (_chatId: string | undefined, action: string, enabled: boolean) => {
			const current = { ...settings }
			await pause(30)
			settings = { ...current, [action]: enabled }
		}
		// The first message takes longer to hand to the chat than the second.
		access.send = async (_chatId: string, text: string) => {
			await pause(text === "first" ? 60 : 0)
			calls.send.push(text)
		}
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			// All of these reach the extension in one poll, as rapid taps on a page do.
			for (const action of Object.keys(settings)) {
				stub.deviceSends("chat-0001", "autoApprove", { action, enabled: true })
			}
			stub.deviceSends("chat-0001", "message", { text: "first" })
			stub.deviceSends("chat-0001", "message", { text: "second" })
			await waitUntil(() => calls.send.length === 2 && Object.values(settings).every(Boolean), 3000)
			await pause(200)
			assert.deepEqual(
				{ settings, messages: calls.send },
				{
					settings: { readFiles: true, editFiles: true, executeSafeCommands: true, useBrowser: true, useMcp: true },
					messages: ["first", "second"],
				},
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends a chat on its own profile that profile's context window and image limits, and others the shared ones", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-own", "chat-default"]
		const { access } = fakeChat([{ ts: 1, type: "say", say: "text", text: "ready" }])
		const asked: Array<[string, string]> = []
		manager.setChatAccess({
			...access,
			chatMode: async () => ({ preset: "manual", mode: "act", actions: {}, presets: [], modes: [] }) as never,
			chatProfileFigures: async (chatId: string, mode: "plan" | "act") => {
				asked.push([chatId, mode])
				return chatId === "chat-own"
					? {
							limits: { window: 64_000, compactAt: 52_000 },
							images: {
								maxTotalBytes: 10_000_000,
								maxImageEncodedBytes: 4_000_000,
								maxImageDecodedBytes: 20_000_000,
							},
						}
					: undefined
			},
		})
		try {
			await manager.toggle()
			stub.deviceSends("chat-own", "sync", {})
			stub.deviceSends("chat-default", "sync", {})
			const snapshotOf = (chatId: string) =>
				stub.outbound.find((event) => event.chatId === chatId && event.kind === "snapshot")
			assert.ok(await waitUntil(() => !!snapshotOf("chat-own") && !!snapshotOf("chat-default")), "no snapshots were posted")
			const own = snapshotOf("chat-own")?.payload.meta
			const shared = snapshotOf("chat-default")?.payload.meta
			assert.deepEqual(
				{ window: own?.context.window, compactAt: own?.context.compactAt, total: own?.images.maxTotalBytes },
				{ window: 64_000, compactAt: 52_000, total: 10_000_000 },
			)
			assert.deepEqual(
				{ window: shared?.context.window, compactAt: shared?.context.compactAt, total: shared?.images.maxTotalBytes },
				{ window: 1000, compactAt: 810, total: 8_000_000 },
			)
			assert.ok(
				asked.some(([chatId, mode]) => chatId === "chat-own" && mode === "act"),
				"the chat's own figures were not asked for",
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("changes the shared chat's own mode and effort from the page, and shows the page that chat's mode", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([{ ts: 1, type: "say", say: "text", text: "ready" }])
		const presets: Array<[string | undefined, string]> = []
		const efforts: Array<[string | undefined, string]> = []
		const modeAsked: Array<string | undefined> = []
		manager.setChatAccess({
			...access,
			chatMode: async (chatId?: string) => {
				modeAsked.push(chatId)
				return {
					preset: "acceptEdits",
					mode: "act",
					actions: { readFiles: true, editFiles: true, executeSafeCommands: false, useBrowser: true, useMcp: false },
					effort: "high",
					effortLevels: ["none", "low", "medium", "high", "xhigh"],
					presets: [],
					modes: [],
				} as never
			},
			setChatPreset: async (chatId: string | undefined, preset: string) => {
				presets.push([chatId, preset])
			},
			setChatEffort: async (chatId: string | undefined, effort: string) => {
				efforts.push([chatId, effort])
			},
		})
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "snapshot")), "no snapshot was posted")
			const snapshot = stub.outbound.find((event) => event.kind === "snapshot")
			assert.equal(snapshot?.payload.meta.chatMode?.preset, "acceptEdits")
			assert.equal(snapshot?.payload.meta.chatMode?.effort, "high")
			assert.ok(modeAsked.includes("chat-0001"), "the chat's own mode was not read")
			stub.deviceSends("chat-0001", "mode", { preset: "plan" })
			stub.deviceSends("chat-0001", "effort", { effort: "low" })
			assert.ok(
				await waitUntil(() => presets.length === 1 && efforts.length === 1, 3000),
				"the page's changes did not arrive",
			)
			assert.deepEqual({ presets, efforts }, { presets: [["chat-0001", "plan"]], efforts: [["chat-0001", "low"]] })
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends the suggested reply that counts, never the hidden message, and none once answered", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const messages: Array<{ ts: number; type: string; say?: string; text?: string; createdAt?: number }> = [
			{ ts: 1, type: "say", say: "text", text: "Should I write the plan?", createdAt: 1 },
			{ ts: 2, type: "say", say: "consent_suggestion", text: "yes, write the plan", createdAt: 2 },
		]
		const { access } = fakeChat(messages)
		manager.setChatAccess(access)
		const sentHidden = () =>
			stub.outbound.some((event) =>
				(event.payload.messages ?? []).some((message: any) => message.say === "consent_suggestion"),
			)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "snapshot")), "no snapshot was posted")
			const snapshot = stub.outbound.find((event) => event.kind === "snapshot")
			assert.equal(snapshot?.payload.meta.suggestion, "yes, write the plan")
			assert.deepEqual(
				snapshot?.payload.messages.map((message: any) => message.ts),
				[1],
			)

			// The person answers: the suggestion no longer counts.
			messages.push({ ts: 3, type: "say", say: "user_feedback", text: "no, wait", createdAt: 3 })
			const cleared = await waitUntil(() =>
				stub.outbound.some((event) => event.kind === "update" && event.payload.meta?.suggestion === ""),
			)
			assert.ok(cleared, "the answered suggestion was still sent")
			assert.equal(sentHidden(), false, "the hidden message went to the page")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("hands the chat a phone's message with the paired device's name, and none for an unmarked one", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const iPhone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1"
		stub.devices.push({ id: "device-1", name: iPhone, createdAt: 1, lastUsedAt: 1 })
		const { access, calls } = fakeChat([])
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "message", { text: "from the phone" }, "device-1")
			assert.ok(await waitUntil(() => calls.send.includes("from the phone")), "the phone's message did not reach the chat")
			stub.deviceSends("chat-0001", "message", { text: "unmarked" })
			assert.ok(await waitUntil(() => calls.send.includes("unmarked")), "the unmarked message did not reach the chat")
			assert.equal(calls.from[calls.send.indexOf("from the phone")], iPhone)
			assert.equal(calls.from[calls.send.indexOf("unmarked")], undefined)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("tells the page how many images a message has, never the images themselves", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([
			{
				ts: 1,
				type: "say",
				say: "user_feedback",
				text: "three",
				images: ["data:image/png;base64,AA", "data:image/png;base64,BB", "data:image/png;base64,CC"],
			},
			{ ts: 2, type: "say", say: "user_feedback", text: "none" },
		] as any)
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "snapshot")), "no snapshot was posted")
			const snapshot = stub.outbound.find((event) => event.kind === "snapshot")
			const [three, none] = snapshot?.payload.messages ?? []
			assert.equal(three.imageCount, 3)
			assert.equal(three.hasImages, true)
			assert.equal(none.imageCount, 0)
			assert.equal(none.hasImages, false)
			assert.equal(JSON.stringify(snapshot?.payload).includes("base64"), false, "image data went to the page")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("tells the page when each message was made, and nothing for a message that has no time", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const made = Date.UTC(2026, 10, 30, 19, 52)
		const { access } = fakeChat([
			{ ts: 1, type: "say", say: "user_feedback", text: "timed", createdAt: made },
			{ ts: 2, type: "say", say: "text", text: "from history" },
		] as any)
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "snapshot")), "no snapshot was posted")
			const snapshot = stub.outbound.find((event) => event.kind === "snapshot")
			const [timed, untimed] = snapshot?.payload.messages ?? []
			assert.equal(timed.createdAt, made)
			assert.equal("createdAt" in untimed, false, "a message with no time was sent one")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("renames a chat a device has not opened, and registers it on the relay under the new name", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([{ ts: 1, type: "say", say: "text", text: "hello" }])
		let title = "A chat"
		access.view = (async () => ({ ...(await fakeChat([]).access.view()), title })) as any
		access.name = async () => ({ title, isActive: true })
		access.rename = async (_chatId: string, name: string) => {
			title = name
		}
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			assert.ok(await waitUntil(() => stub.registrations.some((entry) => entry.name === "A chat")), "never registered")
			stub.deviceSends("chat-0001", "rename", { name: "Renamed from the list" })
			const renamed = await waitUntil(() => stub.registrations.some((entry) => entry.name === "Renamed from the list"))
			assert.ok(renamed, `registrations: ${JSON.stringify(stub.registrations)}`)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("registers a shared chat that no device has open again under the name it is given in VS Code", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([{ ts: 1, type: "say", say: "text", text: "hello" }])
		let title = "First prompt"
		access.view = (async () => ({ ...(await fakeChat([]).access.view()), title })) as any
		access.name = async () => ({ title, isActive: true })
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			assert.ok(
				await waitUntil(() => stub.registrations.some((entry) => entry.name === "First prompt")),
				"never registered",
			)
			// Renamed in VS Code: no event from any device, and no device has the chat open.
			title = "Named in VS Code"
			const renamed = await waitUntil(() => stub.registrations.some((entry) => entry.name === "Named in VS Code"), 8000)
			assert.ok(renamed, `registrations: ${JSON.stringify(stub.registrations)}`)
			const count = stub.registrations.length
			await new Promise((resolve) => setTimeout(resolve, 600))
			assert.equal(stub.registrations.length, count, "registered again with no change of name")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 15_000)

	it("tells a shared chat's queue its stamp once, carries it in the whole chat and in changes, and tells it a new one when sharing or Remote Control starts again", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const messages = [{ ts: 1, type: "say", say: "text", text: "hello" }]
		const { access } = fakeChat(messages)
		manager.setChatAccess(access)
		const told = () => stub.outbound.filter((event) => event.chatId === "chat-0001" && event.kind === "stamp")
		try {
			await manager.toggle()
			assert.ok(await waitUntil(() => told().length === 1), "the chat's queue was never told a stamp")
			// The stamp event holds the stamp and nothing of the chat.
			assert.deepEqual(Object.keys(told()[0].payload), ["stamp"])
			const first = told()[0].payload.stamp as string
			assert.match(first, /^[a-f0-9]{32}$/)
			await new Promise((resolve) => setTimeout(resolve, 700))
			assert.equal(told().length, 1, "the same stamp was told again")

			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "snapshot")), "no snapshot was posted")
			assert.equal(stub.outbound.find((event) => event.kind === "snapshot")?.payload.stamp, first)
			messages.push({ ts: 2, type: "say", say: "text", text: "second" })
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "update")), "no update was posted")
			assert.equal(stub.outbound.find((event) => event.kind === "update")?.payload.stamp, first)

			await manager.setChatShared("chat-0001", false)
			await manager.setChatShared("chat-0001", true)
			assert.ok(await waitUntil(() => told().length === 2), `no stamp after sharing again: ${told().length}`)
			const second = told()[1].payload.stamp as string
			assert.notEqual(second, first, "shared again under the stamp it had before")

			// Remote Control off and on drops the link and what was sent with it, as a restart does.
			await manager.toggle()
			await manager.toggle()
			assert.ok(await waitUntil(() => told().length === 3), `no stamp after starting again: ${told().length}`)
			assert.ok(told()[2].payload.stamp !== first && told()[2].payload.stamp !== second, "started again under an old stamp")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)

	it("/remote-control with no relay set up changes nothing and asks for the setup", async () => {
		const manager = freshManager()
		const notices: string[] = []
		const { access } = fakeChat([])
		manager.setChatAccess({ ...access, notice: (_chatId: string, text: string) => notices.push(text) } as any)
		try {
			const result = await manager.toggleChatSharing("chat-0001")
			assert.deepEqual(result, { shared: false, needsSetup: true })
			assert.deepEqual(store.shared, [])
			assert.equal(store.enabled, false)
			assert.deepEqual(notices, [])
		} finally {
			await manager.dispose()
		}
	})

	it("/remote-control shares the chat, turning Remote Control on, and then stops sharing it without turning it off", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		const notices: Array<{ chatId: string; text: string }> = []
		const { access } = fakeChat([])
		manager.setChatAccess({ ...access, notice: (chatId: string, text: string) => notices.push({ chatId, text }) } as any)
		try {
			assert.equal(store.enabled, false)
			const shared = await manager.toggleChatSharing("chat-0001")
			assert.deepEqual(shared, { shared: true, needsSetup: false })
			assert.deepEqual(store.shared, ["chat-0001"])
			assert.equal(store.enabled, true)
			const unshared = await manager.toggleChatSharing("chat-0001")
			assert.deepEqual(unshared, { shared: false, needsSetup: false })
			assert.deepEqual(store.shared, [])
			assert.equal(store.enabled, true, "stopping sharing turned Remote Control off")
			assert.deepEqual(notices, [
				{ chatId: "chat-0001", text: "This chat is shared with your devices." },
				{ chatId: "chat-0001", text: "This chat is no longer shared." },
			])
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends the webview no state for relay polls that change nothing it shows", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		let pushes = 0
		manager.setStatusListener(() => {
			pushes++
		})
		const { access } = fakeChat([])
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			assert.ok(await waitUntil(() => manager.status().relayState === "connected"), "never connected")
			await new Promise((resolve) => setTimeout(resolve, 300))
			const settled = pushes
			// About a dozen polls, none changing what the webview shows.
			await new Promise((resolve) => setTimeout(resolve, 700))
			assert.equal(pushes, settled, `the state was sent ${pushes - settled} times for polls that changed nothing`)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends no suggested reply while Settings has it off", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([
			{ ts: 1, type: "say", say: "text", text: "Should I go?" },
			{ ts: 2, type: "say", say: "consent_suggestion", text: "yes, go" },
		])
		access.consentSuggestionEnabled = async () => false
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "snapshot")), "no snapshot was posted")
			const snapshot = stub.outbound.find((event) => event.kind === "snapshot")
			assert.equal(snapshot?.payload.meta.suggestion, "")
			assert.deepEqual(
				snapshot?.payload.messages.map((message: any) => message.ts),
				[1],
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("applies Approve to the request waiting behind a suggested reply", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access, calls } = fakeChat([
			{ ts: 5, type: "ask", ask: "command", text: "pwd", partial: false },
			{ ts: 6, type: "say", say: "consent_suggestion", text: "yes, run it" },
		])
		manager.setChatAccess(access)
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "decision", { ts: 5, approve: true })
			assert.ok(await waitUntil(() => calls.decide.length > 0), "the decision was refused")
			assert.deepEqual(calls.decide, [{ ts: 5, approve: true }])
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})
})

describe("RemoteControlManager images from the page", () => {
	/** A manager connected to a stand-in relay with one shared chat, and that chat. */
	const connected = async (shared = ["chat-0001"]) => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = shared
		const chat = fakeChat([{ ts: 1, type: "say", say: "text", text: "ready" }])
		manager.setChatAccess(chat.access)
		await manager.toggle()
		return { stub, manager, calls: chat.calls }
	}
	const notices = (stub: Awaited<ReturnType<typeof startChatRelayStub>>) =>
		stub.outbound.filter((event) => event.kind === "notice").map((event) => event.payload.text as string)

	it("hands a message's images, sent ahead of it as their own events, to the chat with its text, as data URLs", async () => {
		const { stub, manager, calls } = await connected()
		try {
			const first = stub.deviceSendsImage("chat-0001", "image/jpeg", "AAAA")
			const second = stub.deviceSendsImage("chat-0001", "image/png", "BBBB")
			stub.deviceSends("chat-0001", "message", { text: "look at these", imageIds: [first, second] })
			assert.ok(await waitUntil(() => calls.send.length > 0), "the message was never sent")
			assert.deepEqual(
				{ text: calls.send, images: calls.images },
				{
					text: ["look at these"],
					images: [["data:image/jpeg;base64,AAAA", "data:image/png;base64,BBBB"]],
				},
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends a message that is only images, with no text", async () => {
		const { stub, manager, calls } = await connected()
		try {
			const image = stub.deviceSendsImage("chat-0001", "image/jpeg", "CCCC")
			stub.deviceSends("chat-0001", "message", { text: "", imageIds: [image] })
			assert.ok(await waitUntil(() => calls.send.length > 0), "the message was never sent")
			assert.deepEqual(
				{ text: calls.send, images: calls.images },
				{ text: [""], images: [["data:image/jpeg;base64,CCCC"]] },
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends nothing when one of a message's images did not arrive, and tells the page", async () => {
		const { stub, manager, calls } = await connected()
		try {
			const present = stub.deviceSendsImage("chat-0001", "image/jpeg", "DDDD")
			const gone = randomBytes(16).toString("hex")
			stub.deviceSends("chat-0001", "message", { text: "two images", imageIds: [present, gone] })
			assert.ok(await waitUntil(() => notices(stub).length > 0), "the page was not told")
			await new Promise((resolve) => setTimeout(resolve, 150))
			assert.deepEqual(
				{ sent: calls.send, notices: notices(stub) },
				{
					sent: [],
					notices: ["Your message was not sent: one of its images did not arrive. Send it again."],
				},
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("refuses an image sent for another chat", async () => {
		const { stub, manager, calls } = await connected(["chat-0001", "chat-0002"])
		try {
			const elsewhere = stub.deviceSendsImage("chat-0002", "image/jpeg", "EEEE")
			// The other chat's image reaches the extension first, so it is held, for that chat.
			await new Promise((resolve) => setTimeout(resolve, 200))
			stub.deviceSends("chat-0001", "message", { text: "not mine", imageIds: [elsewhere] })
			assert.ok(await waitUntil(() => notices(stub).length > 0), "the page was not told")
			assert.deepEqual(
				{ sent: calls.send, notices: notices(stub) },
				{
					sent: [],
					notices: ["Your message was not sent: one of its images did not arrive. Send it again."],
				},
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("refuses a message with more images than the chat box allows", async () => {
		const { stub, manager, calls } = await connected()
		try {
			const ids = Array.from({ length: 21 }, () => stub.deviceSendsImage("chat-0001", "image/jpeg", "FFFF"))
			stub.deviceSends("chat-0001", "message", { text: "too many", imageIds: ids })
			assert.ok(await waitUntil(() => notices(stub).length > 0), "the page was not told")
			assert.deepEqual(
				{ sent: calls.send, notices: notices(stub) },
				{
					sent: [],
					notices: ["Your message was not sent: it has 21 images, and a message takes at most 20. Send it again."],
				},
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})
})

type SentMessage = {
	ts: number
	type: string
	ask?: string
	say?: string
	text?: string
	append?: string
	from?: number
	toolSummary?: string
}

describe("RemoteControlManager what a shared chat sends the relay", () => {
	const open = async (
		messages: Array<{ ts: number; type: string; ask?: string; say?: string; text?: string; partial?: boolean }>,
		options: {
			reportsDisplay?: boolean
			syncLabel?: (held: string) => string | undefined
			deviceSyncs?: Array<{ from: string; label: (held: string) => string }>
		} = {},
	) => {
		const stub = await startChatRelayStub()
		stub.display.report = Boolean(options.reportsDisplay)
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		manager.setChatAccess(fakeChat(messages).access)
		await manager.toggle()
		const label = options.syncLabel?.(stub.display.held)
		if (options.deviceSyncs) {
			for (const device of options.deviceSyncs) {
				stub.deviceSends("chat-0001", "sync", { label: device.label(stub.display.held) }, device.from)
			}
		} else {
			stub.deviceSends("chat-0001", "sync", label === undefined ? {} : { label })
		}
		assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "snapshot")), "no snapshot was posted")
		return { stub, manager }
	}
	const updates = (stub: Awaited<ReturnType<typeof startChatRelayStub>>) =>
		stub.outbound.filter((event) => event.kind === "update").flatMap((event) => event.payload.messages as SentMessage[])

	it("sends only the kinds the page draws, and a read tool message without the file's text", async () => {
		const bigFile = "x".repeat(50_000)
		const { stub, manager } = await open([
			{ ts: 1, type: "say", say: "text", text: "hello" },
			{ ts: 2, type: "say", say: "reasoning", text: "thinking it over" },
			{ ts: 3, type: "say", say: "api_req_started", text: '{"tokensIn":5}' },
			{ ts: 4, type: "say", say: "checkpoint_created", text: "abc" },
			{ ts: 5, type: "ask", ask: "tool", text: JSON.stringify({ tool: "readFile", path: "src/a.ts", content: bigFile }) },
			{
				ts: 6,
				type: "say",
				say: "tool",
				text: JSON.stringify({ tool: "editedExistingFile", path: "src/b.ts", diff: "-a\n+b", content: "whole" }),
			},
			{ ts: 7, type: "ask", ask: "completion_result", text: "" },
			{ ts: 8, type: "say", say: "text", text: "the end" },
			// A reply in Plan mode, which the page draws as it draws one in Act mode.
			{ ts: 9, type: "say", say: "plan_completion_result", text: "the plan" },
			{ ts: 10, type: "say", say: "completion_result", text: "done" },
		])
		try {
			const snapshot = stub.outbound.find((event) => event.kind === "snapshot")!.payload.messages as SentMessage[]
			assert.deepEqual(
				snapshot.map((message) => message.ts),
				[1, 5, 6, 8, 9, 10],
				"a kind the page does not draw was sent",
			)
			const read = JSON.parse(snapshot.find((message) => message.ts === 5)!.text!)
			assert.deepEqual(read, { tool: "readFile", path: "src/a.ts" })
			assert.ok(!JSON.stringify(snapshot).includes("xxxxx"), "the file's text was sent")
			// An edit keeps its diff, which the page shows, and not the whole content beside it.
			assert.deepEqual(JSON.parse(snapshot.find((message) => message.ts === 6)!.text!), {
				tool: "editedExistingFile",
				path: "src/b.ts",
				diff: "-a\n+b",
			})
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("keeps the chat's last message when the page draws nothing for it, as a stub with no text", async () => {
		// The page reads the last message it holds to decide whether a request is waiting, so an answered
		// request must not become the last one the page holds.
		const { stub, manager } = await open([
			{ ts: 1, type: "ask", ask: "tool", text: JSON.stringify({ tool: "readFile", path: "a.ts" }), partial: false },
			{ ts: 2, type: "say", say: "api_req_started", text: '{"tokensIn":5}' },
		])
		try {
			const snapshot = stub.outbound.find((event) => event.kind === "snapshot")!.payload.messages as SentMessage[]
			assert.deepEqual(
				snapshot.map((message) => [message.ts, message.say ?? message.ask, message.text]),
				[
					[1, "tool", JSON.stringify({ tool: "readFile", path: "a.ts" })],
					[2, "api_req_started", ""],
				],
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends a message that only grew as the added text, and a rewritten one whole", async () => {
		const messages: Array<{ ts: number; type: string; say?: string; text: string; partial?: boolean }> = [
			{ ts: 1, type: "say", say: "text", text: "Hel", partial: true },
		]
		// Cline Cubed: the page asked for the chat whole under the label of the code the relay holds, so it
		// knows added text.
		const { stub, manager } = await open(messages, { reportsDisplay: true, syncLabel: (held) => held })
		try {
			messages[0].text = "Hello wor"
			assert.ok(await waitUntil(() => updates(stub).length >= 1), "the growth was not sent")
			messages[0].text = "Hello world"
			assert.ok(await waitUntil(() => updates(stub).length >= 2), "the second growth was not sent")
			const grown = updates(stub)
			assert.deepEqual(
				grown.map((message) => [message.append, message.from, message.text]),
				[
					["lo wor", 3, undefined],
					["ld", 9, undefined],
				],
			)

			messages[0].text = "Goodbye"
			assert.ok(await waitUntil(() => updates(stub).length >= 3), "the rewrite was not sent")
			const rewritten = updates(stub)[2]
			assert.deepEqual([rewritten.text, rewritten.append], ["Goodbye", undefined])
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends the order of the chat's messages only in an update that changes it", async () => {
		const messages: Array<{ ts: number; type: string; say?: string; text: string; partial?: boolean }> = [
			{ ts: 1, type: "say", say: "text", text: "Hel", partial: true },
		]
		const { stub, manager } = await open(messages, { reportsDisplay: true, syncLabel: (held) => held })
		const updateEvents = () => stub.outbound.filter((event) => event.kind === "update")
		try {
			messages[0].text = "Hello"
			assert.ok(await waitUntil(() => updateEvents().length >= 1), "the growth was not sent")
			assert.equal(updateEvents()[0].payload.order, undefined, "an update that only grew a message carried the order")

			messages.push({ ts: 2, type: "say", say: "text", text: "Second" })
			assert.ok(await waitUntil(() => updateEvents().length >= 2), "the new message was not sent")
			assert.deepEqual(updateEvents()[1].payload.order, [1, 2], "an update that added a message did not carry the order")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})
	it("sends a command's line to the page, also when the line arrives after the command", async () => {
		const messages: Array<{ ts: number; type: string; say?: string; text: string; partial?: boolean; toolSummary?: string }> =
			[{ ts: 1, type: "say", say: "command", text: "ls -la", partial: true }]
		const { stub, manager } = await open(messages, { reportsDisplay: true, syncLabel: (held) => held })
		try {
			// Only the line changes: the command text stays the same.
			messages[0].toolSummary = "List the folder"
			assert.ok(
				await waitUntil(() => updates(stub).some((message) => message.toolSummary === "List the folder")),
				"a line that arrived after the command was not sent to the page",
			)

			messages.push({ ts: 2, type: "say", say: "command", text: "pwd", toolSummary: "Print the folder's path" })
			assert.ok(
				await waitUntil(() =>
					updates(stub).some((message) => message.ts === 2 && message.toolSummary === "Print the folder's path"),
				),
				"a command sent with its line did not carry it",
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends whole messages, not added text, to a page that has not reported the current code label", async () => {
		for (const syncLabel of [undefined, () => "4.0.0+00000000"]) {
			const messages: Array<{ ts: number; type: string; say?: string; text: string; partial?: boolean }> = [
				{ ts: 1, type: "say", say: "text", text: "Hel", partial: true },
			]
			const { stub, manager } = await open(messages, { reportsDisplay: true, syncLabel })
			try {
				assert.ok(stub.display.held, "the relay was not sent the chat display code")
				messages[0].text = "Hello wor"
				assert.ok(await waitUntil(() => updates(stub).length >= 1), "the growth was not sent")
				assert.deepEqual(
					updates(stub).map((message) => [message.text, message.append]),
					[["Hello wor", undefined]],
				)
				// Every update carries the label of the code the relay holds, and the snapshot does too.
				const labels = stub.outbound
					.filter((event) => event.kind === "update" || event.kind === "snapshot")
					.map((event) => event.payload.label)
				assert.deepEqual(labels, [stub.display.held, stub.display.held])
			} finally {
				await manager.dispose()
				await stub.close()
			}
		}
	})

	describe("an older build's chat display code put on the relay", () => {
		const OLDER = "4.0.0+aaaaaaaa+1"

		it("asks once, and Put it back sends this build's code again", async () => {
			const { stub, manager } = await open([{ ts: 1, type: "say", say: "text", text: "hello" }], { reportsDisplay: true })
			const asked: string[] = []
			manager.setDisplayDowngradeAsker(async (message) => {
				asked.push(message)
				return true
			})
			try {
				const own = stub.display.held
				assert.ok(own, "this build's code was not sent on connecting")
				stub.display.held = OLDER
				stub.deviceSends("chat-0001", "sync", { label: OLDER })
				assert.ok(await waitUntil(() => stub.display.held === own), "this build's code was not put back")
				assert.deepEqual(asked, [
					"An older Cline Cubed (v4.0.0) on another computer replaced the relay's chat display code. Put this computer's newer code back?",
				])
			} finally {
				await manager.dispose()
				await stub.close()
			}
		})

		it("Leave it leaves the older code and does not ask again about it", async () => {
			const { stub, manager } = await open([{ ts: 1, type: "say", say: "text", text: "hello" }], { reportsDisplay: true })
			const asked: string[] = []
			manager.setDisplayDowngradeAsker(async (message) => {
				asked.push(message)
				return false
			})
			try {
				stub.display.held = OLDER
				stub.deviceSends("chat-0001", "sync", { label: OLDER })
				assert.ok(await waitUntil(() => asked.length === 1), "nothing was asked")
				stub.deviceSends("chat-0001", "sync", { label: OLDER })
				await new Promise((resolve) => setTimeout(resolve, 300))
				assert.equal(asked.length, 1)
				assert.equal(stub.display.held, OLDER)
			} finally {
				await manager.dispose()
				await stub.close()
			}
		})

		it("asks nothing when the page runs this build's code or newer, or the relay already holds this build's", async () => {
			const { stub, manager } = await open([{ ts: 1, type: "say", say: "text", text: "hello" }], { reportsDisplay: true })
			const asked: string[] = []
			manager.setDisplayDowngradeAsker(async (message) => {
				asked.push(message)
				return true
			})
			try {
				stub.deviceSends("chat-0001", "sync", { label: stub.display.held })
				stub.deviceSends("chat-0001", "sync", { label: "99.0.0+aaaaaaaa" })
				stub.deviceSends("chat-0001", "sync", { label: OLDER })
				await new Promise((resolve) => setTimeout(resolve, 400))
				assert.deepEqual(asked, [])
			} finally {
				await manager.dispose()
				await stub.close()
			}
		})
	})

	it("sends added text once the page's request for the chat whole reports the current code label", async () => {
		const messages: Array<{ ts: number; type: string; say?: string; text: string; partial?: boolean }> = [
			{ ts: 1, type: "say", say: "text", text: "Hel", partial: true },
		]
		const { stub, manager } = await open(messages, { reportsDisplay: true, syncLabel: () => "4.0.0+00000000" })
		try {
			messages[0].text = "Hello wor"
			assert.ok(await waitUntil(() => updates(stub).length >= 1), "the first growth was not sent")
			stub.deviceSends("chat-0001", "sync", { label: stub.display.held })
			assert.ok(await waitUntil(() => stub.outbound.filter((event) => event.kind === "snapshot").length >= 2))
			messages[0].text = "Hello world"
			assert.ok(await waitUntil(() => updates(stub).length >= 2), "the second growth was not sent")
			assert.deepEqual(
				updates(stub).map((message) => [message.text, message.append, message.from]),
				[
					["Hello wor", undefined, undefined],
					[undefined, "ld", 9],
				],
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends added text only once every device that asked for the chat whole reports the current code label", async () => {
		const messages: Array<{ ts: number; type: string; say?: string; text: string; partial?: boolean }> = [
			{ ts: 1, type: "say", say: "text", text: "Hel", partial: true },
		]
		const { stub, manager } = await open(messages, {
			reportsDisplay: true,
			deviceSyncs: [
				{ from: "device-a", label: () => "4.0.0+00000000" },
				{ from: "device-b", label: (held) => held },
			],
		})
		try {
			// Device B, the last to ask, is current, but device A is not: a growing message goes whole.
			messages[0].text = "Hello wor"
			assert.ok(await waitUntil(() => updates(stub).length >= 1), "the first growth was not sent")
			// Device A comes back on the current label.
			stub.deviceSends("chat-0001", "sync", { label: stub.display.held }, "device-a")
			assert.ok(await waitUntil(() => stub.outbound.filter((event) => event.kind === "snapshot").length >= 3))
			messages[0].text = "Hello world"
			assert.ok(await waitUntil(() => updates(stub).length >= 2), "the second growth was not sent")
			assert.deepEqual(
				updates(stub).map((message) => [message.text, message.append, message.from]),
				[
					["Hello wor", undefined, undefined],
					[undefined, "ld", 9],
				],
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})
})

describe("RemoteControlManager a shared chat sent in pages", () => {
	type Msg = { ts: number; type: string; say?: string; text: string }
	const chat = (count: number, text = (ts: number) => `message ${ts}`): Msg[] =>
		Array.from({ length: count }, (_, i) => ({ ts: i + 1, type: "say", say: "text", text: text(i + 1) }))
	/** Opens a shared chat with its messages; a device's request for the chat whole carries `sync`. */
	const open = async (messages: Msg[], sync: Record<string, unknown>, options: { postMax?: string } = {}) => {
		const stub = await startChatRelayStub()
		stub.display.report = true
		stub.serverInfo.postMax = options.postMax ?? ""
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		manager.setChatAccess(fakeChat(messages).access)
		await manager.toggle()
		stub.deviceSends("chat-0001", "sync", { label: stub.display.held, ...sync }, "device-1")
		return { stub, manager }
	}
	const snapshots = (stub: Awaited<ReturnType<typeof startChatRelayStub>>) =>
		stub.outbound.filter((event) => event.kind === "snapshot")
	const tsOf = (messages: Array<{ ts: number }>) => messages.map((message) => message.ts)
	const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

	it("sends a page that asks for its latest messages the latest 30, says earlier ones exist, and names the request", async () => {
		const { stub, manager } = await open(chat(50), { want: "latest", requestId: "r1" })
		try {
			assert.ok(await waitUntil(() => snapshots(stub).length > 0), "no chat whole was posted")
			const snapshot = snapshots(stub)[0]
			assert.deepEqual(tsOf(snapshot.payload.messages), range(21, 50))
			assert.equal(snapshot.payload.more, true)
			assert.equal(snapshot.payload.for, "r1")
			assert.equal(snapshot.to, "device-1")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("answers a request for earlier messages with the 30 before, to the device that asked", async () => {
		const { stub, manager } = await open(chat(50), { want: "latest", requestId: "r1" })
		try {
			assert.ok(await waitUntil(() => snapshots(stub).length > 0), "no chat whole was posted")
			stub.deviceSends("chat-0001", "earlier", { before: 21, requestId: "r2" }, "device-1")
			assert.ok(
				await waitUntil(() => stub.outbound.some((event) => event.kind === "earlier")),
				"no earlier messages were posted",
			)
			const earlier = stub.outbound.find((event) => event.kind === "earlier")!
			assert.deepEqual(tsOf(earlier.payload.messages), range(1, 20))
			assert.equal(earlier.payload.more, false)
			assert.equal(earlier.payload.for, "r2")
			assert.equal(earlier.to, "device-1")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("says a request for messages before one the chat no longer has is missing", async () => {
		const { stub, manager } = await open(chat(50), { want: "latest", requestId: "r1" })
		try {
			assert.ok(await waitUntil(() => snapshots(stub).length > 0), "no chat whole was posted")
			stub.deviceSends("chat-0001", "earlier", { before: 9999, requestId: "r3" }, "device-1")
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "earlier")), "no answer was posted")
			const earlier = stub.outbound.find((event) => event.kind === "earlier")!
			assert.deepEqual([earlier.payload.for, earlier.payload.missing], ["r3", true])
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends the whole chat to a page that asks for all of it, past 300 messages", async () => {
		const { stub, manager } = await open(chat(400), { want: "all", requestId: "r4" })
		try {
			assert.ok(await waitUntil(() => snapshots(stub).length > 0), "no chat whole was posted")
			const snapshot = snapshots(stub)[0]
			assert.deepEqual(tsOf(snapshot.payload.messages), range(1, 400))
			assert.equal(snapshot.payload.more, false)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends a whole chat larger than one relay request in parts that each fit, in order", async () => {
		// 20K less a tenth is the most one request may carry.
		const limit = Math.floor(20 * 1024 * 0.9)
		const { stub, manager } = await open(
			chat(60, (ts) => `${ts} `.padEnd(1000, "x")),
			{ want: "all", requestId: "r5" },
			{ postMax: "20K" },
		)
		try {
			assert.ok(
				await waitUntil(() => {
					const parts = snapshots(stub)
					return parts.length > 0 && parts.length === parts[0].payload.parts
				}),
				"the parts did not all arrive",
			)
			const parts = snapshots(stub)
			assert.ok(parts.length > 1, "the chat whole was not split")
			assert.deepEqual(
				parts.map((part) => part.payload.part),
				range(0, parts.length - 1),
			)
			assert.ok(parts.every((part) => part.payload.for === "r5"))
			assert.ok(
				parts.every((part) => JSON.stringify({ events: [{ kind: "snapshot", payload: part.payload }] }).length < limit),
			)
			assert.deepEqual(tsOf(parts.flatMap((part) => part.payload.messages)), range(1, 60))
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("sends a page that names no request, as older page code does, the latest 300 as before", async () => {
		const { stub, manager } = await open(chat(320), {})
		try {
			assert.ok(await waitUntil(() => snapshots(stub).length > 0), "no chat whole was posted")
			assert.deepEqual(tsOf(snapshots(stub)[0].payload.messages), range(21, 320))
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("an update's order covers the latest 30 messages", async () => {
		const messages = chat(50)
		const { stub, manager } = await open(messages, { want: "latest", requestId: "r1" })
		try {
			assert.ok(await waitUntil(() => snapshots(stub).length > 0), "no chat whole was posted")
			messages.push({ ts: 51, type: "say", say: "text", text: "message 51" })
			assert.ok(await waitUntil(() => stub.outbound.some((event) => event.kind === "update")), "no update was posted")
			assert.deepEqual(stub.outbound.find((event) => event.kind === "update")!.payload.order, range(22, 51))
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})
})

describe("RemoteControlManager which window owns a shared chat", () => {
	const windowOf = (stub: Awaited<ReturnType<typeof startChatRelayStub>>, chatId: string) =>
		stub.table.records.get(chatId)?.window
	const closedChat = (access: ReturnType<typeof fakeChat>["access"]) => ({
		...access,
		view: async (chatId: string) => {
			const view = await access.view()
			return view && { ...view, isActive: false, title: chatId }
		},
		name: async (chatId: string) => ({ title: chatId, isActive: false }),
	})

	it("claims a chat for this window when the share toggle shares it, though the chat is not open here", async () => {
		const stub = await startChatRelayStub()
		stub.table.enabled = true
		const manager = freshManager()
		manager.setWindowId("test-window")
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		manager.setChatAccess(closedChat(fakeChat([]).access) as any)
		try {
			await manager.toggle()
			await manager.setChatShared("chat-0001", true)
			assert.ok(await waitUntil(() => stub.table.records.has("chat-0001")), "the chat's record was never written")
			assert.equal(windowOf(stub, "chat-0001"), "test-window")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("claims a chat for this window when /remote-control shares it", async () => {
		const stub = await startChatRelayStub()
		stub.table.enabled = true
		const manager = freshManager()
		manager.setWindowId("test-window")
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		manager.setChatAccess(closedChat(fakeChat([]).access) as any)
		try {
			const result = await manager.toggleChatSharing("chat-0001")
			assert.deepEqual(result, { shared: true, needsSetup: false })
			assert.ok(await waitUntil(() => stub.table.records.has("chat-0001")), "the chat's record was never written")
			assert.equal(windowOf(stub, "chat-0001"), "test-window")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	const ownedSetup = async (windowId = "test-window") => {
		const stub = await startChatRelayStub()
		stub.table.enabled = true
		const manager = freshManager()
		manager.setWindowId(windowId)
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		manager.setChatAccess(closedChat(fakeChat([]).access) as any)
		return { stub, manager }
	}
	const settle = () => new Promise((resolve) => setTimeout(resolve, 400))

	it("claims a shared chat once when it is opened in this window, and neither records nor polls it before", async () => {
		const { stub, manager } = await ownedSetup()
		store.shared = ["chat-0001"]
		try {
			await manager.toggle()
			await settle()
			assert.equal(stub.table.records.has("chat-0001"), false, "a window that does not hold the chat wrote its record")
			assert.equal(stub.polled.has("chat-0001"), false, "a window that does not hold the chat polled it")
			await manager.chatOpened("chat-0001")
			assert.ok(await waitUntil(() => windowOf(stub, "chat-0001") === "test-window"), "opening the chat did not claim it")
			assert.ok(await waitUntil(() => stub.polled.has("chat-0001")), "the chat's own window did not poll it")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("claims a chat opened before the link started, when the link starts", async () => {
		const { stub, manager } = await ownedSetup()
		store.shared = ["chat-0001"]
		try {
			await manager.chatOpened("chat-0001")
			await manager.toggle()
			assert.ok(await waitUntil(() => windowOf(stub, "chat-0001") === "test-window"), "the chat was not claimed")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("claims a chat whose record names no window, so it is not left with no window to answer it", async () => {
		const { stub, manager } = await ownedSetup()
		store.shared = ["chat-0001"]
		stub.table.records.set("chat-0001", { name: "chat-0001", working: false })
		try {
			await manager.toggle()
			assert.ok(await waitUntil(() => windowOf(stub, "chat-0001") === "test-window"), "the chat was not claimed")
			assert.ok(await waitUntil(() => stub.polled.has("chat-0001")), "the chat was not polled")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("holds a chat whose record names this window after a reload, with nothing remembered", async () => {
		const { stub, manager } = await ownedSetup()
		store.shared = ["chat-0001"]
		stub.table.records.set("chat-0001", { name: "chat-0001", working: false, window: "test-window" })
		try {
			await manager.toggle()
			assert.ok(await waitUntil(() => stub.polled.has("chat-0001")), "the chat's own window did not poll it")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("never polls or rewrites a chat whose record names another window", async () => {
		const { stub, manager } = await ownedSetup()
		store.shared = ["chat-0001"]
		stub.table.records.set("chat-0001", { name: "chat-0001", working: false, window: "other-window" })
		try {
			await manager.toggle()
			await settle()
			assert.equal(stub.polled.has("chat-0001"), false, "another window's chat was polled")
			assert.equal(windowOf(stub, "chat-0001"), "other-window")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("lets a chat go when another window takes it, and does not take it back while it stays open here", async () => {
		const { stub, manager } = await ownedSetup()
		store.shared = ["chat-0001"]
		// The chat stays this window's focused chat throughout, as it does while its tab stays open.
		manager.setChatAccess({
			...closedChat(fakeChat([]).access),
			name: async (chatId: string) => ({ title: chatId, isActive: true }),
		} as any)
		try {
			await manager.toggle()
			await manager.chatOpened("chat-0001")
			assert.ok(await waitUntil(() => windowOf(stub, "chat-0001") === "test-window"), "the chat was not claimed")
			// Another window opens the same chat: the last claim wins.
			stub.table.records.set("chat-0001", { name: "chat-0001", working: false, window: "other-window" })
			await settle()
			stub.polled.clear()
			// Past the 5-second check of the shared chats' names, which used to claim the focused chat again.
			await new Promise((resolve) => setTimeout(resolve, 6_000))
			assert.equal(windowOf(stub, "chat-0001"), "other-window", "the chat was taken back")
			assert.equal(stub.polled.has("chat-0001"), false, "the chat was polled after another window took it")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 15_000)

	it("polls only what it already holds when the records cannot be read", async () => {
		const { stub, manager } = await ownedSetup()
		store.shared = ["chat-0001", "chat-0002"]
		try {
			await manager.toggle()
			await manager.chatOpened("chat-0001")
			assert.ok(await waitUntil(() => stub.polled.has("chat-0001")), "the held chat was not polled")
			stub.table.failReads = true
			stub.polled.clear()
			await settle()
			assert.equal(stub.polled.has("chat-0001"), true, "the held chat stopped being polled")
			assert.equal(stub.polled.has("chat-0002"), false, "a chat this window does not hold was polled")
			assert.ok(
				vi
					.mocked(Logger.warn)
					.mock.calls.some(([line]) => String(line).includes("only the chats this window already holds")),
				"the failed read was not logged",
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("on a relay that keeps no chat records, polls only chats shared from or opened in this window", async () => {
		const { stub, manager } = await ownedSetup()
		stub.table.enabled = false
		store.shared = ["chat-0001", "chat-0002"]
		try {
			await manager.toggle()
			await manager.chatOpened("chat-0001")
			assert.ok(await waitUntil(() => stub.polled.has("chat-0001")), "the chat opened here was not polled")
			await settle()
			assert.equal(stub.polled.has("chat-0002"), false, "a chat neither shared from nor opened in this window was polled")
			await manager.setChatShared("chat-0003", true)
			assert.ok(await waitUntil(() => stub.polled.has("chat-0003")), "the chat shared from here was not polled")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})
})

describe("RemoteControlManager the window ID it gives the relay link", () => {
	const recordFor = async (windowId: string | undefined) => {
		const stub = await startChatRelayStub()
		stub.table.enabled = true
		const manager = freshManager()
		manager.setWindowId(windowId)
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		manager.setChatAccess({
			...fakeChat([]).access,
			view: async (chatId: string) => {
				const view = await fakeChat([]).access.view()
				return view && { ...view, isActive: true, title: chatId }
			},
			name: async (chatId: string) => ({ title: chatId, isActive: true }),
		} as any)
		try {
			await manager.toggle()
			await manager.setChatShared("chat-0001", true)
			assert.ok(await waitUntil(() => stub.table.records.has("chat-0001")), "the chat's record was never written")
			if (windowId) {
				assert.ok(
					await waitUntil(() => stub.table.records.get("chat-0001")?.window === windowId, 12_000),
					"the record never named the window",
				)
			} else {
				await new Promise((resolve) => setTimeout(resolve, 500))
			}
			return stub.table.records.get("chat-0001")?.window
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}

	it("hands the ID it was given to the link, which writes it on the chat's record", async () => {
		assert.equal(await recordFor("window-from-storage"), "window-from-storage")
	}, 20_000)

	it("hands the link no ID when it was given none, so the record names no window", async () => {
		assert.equal(await recordFor(undefined), undefined)
	}, 20_000)
})

describe("RemoteControlManager new chats asked for from the page", () => {
	const REQUEST = "new_0123456789abcdef01234567"
	const OTHER = "new_ffffffffffffffffffffffff"

	/** A window with one chat access that also opens and starts new chats, recording what it was asked. */
	async function newChatWindow(
		start: (chatId: string, text: string, images: string[]) => { sessionId?: string; refusal?: string },
		newChatsAllowed?: { get: () => boolean | undefined; set: (allowed: boolean) => void },
	) {
		const stub = await startChatRelayStub()
		stub.table.enabled = true
		const manager = freshManager()
		manager.setWindowId("test-window")
		if (newChatsAllowed) {
			manager.setNewChatsAllowedStore(newChatsAllowed)
		}
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		const { access, calls } = fakeChat([])
		const opened: string[] = []
		const started: Array<{ chatId: string; text: string; images: string[] }> = []
		manager.setChatAccess({
			...access,
			folder: () => "/Users/me/projects/site",
			openNewChat: async (chatId: string) => {
				opened.push(chatId)
			},
			startNewChat: async (chatId: string, text: string, images: string[]) => {
				started.push({ chatId, text, images })
				return start(chatId, text, images)
			},
			forgetNewChat: () => {},
		})
		await manager.toggle()
		return { stub, manager, calls, opened, started }
	}

	const requests = (stub: Awaited<ReturnType<typeof startChatRelayStub>>) => {
		const records = stub.table.others.get("requests") ?? new Map<string, unknown>()
		stub.table.others.set("requests", records)
		return records
	}

	it("lists this window in the windows store, with its computer and folder", async () => {
		const { stub, manager } = await newChatWindow(() => ({}))
		try {
			assert.ok(
				await waitUntil(() => stub.table.others.get("windows")?.has("test-window") === true),
				"the window was not listed",
			)
			assert.deepEqual(stub.table.others.get("windows")?.get("test-window"), {
				folder: "/Users/me/projects/site",
				computer: { name: "test-computer", kind: "laptop" },
			})
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)

	it("opens no chat for a request from a device that has not shown its key", async () => {
		// The stand-in relay reports every request as written by device-1.
		const held = vi.spyOn(RelayLink.prototype, "deviceHeld").mockImplementation((id) => id === "device-1")
		const { stub, manager, opened } = await newChatWindow(() => ({}))
		try {
			requests(stub).set(REQUEST, { window: "test-window" })
			assert.ok(await waitUntil(() => held.mock.calls.some(([id]) => id === "device-1")), "the device was never checked")
			await new Promise((resolve) => setTimeout(resolve, 300))
			assert.deepEqual(opened, [])
		} finally {
			held.mockRestore()
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)

	it("opens an empty chat for a request naming this window, shares it as waiting, and answers the page with an empty chat", async () => {
		const { stub, manager, opened } = await newChatWindow(() => ({}))
		try {
			requests(stub).set(OTHER, { window: "another-window" })
			requests(stub).set(REQUEST, { window: "test-window" })
			assert.ok(await waitUntil(() => opened.includes(REQUEST)), "no chat was opened for the request")
			assert.deepEqual(opened, [REQUEST])
			assert.equal(requests(stub).has(REQUEST), false, "the request was left on the relay")
			assert.equal(requests(stub).has(OTHER), true, "another window's request was taken")
			assert.ok(
				await waitUntil(() => stub.table.records.get(REQUEST)?.pending === true),
				"the chat's record is not marked waiting",
			)
			assert.equal(stub.table.records.get(REQUEST)?.name, "New chat")
			assert.equal(stub.table.records.get(REQUEST)?.window, "test-window")
			assert.ok(
				stub.registrations.some((entry) => entry.id === REQUEST),
				"the new chat was not registered on the relay",
			)

			stub.deviceSends(REQUEST, "sync", { requestId: "open-1", want: "latest" }, "device-1")
			assert.ok(
				await waitUntil(() => stub.outbound.some((event) => event.chatId === REQUEST && event.kind === "snapshot")),
				"the page was not answered",
			)
			const snapshot = stub.outbound.find((event) => event.chatId === REQUEST && event.kind === "snapshot")
			assert.deepEqual(snapshot?.payload.messages, [])
			assert.equal(snapshot?.payload.title, "New chat")
			assert.equal(snapshot?.payload.workspace, "/Users/me/projects/site")
			assert.equal(snapshot?.payload.for, "open-1")
			assert.equal(snapshot?.to, "device-1")
			assert.equal(snapshot?.payload.meta.images.maxPerMessage, 20)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)

	it("starts the chat with the first message and its images, shares it, and tells the page where it moved", async () => {
		const { stub, manager, opened, started } = await newChatWindow(() => ({ sessionId: "session-0001" }))
		try {
			requests(stub).set(REQUEST, { window: "test-window" })
			assert.ok(await waitUntil(() => opened.includes(REQUEST)), "no chat was opened for the request")
			// As a page does: it opens the new chat once the chat's record shows, which is after it is registered.
			assert.ok(await waitUntil(() => stub.table.records.has(REQUEST)), "the new chat was not recorded")
			const first = stub.deviceSendsImage(REQUEST, "image/jpeg", "AAAA")
			const second = stub.deviceSendsImage(REQUEST, "image/jpeg", "BBBB")
			stub.deviceSends(REQUEST, "message", { text: "Start here", imageIds: [first, second] }, "device-1")
			assert.ok(await waitUntil(() => started.length === 1), "the chat was not started")
			assert.deepEqual(started[0], {
				chatId: REQUEST,
				text: "Start here",
				images: ["data:image/jpeg;base64,AAAA", "data:image/jpeg;base64,BBBB"],
			})
			assert.ok(await waitUntil(() => store.shared.includes("session-0001")), "the started chat was not shared")
			assert.ok(
				await waitUntil(() =>
					stub.outbound.some(
						(event) => event.chatId === REQUEST && event.kind === "moved" && event.payload.to === "session-0001",
					),
				),
				"the page was not told where the chat moved",
			)
			assert.ok(await waitUntil(() => stub.table.records.get(REQUEST)?.pending === undefined), "the waiting mark stayed")

			// A page opening the new chat again after it started is told where it is, and nothing starts twice.
			const movesBefore = stub.outbound.filter((event) => event.kind === "moved").length
			stub.deviceSends(REQUEST, "sync", { requestId: "open-2" }, "device-1")
			assert.ok(await waitUntil(() => stub.outbound.filter((event) => event.kind === "moved").length > movesBefore))
			assert.equal(started.length, 1)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)

	it("logs a new chat asked for, with the device's name and the request id, and the first message's sender", async () => {
		const { stub, manager, opened } = await newChatWindow(() => ({ sessionId: "session-0001" }))
		try {
			stub.devices.push({ id: "device-1", name: "Test Phone", createdAt: 1, lastUsedAt: 1 })
			requests(stub).set(REQUEST, { window: "test-window" })
			assert.ok(await waitUntil(() => opened.includes(REQUEST)), "no chat was opened for the request")
			assert.ok(await waitUntil(() => stub.table.records.has(REQUEST)), "the new chat was not recorded")
			stub.deviceSends(REQUEST, "message", { text: "private first words" }, "device-1")
			assert.ok(await waitUntil(() => store.shared.includes("session-0001")), "the chat was not started")
			const lines = vi.mocked(Logger.record).mock.calls.map(([line]) => String(line))
			assert.ok(
				lines.includes(`Remote control: new chat ${REQUEST} asked for by the device "Test Phone"`),
				JSON.stringify(lines),
			)
			assert.ok(
				lines.includes(`Remote control: the first message of new chat ${REQUEST} from the device "Test Phone"`),
				JSON.stringify(lines),
			)
			assert.equal(
				lines.some((line) => line.includes("private first words")),
				false,
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)

	it("starts nothing for a first message whose image did not arrive, and tells the page", async () => {
		const { stub, manager, opened, started } = await newChatWindow(() => ({ sessionId: "session-0001" }))
		try {
			requests(stub).set(REQUEST, { window: "test-window" })
			assert.ok(await waitUntil(() => opened.includes(REQUEST)), "no chat was opened for the request")
			assert.ok(await waitUntil(() => stub.table.records.has(REQUEST)), "the new chat was not recorded")
			stub.deviceSends(REQUEST, "message", { text: "With a lost image", imageIds: ["0".repeat(32)] }, "device-1")
			assert.ok(
				await waitUntil(() => stub.outbound.some((event) => event.chatId === REQUEST && event.kind === "notice")),
				"the page was not told",
			)
			const notice = stub.outbound.find((event) => event.chatId === REQUEST && event.kind === "notice")
			assert.equal(notice?.payload.text, "Your message was not sent: one of its images did not arrive. Send it again.")
			assert.equal(started.length, 0)
			assert.equal(store.shared.length, 0)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)

	it("a mode or effort chosen on a chat not started yet sets what a new chat starts with", async () => {
		const { stub, manager } = await newChatWindow(() => ({}))
		const presets: Array<[string | undefined, string]> = []
		const efforts: Array<[string | undefined, string]> = []
		const auto: Array<[string | undefined, string, boolean]> = []
		const access = (manager as unknown as { chatAccess: Record<string, unknown> }).chatAccess
		access.setChatPreset = async (chatId: string | undefined, preset: string) => {
			presets.push([chatId, preset])
		}
		access.setChatEffort = async (chatId: string | undefined, effort: string) => {
			efforts.push([chatId, effort])
		}
		access.setAutoApprove = async (chatId: string | undefined, action: string, enabled: boolean) => {
			auto.push([chatId, action, enabled])
		}
		try {
			requests(stub).set(REQUEST, { window: "test-window" })
			assert.ok(await waitUntil(() => stub.table.records.has(REQUEST)), "the new chat was not recorded")
			stub.deviceSends(REQUEST, "mode", { preset: "fullAuto" }, "device-1")
			stub.deviceSends(REQUEST, "effort", { effort: "xhigh" }, "device-1")
			stub.deviceSends(REQUEST, "autoApprove", { action: "useMcp", enabled: false }, "device-1")
			assert.ok(
				await waitUntil(() => presets.length > 0 && efforts.length > 0 && auto.length > 0, 3000),
				"the page's changes did not arrive",
			)
			assert.deepEqual(
				{ presets, efforts, auto },
				{ presets: [[undefined, "fullAuto"]], efforts: [[undefined, "xhigh"]], auto: [[undefined, "useMcp", false]] },
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)

	it("tells the page why when the chat could not be started, and shares nothing", async () => {
		const { stub, manager, opened } = await newChatWindow(() => ({
			refusal: "its tab in VS Code was closed. Start another new chat.",
		}))
		try {
			requests(stub).set(REQUEST, { window: "test-window" })
			assert.ok(await waitUntil(() => opened.includes(REQUEST)), "no chat was opened for the request")
			assert.ok(await waitUntil(() => stub.table.records.has(REQUEST)), "the new chat was not recorded")
			stub.deviceSends(REQUEST, "message", { text: "Hello" }, "device-1")
			assert.ok(
				await waitUntil(() => stub.outbound.some((event) => event.chatId === REQUEST && event.kind === "notice")),
				"the page was not told",
			)
			const notice = stub.outbound.find((event) => event.chatId === REQUEST && event.kind === "notice")
			assert.equal(
				notice?.payload.text,
				"Your message was not sent: its tab in VS Code was closed. Start another new chat.",
			)
			assert.equal(store.shared.length, 0)
			assert.equal(stub.table.records.get(REQUEST)?.pending, true)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)

	it("says new chats are allowed here unless the window's stored choice says not", async () => {
		const manager = freshManager()
		assert.equal(manager.status().newChatsAllowed, true)
		let stored: boolean | undefined = false
		manager.setNewChatsAllowedStore({ get: () => stored, set: (allowed) => (stored = allowed) })
		assert.equal(manager.status().newChatsAllowed, false)
		await manager.setNewChatsAllowed(true)
		assert.equal(stored, true)
		assert.equal(manager.status().newChatsAllowed, true)
		await manager.dispose()
	})

	it("with new chats not allowed here, lists no window and opens no chat for a request naming it", async () => {
		let stored: boolean | undefined = false
		const { stub, manager, opened } = await newChatWindow(() => ({}), {
			get: () => stored,
			set: (allowed) => (stored = allowed),
		})
		try {
			requests(stub).set(REQUEST, { window: "test-window" })
			await new Promise((resolve) => setTimeout(resolve, 3_500))
			assert.equal(stub.table.others.get("windows")?.has("test-window") ?? false, false, "the window was listed")
			assert.deepEqual(opened, [])
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)

	it("removes this window's record when new chats stop being allowed here, and lists it again when they are", async () => {
		let stored: boolean | undefined
		const { stub, manager } = await newChatWindow(() => ({}), { get: () => stored, set: (allowed) => (stored = allowed) })
		try {
			assert.ok(
				await waitUntil(() => stub.table.others.get("windows")?.has("test-window") === true),
				"the window was not listed",
			)
			const status = await manager.setNewChatsAllowed(false)
			assert.equal(status.newChatsAllowed, false)
			assert.equal(stored, false)
			assert.ok(
				await waitUntil(() => stub.table.others.get("windows")?.has("test-window") !== true),
				"the window's record was not removed",
			)
			await manager.setNewChatsAllowed(true)
			assert.ok(
				await waitUntil(() => stub.table.others.get("windows")?.has("test-window") === true),
				"the window was not listed again",
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)
})

describe("RemoteControlManager the chat's mode in everything it sends, and a chat another window has taken", () => {
	const MODE = {
		preset: "acceptEdits",
		mode: "act",
		actions: { readFiles: true, editFiles: true, executeSafeCommands: false, useBrowser: true, useMcp: false },
		effortLevels: ["none", "low", "medium", "high", "xhigh"],
		presets: [],
		modes: [],
	}
	const of = (stub: Awaited<ReturnType<typeof startChatRelayStub>>, kind: string) =>
		stub.outbound.filter((event) => event.chatId === "chat-0001" && event.kind === kind)
	/** A shared chat whose mode read can be made to fail, whose name can change, and that is not the open chat. */
	const setup = async (options: { table?: boolean } = {}) => {
		const stub = await startChatRelayStub()
		stub.table.enabled = options.table === true
		const manager = freshManager()
		if (options.table) {
			manager.setWindowId("test-window")
		}
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const messages = [{ ts: 1, type: "say", say: "text", text: "hello" }]
		const { access } = fakeChat(messages)
		const chat = { title: "A chat", modeFails: false, modeReads: 0 }
		manager.setChatAccess({
			...access,
			view: async () => {
				const view = await access.view()
				return { ...view, title: chat.title, isActive: false }
			},
			name: async () => ({ title: chat.title, isActive: false }),
			chatMode: async () => {
				chat.modeReads++
				if (chat.modeFails) {
					throw new Error("the mode could not be read")
				}
				return MODE as never
			},
		} as any)
		return { stub, manager, messages, chat }
	}
	const settle = (ms = 500) => new Promise((resolve) => setTimeout(resolve, ms))

	it("puts the chat's mode in the stamp event and in the title event", async () => {
		const { stub, manager, chat } = await setup()
		try {
			await manager.toggle()
			assert.ok(await waitUntil(() => of(stub, "stamp").length === 1), "the chat's queue was never told a stamp")
			assert.equal(of(stub, "stamp")[0].payload.chatMode?.preset, "acceptEdits", "the stamp event carries no mode")
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => of(stub, "snapshot").length === 1), "no snapshot was posted")
			chat.title = "A new name"
			assert.ok(await waitUntil(() => of(stub, "title").length === 1), "no title event was posted")
			assert.equal(of(stub, "title")[0].payload.chatMode?.preset, "acceptEdits", "the title event carries no mode")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 15_000)

	it("sends the last mode it read for the chat when reading the mode fails", async () => {
		const { stub, manager, messages, chat } = await setup()
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => of(stub, "snapshot").length === 1), "no snapshot was posted")
			chat.modeFails = true
			messages.push({ ts: 2, type: "say", say: "text", text: "second" })
			assert.ok(await waitUntil(() => of(stub, "update").length === 1), "no update was posted")
			assert.equal(
				of(stub, "update")[0].payload.meta.chatMode?.preset,
				"acceptEdits",
				"the update went without the last mode read",
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 15_000)

	it("holds what it would send while the chat's mode has never been read, and sends it once the mode is read", async () => {
		const { stub, manager, chat } = await setup()
		chat.modeFails = true
		try {
			await manager.toggle()
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => chat.modeReads >= 3), "the mode was not read again")
			await settle()
			assert.equal(of(stub, "stamp").length, 0, "a stamp went without the chat's mode")
			assert.equal(of(stub, "snapshot").length, 0, "a whole chat went without the chat's mode")
			chat.modeFails = false
			assert.ok(await waitUntil(() => of(stub, "stamp").length === 1), "the stamp was never sent after the mode was read")
			assert.ok(
				await waitUntil(() => of(stub, "snapshot").length === 1),
				"the whole chat was never sent after the mode was read",
			)
			assert.equal(of(stub, "snapshot")[0].payload.meta.chatMode?.preset, "acceptEdits")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 15_000)

	it("sends nothing more for a chat another window has taken, and tells the chat's queue once that it let the chat go", async () => {
		const { stub, manager, messages } = await setup({ table: true })
		try {
			await manager.toggle()
			await manager.chatOpened("chat-0001")
			assert.ok(
				await waitUntil(() => stub.table.records.get("chat-0001")?.window === "test-window"),
				"the chat was not claimed",
			)
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => of(stub, "snapshot").length === 1), "no snapshot was posted")
			// Another window takes the chat: its record names that window from now on.
			stub.table.records.set("chat-0001", { name: "A chat", working: false, window: "other-window" })
			assert.ok(
				await waitUntil(() => of(stub, "letGo").length === 1),
				"the chat's queue was never told the chat was let go",
			)
			const sentBefore = stub.outbound.length
			messages.push({ ts: 2, type: "say", say: "text", text: "written in the other window" })
			await settle(700)
			assert.equal(of(stub, "update").length, 0, "a window that no longer answers the chat sent a change to it")
			assert.equal(of(stub, "letGo").length, 1, "the chat's queue was told more than once")
			assert.equal(stub.outbound.length, sentBefore, "something more was sent for a chat this window let go")
			// A whole chat is not sent for a chat this window does not hold.
			await (manager as any).sendSnapshot("chat-0001")
			assert.equal(of(stub, "snapshot").length, 1, "a whole chat was sent for a chat this window does not hold")
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 15_000)
})

describe("RemoteControlManager a rename from the page while the names check is reading", () => {
	it("keeps the new name on the relay when a names check that read the old name finishes after the rename", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([{ ts: 1, type: "say", say: "text", text: "hello" }])
		const chat = { title: "A chat", armed: false, waiting: false, release: () => {} }
		manager.setChatAccess({
			...access,
			view: async () => ({ ...(await access.view()), title: chat.title, isActive: false }),
			// One read can be held open after it has read the name, as a slow read of the chat's file is.
			name: async () => {
				const title = chat.title
				if (chat.armed) {
					chat.armed = false
					chat.waiting = true
					await new Promise<void>((resolve) => {
						chat.release = resolve
					})
				}
				return { title, isActive: false }
			},
			rename: async (_id: string, name: string) => {
				chat.title = name
			},
		} as any)
		const names = () => stub.registrations.filter((entry) => entry.id === "chat-0001").map((entry) => entry.name)
		try {
			await manager.toggle()
			assert.ok(await waitUntil(() => names().at(-1) === "A chat"), "the chat was never registered")
			// The next names check reads "A chat" and is held there.
			chat.armed = true
			assert.ok(await waitUntil(() => chat.waiting, 8000), "no names check read the name")
			stub.deviceSends("chat-0001", "rename", { name: "Renamed from the phone" })
			assert.ok(await waitUntil(() => names().at(-1) === "Renamed from the phone"), "the rename never reached the relay")
			chat.release()
			await new Promise((resolve) => setTimeout(resolve, 1500))
			assert.equal(names().at(-1), "Renamed from the phone", `the old name was written back: ${JSON.stringify(names())}`)
		} finally {
			chat.release()
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)
})

describe("RemoteControlManager a names check that starts while a rename from the page is being applied", () => {
	it("keeps the new name on the relay when the check read the old name during the rename and finishes after it", async () => {
		const stub = await startChatRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([{ ts: 1, type: "say", say: "text", text: "hello" }])
		const chat = {
			title: "A chat",
			renaming: false,
			heldRead: false,
			releaseRename: () => {},
			releaseRead: () => {},
		}
		manager.setChatAccess({
			...access,
			view: async () => ({ ...(await access.view()), title: chat.title, isActive: false }),
			// A read that starts while the rename is being applied reads the old name and is held open.
			name: async () => {
				const title = chat.title
				if (chat.renaming && !chat.heldRead) {
					chat.heldRead = true
					await new Promise<void>((resolve) => {
						chat.releaseRead = resolve
					})
				}
				return { title, isActive: false }
			},
			// The rename is held open before it writes the new name, as a slow write of the chat's file is.
			rename: async (_id: string, name: string) => {
				chat.renaming = true
				await new Promise<void>((resolve) => {
					chat.releaseRename = resolve
				})
				chat.title = name
				chat.renaming = false
			},
		} as any)
		const names = () => stub.registrations.filter((entry) => entry.id === "chat-0001").map((entry) => entry.name)
		try {
			await manager.toggle()
			assert.ok(await waitUntil(() => names().at(-1) === "A chat"), "the chat was never registered")
			stub.deviceSends("chat-0001", "rename", { name: "Renamed from the phone" })
			assert.ok(
				await waitUntil(() => chat.heldRead, 8000),
				"no names check read the name while the rename was being applied",
			)
			chat.releaseRename()
			assert.ok(await waitUntil(() => names().at(-1) === "Renamed from the phone"), "the rename never reached the relay")
			chat.releaseRead()
			await new Promise((resolve) => setTimeout(resolve, 1500))
			assert.equal(names().at(-1), "Renamed from the phone", `the old name was written back: ${JSON.stringify(names())}`)
		} finally {
			chat.releaseRename()
			chat.releaseRead()
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)
})

describe("RemoteControlManager what the phone sends, through the chat's second queue", () => {
	const debugLines = () => vi.mocked(Logger.debug).mock.calls.map(([line]) => String(line))
	/** A shared chat this window holds, on a relay with chat records, whose effort the phone can change. */
	const setup = async () => {
		vi.mocked(Logger.debug).mockClear()
		const stub = await startChatRelayStub()
		stub.table.enabled = true
		const manager = freshManager()
		manager.setWindowId("test-window")
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([{ ts: 1, type: "say", say: "text", text: "hello" }])
		const chat = { effort: "low", efforts: [] as string[] }
		manager.setChatAccess({
			...access,
			view: async () => {
				const view = await access.view()
				return { ...view, title: "A chat", isActive: false }
			},
			name: async () => ({ title: "A chat", isActive: false }),
			chatMode: async () =>
				({
					preset: "acceptEdits",
					mode: "act",
					actions: { readFiles: true, editFiles: true, executeSafeCommands: false, useBrowser: true, useMcp: false },
					effort: chat.effort,
					effortLevels: ["none", "low", "high"],
					presets: [],
					modes: [],
				}) as never,
			setChatEffort: async (_chatId: string | undefined, effort: string) => {
				chat.efforts.push(effort)
				chat.effort = effort
			},
		} as any)
		return { stub, manager, chat }
	}
	const snapshots = (stub: Awaited<ReturnType<typeof startChatRelayStub>>) =>
		stub.outbound.filter((event) => event.chatId === "chat-0001" && event.kind === "snapshot")

	it("applies an effort the phone sent to the chat's second queue, and logs it with its value and the queue", async () => {
		const { stub, manager, chat } = await setup()
		try {
			await manager.toggle()
			await manager.chatOpened("chat-0001")
			assert.ok(await waitUntil(() => stub.polled.has("chat-0001-phone")), "the chat's second queue was not polled")
			stub.deviceSends("chat-0001-phone", "effort", { effort: "high" })
			assert.ok(await waitUntil(() => chat.efforts.length === 1), "the effort from the second queue was not applied")
			assert.deepEqual(chat.efforts, ["high"])
			assert.ok(
				debugLines().some(
					(line) =>
						line ===
						"Remote control received a effort event for chat chat-0001 (effort high), from the chat's second queue",
				),
				`no line for the effort received; the lines were ${JSON.stringify(debugLines())}`,
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("logs a copy of the chat sent with a mode or effort other than the one sent last", async () => {
		const { stub, manager } = await setup()
		try {
			await manager.toggle()
			await manager.chatOpened("chat-0001")
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => snapshots(stub).length === 1), "no snapshot was posted")
			assert.ok(await waitUntil(() => stub.polled.has("chat-0001-phone")), "the chat's second queue was not polled")
			stub.deviceSends("chat-0001-phone", "effort", { effort: "high" })
			stub.deviceSends("chat-0001-phone", "sync", {})
			assert.ok(await waitUntil(() => snapshots(stub).length === 2), "no second snapshot was posted")
			assert.equal(snapshots(stub)[1].payload.meta.chatMode?.effort, "high")
			const sending = debugLines().filter((line) => line.startsWith("Remote control is sending chat chat-0001 with mode"))
			assert.deepEqual(sending, [
				"Remote control is sending chat chat-0001 with mode act, preset acceptEdits, effort low",
				"Remote control is sending chat chat-0001 with mode act, preset acceptEdits, effort high (was act, preset acceptEdits, effort low)",
			])
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("writes the chat's record again, naming this window, when a device asks for the chat whole", async () => {
		const { stub, manager } = await setup()
		try {
			await manager.toggle()
			await manager.chatOpened("chat-0001")
			assert.ok(
				await waitUntil(() => stub.table.records.get("chat-0001")?.window === "test-window"),
				"the chat was not claimed",
			)
			// The stored record drifted while this window still holds the chat.
			stub.table.records.set("chat-0001", { name: "stale", working: false, window: "test-window" })
			stub.deviceSends("chat-0001", "sync", {})
			assert.ok(await waitUntil(() => snapshots(stub).length === 1), "no snapshot was posted")
			assert.equal(stub.table.records.get("chat-0001")?.name, "A chat", "the drifted record was not written again")
			assert.equal(stub.table.records.get("chat-0001")?.window, "test-window")
			assert.ok(
				debugLines().some((line) => line.endsWith("renewed this window's claim on chat chat-0001")),
				"the renewed claim was not logged",
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})
})
