import { strict as assert } from "node:assert"
import { randomBytes } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, it, vi } from "vitest"
import { ExtensionRegistryInfo } from "@/registry"

const { store, hub, relay } = vi.hoisted(() => ({
	store: { enabled: false, shared: [] as string[] },
	hub: {
		mode: "ok" as "ok" | "throw" | "empty",
		starts: 0,
		closes: 0,
		lockedFor: 0,
		startDelayMs: 0,
		closeFails: false,
		onShutdown: undefined as undefined | (() => void | Promise<void>),
	},
	relay: { url: "", key: "", pollIntervalMs: 1500, computerName: "", computerIcon: "auto" },
}))

vi.mock("@cline/core", () => ({
	readRemoteControlEnabledGlobally: () => store.enabled,
	setRemoteControlEnabledGlobally: (value: boolean) => {
		store.enabled = value
	},
	readRelaySettingsGlobally: () => ({ ...relay }),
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
	ensureHubServer: async (options?: { onShutdownRequested?: () => void | Promise<void> }) => {
		hub.starts++
		hub.onShutdown = options?.onShutdownRequested
		if (hub.startDelayMs > 0) {
			await new Promise((resolve) => setTimeout(resolve, hub.startDelayMs))
		}
		// Another Hub still holds the lock for this many more starts, as the SDK refuses it.
		if (hub.lockedFor > 0) {
			hub.lockedFor--
			const error = new Error(
				"Hub instance lock is held by a live Hub: /tmp/production.json.instance.lock. Connect to the running Hub or diagnose it; never replace it.",
			)
			error.name = "HubLockHeldError"
			throw error
		}
		if (hub.mode === "throw") {
			throw new Error("EADDRINUSE: address already in use 127.0.0.1:25443")
		}
		if (hub.mode === "empty") {
			return { url: "ws://127.0.0.1:25443/hub", action: "started" as const }
		}
		return {
			url: "ws://127.0.0.1:25443/hub",
			action: "started" as const,
			server: {
				host: "127.0.0.1",
				port: 25443,
				url: "ws://127.0.0.1:25443/hub",
				authToken: "test-token",
				beginClose: () => ({ transportStopped: Promise.resolve(), closed: Promise.resolve() }),
				close: async () => {
					hub.closes++
					if (hub.closeFails) {
						throw new Error("the hub would not close")
					}
				},
			},
		}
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
	hub.mode = "ok"
	hub.starts = 0
	hub.closes = 0
	hub.lockedFor = 0
	hub.startDelayMs = 0
	hub.closeFails = false
	hub.onShutdown = undefined
	vi.mocked(Logger.warn).mockClear()
	vi.mocked(Logger.record).mockClear()
	relay.url = ""
	relay.key = ""
	relay.pollIntervalMs = 1500
	relay.computerName = ""
	relay.computerIcon = "auto"
	return new RemoteControlManager()
}

describe("RemoteControlManager", () => {
	it("stays disconnected when the stored choice is off, and starts no hub", async () => {
		const manager = freshManager()
		const status = await manager.ensureRestored()

		assert.equal(status.state, "disconnected")
		assert.equal(status.enabled, false)
		assert.equal(status.url, "")
		assert.equal(hub.starts, 0)
	})

	it("brings the hub up when the stored choice was left on", async () => {
		const manager = freshManager()
		store.enabled = true

		const status = await manager.ensureRestored()

		assert.equal(status.state, "connected")
		assert.equal(status.enabled, true)
		assert.equal(status.url, "ws://127.0.0.1:25443/hub")
		assert.equal(hub.starts, 1)
	})

	it("reads the stored choice once per process", async () => {
		const manager = freshManager()
		await manager.ensureRestored()
		store.enabled = true
		const second = await manager.ensureRestored()

		assert.equal(second.state, "disconnected")
		assert.equal(hub.starts, 0)
	})

	it("toggle turns the mode on, persists it, and reports the confirmed state", async () => {
		const manager = freshManager()
		await manager.ensureRestored()

		const status = await manager.toggle()

		assert.equal(status.state, "connected")
		assert.equal(status.enabled, true)
		assert.equal(store.enabled, true)
	})

	it("toggle again turns the mode off and closes the hub it opened", async () => {
		const manager = freshManager()
		await manager.toggle()

		const status = await manager.toggle()

		assert.equal(status.state, "disconnected")
		assert.equal(status.enabled, false)
		assert.equal(status.url, "")
		assert.equal(store.enabled, false)
		assert.equal(hub.closes, 1)
	})

	it("reports a named failure when the hub cannot start, and keeps the stored choice", async () => {
		const manager = freshManager()
		hub.mode = "throw"

		const status = await manager.toggle()

		assert.equal(status.state, "failed")
		assert.equal(status.enabled, true)
		assert.equal(status.error, "EADDRINUSE: address already in use 127.0.0.1:25443")
		assert.equal(status.url, "")
		assert.equal(store.enabled, true)
	})

	it("reports a failure when the hub answers without a running server", async () => {
		const manager = freshManager()
		hub.mode = "empty"

		const status = await manager.toggle()

		assert.equal(status.state, "failed")
		assert.equal(status.error, "The hub reported no running server.")
	})

	it("joins one in-flight toggle rather than racing a start against a stop", async () => {
		const manager = freshManager()

		const [first, second] = await Promise.all([manager.toggle(), manager.toggle()])

		assert.equal(hub.starts, 1)
		assert.equal(first.state, "connected")
		assert.deepEqual(second, first)
	})

	it("dispose stops the transport without erasing the choice the next activation reads", async () => {
		const manager = freshManager()
		await manager.toggle()

		await manager.dispose()

		assert.equal(hub.closes, 1)
		assert.equal(store.enabled, true)
		assert.equal(manager.status().state, "disconnected")
	})
})

describe("RemoteControlManager starting while another Hub still holds its lock", () => {
	const lockManager = (lockWaitMs: number) => {
		freshManager()
		return new RemoteControlManager({ lockWaitMs, lockRetryMs: 20 })
	}

	it("waits for the lock, showing Connecting, then connects without a toggle", async () => {
		const manager = lockManager(2_000)
		store.enabled = true
		hub.lockedFor = 2
		const restoring = manager.ensureRestored()
		await new Promise((resolve) => setTimeout(resolve, 5))
		const waiting = manager.status()
		const done = await restoring
		assert.deepEqual(
			{ waiting: [waiting.state, waiting.error], done: [done.state, done.error, done.enabled], starts: hub.starts },
			{
				waiting: ["connecting", "Waiting for the previous session to close"],
				done: ["connected", "", true],
				starts: 3,
			},
		)
		await manager.dispose()
	})

	it("names another window once the wait runs out", async () => {
		const manager = lockManager(100)
		store.enabled = true
		hub.lockedFor = 1_000
		const done = await manager.ensureRestored()
		assert.deepEqual(
			[done.state, done.error, done.enabled],
			[
				"failed",
				"Remote control is already running in another VS Code window. Turn it off there, then turn it on here.",
				true,
			],
		)
		await manager.dispose()
	})

	it("Off during the wait ends it, and no start runs after", async () => {
		const manager = lockManager(2_000)
		store.enabled = true
		hub.lockedFor = 1_000
		const restoring = manager.ensureRestored()
		await new Promise((resolve) => setTimeout(resolve, 50))
		const off = await manager.setEnabled(false)
		await restoring
		const startsAfterOff = hub.starts
		await new Promise((resolve) => setTimeout(resolve, 100))
		assert.deepEqual(
			{ state: off.state, enabled: off.enabled, stored: store.enabled, moreStarts: hub.starts - startsAfterOff },
			{ state: "disconnected", enabled: false, stored: false, moreStarts: 0 },
		)
		await manager.dispose()
	})

	it("fails at once on any other error, without waiting", async () => {
		const manager = lockManager(2_000)
		store.enabled = true
		hub.mode = "throw"
		const started = Date.now()
		const done = await manager.ensureRestored()
		assert.deepEqual([done.state, hub.starts, Date.now() - started < 500], ["failed", 1, true])
		assert.match(done.error, /EADDRINUSE/)
		await manager.dispose()
	})

	it("logs a close that fails on a hub started just as Remote Control was turned off, and still settles as Off", async () => {
		const manager = lockManager(2_000)
		store.enabled = true
		hub.startDelayMs = 150
		hub.closeFails = true
		const restoring = manager.ensureRestored()
		await new Promise((resolve) => setTimeout(resolve, 40))
		await manager.setEnabled(false)
		const done = await restoring
		assert.deepEqual([done.state, done.enabled, hub.closes], ["disconnected", false, 1])
		assert.ok(
			vi
				.mocked(Logger.warn)
				.mock.calls.some(
					([line]) => String(line) === "Remote control could not close the hub it opened: the hub would not close",
				),
			"the failed close was not logged",
		)
		await manager.dispose()
	})
})

/** A relay that answers the handshake and registers a session, so the manager's link can be proven. */
function startRelayStub(
	options: { healthDelayMs?: number } = {},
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
			json(200, { version: ExtensionRegistryInfo.version, sessions: [], dataDir: "/home/relay/.cline-cubed-relay/abc" })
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
				close: () => new Promise<void>((done) => server.close(() => done())),
			})
		})
	})
}

describe("RemoteControlManager relay link", () => {
	it("reports no relay state at all when none is configured", async () => {
		const manager = freshManager()
		const status = await manager.toggle()

		assert.equal(status.state, "connected")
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

	it("stops the relay link and shows the line when another window closes the hub", async () => {
		const stub = await startRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"

		try {
			const started = await manager.toggle()
			assert.equal(started.relayState, "connected", JSON.stringify(started))
			assert.ok(hub.onShutdown, "the hub was not given a shutdown notice")

			await hub.onShutdown?.()

			const status = manager.status()
			assert.equal(status.state, "failed")
			assert.equal(status.error, "Remote Control is running in another window.")
			assert.equal(status.relayState, "", "the relay link was not stopped")
			assert.equal(status.enabled, true, "the stored choice must stay on")
			assert.equal(store.enabled, true)
			assert.equal(
				vi.mocked(Logger.warn).mock.calls.filter(([line]) => String(line).includes("closed by another window")).length,
				1,
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	})

	it("does not show the line when this window stops the hub itself", async () => {
		const stub = await startRelayStub()
		const manager = freshManager()
		relay.url = stub.url
		relay.key = "test-key"

		try {
			await manager.toggle()
			const stopped = await manager.toggle()
			assert.equal(stopped.state, "disconnected")
			assert.equal(stopped.error, "")
			await hub.onShutdown?.()
			assert.equal(manager.status().state, "disconnected")
			assert.equal(manager.status().error, "")
			assert.equal(
				vi.mocked(Logger.warn).mock.calls.filter(([line]) => String(line).includes("closed by another window")).length,
				0,
			)
			await manager.toggle()
			await manager.dispose()
			assert.equal(
				vi.mocked(Logger.warn).mock.calls.filter(([line]) => String(line).includes("closed by another window")).length,
				0,
			)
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
			await new Promise((resolve) => setTimeout(resolve, 600))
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
		records: new Map<string, { name?: string; working?: boolean; window?: string; pending?: boolean }>(),
		// The other stores it keeps (`windows`, `requests`), by store name and record id.
		others: new Map<string, Map<string, unknown>>(),
	}
	// Every name a chat was registered under, in order.
	const registrations: Array<{ id: string; name: string }> = []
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
			if (request.method === "GET") {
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
		setAutoApprove: async (_action: string, _enabled: boolean) => {},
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
		access.setAutoApprove = async (action: string, enabled: boolean) => {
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

type SentMessage = { ts: number; type: string; ask?: string; say?: string; text?: string; append?: string; from?: number }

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

	it("claims a shared chat for this window when it is opened in this window's chat view, and not before", async () => {
		const stub = await startChatRelayStub()
		stub.table.enabled = true
		const manager = freshManager()
		manager.setWindowId("test-window")
		relay.url = stub.url
		relay.key = "test-key"
		relay.pollIntervalMs = 40
		store.shared = ["chat-0001"]
		const { access } = fakeChat([])
		let open = false
		manager.setChatAccess({
			...access,
			view: async (chatId: string) => {
				const view = await access.view()
				return view && { ...view, isActive: open, title: chatId }
			},
			name: async (chatId: string) => ({ title: chatId, isActive: open }),
		} as any)
		try {
			await manager.toggle()
			assert.ok(await waitUntil(() => stub.table.records.has("chat-0001")), "the chat's record was never written")
			assert.equal(windowOf(stub, "chat-0001"), undefined, "claimed before it was opened here")
			open = true
			assert.ok(
				await waitUntil(() => windowOf(stub, "chat-0001") === "test-window", 12_000),
				"opening the chat did not claim it",
			)
		} finally {
			await manager.dispose()
			await stub.close()
		}
	}, 20_000)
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
