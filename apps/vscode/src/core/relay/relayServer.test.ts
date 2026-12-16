import { strict as assert } from "node:assert"
import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, it } from "vitest"
import { buildRelayInstaller, createInstallToken } from "./relayBundle"

/**
 * The relay's own behaviour, proven against the generated index.php running under PHP's built-in
 * server: pairing, devices, and which side may read and write each direction of a chat's queues.
 * Skipped where no PHP is installed.
 */
const hasPhp = (() => {
	try {
		execFileSync("php", ["-v"], { stdio: "ignore" })
		return true
	} catch {
		return false
	}
})()

// Minted the way Get installer mints it, so no fixed token sits in the repository.
const TOKEN = createInstallToken()
const SETTING_CREDENTIAL = "not-for-anyone-to-read"
// PHP keeps this as given in a switch setting; it has no "=", which PHP's -d would cut it at.
const SETTING_NOT_A_NAME = "tcp://127.0.0.1:6379?auth:also-not-for-anyone"

const freePort = () =>
	new Promise<number>((resolve) => {
		const server = createServer()
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as { port: number }
			server.close(() => resolve(port))
		})
	})

describe.skipIf(!hasPhp)("relay index.php under PHP", () => {
	let root = ""
	let dataDir = ""
	let php: ChildProcess | undefined
	let base = ""
	let key = ""

	const call = async (
		route: string,
		options: { method?: string; body?: unknown; key?: string; cookie?: string; query?: string } = {},
	) => {
		const headers: Record<string, string> = {}
		if (options.key) {
			headers.Authorization = `Bearer ${options.key}`
		}
		if (options.cookie) {
			headers.Cookie = options.cookie
		}
		if (options.body !== undefined) {
			headers["Content-Type"] = "application/json"
		}
		const response = await fetch(`${base}/relay/index.php?route=${encodeURIComponent(route)}${options.query ?? ""}`, {
			method: options.method ?? "GET",
			headers,
			body: options.body === undefined ? undefined : JSON.stringify(options.body),
		})
		const text = await response.text()
		return { status: response.status, body: text ? JSON.parse(text) : {}, setCookie: response.headers.getSetCookie() }
	}

	/** Pairs a new device and answers the cookie it was given. */
	const pairDevice = async () => {
		const code = await call("pair-code", { method: "POST", key })
		assert.equal(code.status, 200)
		const paired = await call("pair", { method: "POST", body: { code: code.body.code, name: "test device" } })
		assert.equal(paired.status, 200, JSON.stringify(paired.body))
		const cookie = paired.setCookie.find((line) => line.startsWith("cline_cubed_device="))
		assert.ok(cookie, "pairing set no device cookie")
		return { code: code.body.code as string, cookie: cookie.split(";")[0] }
	}

	beforeAll(async () => {
		root = mkdtempSync(path.join(tmpdir(), "relay-php-"))
		dataDir = path.join(root, "data-outside")
		mkdirSync(path.join(root, "relay"))
		mkdirSync(dataDir)
		writeFileSync(path.join(root, "relay", "index.php"), buildRelayInstaller("9.9.9", TOKEN))
		const port = await freePort()
		base = `http://127.0.0.1:${port}`
		// For the server-details tests below: a credential in a setting outside the relay's list (where
		// PHP has mysqli), and something that is not a switch in a switch setting on it.
		const settings = ["-d", `mysqli.default_pw=${SETTING_CREDENTIAL}`, "-d", `ignore_user_abort=${SETTING_NOT_A_NAME}`]
		php = spawn("php", [...settings, "-S", `127.0.0.1:${port}`, "-t", root], {
			env: { ...process.env, CLINE_RELAY_DATA_DIR: dataDir },
			stdio: "ignore",
		})
		const deadline = Date.now() + 5000
		while (Date.now() < deadline) {
			try {
				await fetch(`${base}/relay/index.php?route=health`)
				break
			} catch {
				await new Promise((resolve) => setTimeout(resolve, 50))
			}
		}
		const install = await fetch(`${base}/relay/`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: `token=${TOKEN}`,
		})
		assert.equal(install.status, 200)
		key = readFileSync(path.join(dataDir, "relay.key"), "utf8").trim()
	})

	afterAll(() => {
		php?.kill()
		rmSync(root, { recursive: true, force: true })
	})

	it("lists what it can do in health, with no credential", async () => {
		const health = await call("health")
		assert.equal(health.status, 200)
		assert.deepEqual(health.body.abilities, [
			"server",
			"files",
			"assets",
			"headers",
			"page",
			"devices",
			"key",
			"check",
			"table",
			"stores",
			"rights",
			"asset-types-by-name",
			"labelled-headers",
		])
		// What a table's rules may say, so Cline Cubed knows what this relay understands.
		assert.deepEqual(health.body.stores, {
			shapes: ["value", "records", "stream", "file"],
			who: ["key", "owner", "right", "devices"],
		})
	})

	it("takes a table of settings and stores from the relay key, and refuses one that breaks a rule, leaving the one in force", async () => {
		assert.equal((await call("table")).status, 401)
		const before = await call("table", { key })
		assert.equal(before.status, 200)
		assert.deepEqual(before.body.table, { settings: {}, stores: {} })
		assert.deepEqual(before.body.settings.pairCodeSeconds, { value: 600, default: 600, least: 60, most: 3600 })
		assert.deepEqual(before.body.ceilings, {
			stores: 64,
			items: 10000,
			itemBytes: 1000000,
			seconds: 31536000,
			totalBytes: 200000000,
		})
		const notes = { shape: "value", read: "right:read", write: "key", seconds: 3600, max: 1000 }
		try {
			const set = await call("table", {
				method: "POST",
				key,
				body: { settings: { pairCodeSeconds: 120 }, stores: { notes } },
			})
			assert.equal(set.status, 200, JSON.stringify(set.body))
			// The relay uses the setting: a pairing code now lasts two minutes.
			assert.equal((await call("pair-code", { method: "POST", key })).body.expiresInSeconds, 120)
			// A setting outside its range, or one the file does not have, is passed over for the default.
			await call("table", {
				method: "POST",
				key,
				body: { settings: { pairCodeSeconds: 59, anything: 1 }, stores: { notes } },
			})
			assert.equal((await call("pair-code", { method: "POST", key })).body.expiresInSeconds, 600)
			await call("table", { method: "POST", key, body: { settings: { pairCodeSeconds: 120 }, stores: { notes } } })

			const many: Record<string, unknown> = {}
			for (let i = 0; i < 65; i++) {
				many[`s${i}`] = notes
			}
			const broken: Array<[string, unknown]> = [
				["a rule that means anyone", { stores: { notes: { ...notes, read: "anyone" } } }],
				["a rule that means the public", { stores: { notes: { ...notes, write: "public" } } }],
				["a shape the file does not have", { stores: { notes: { ...notes, shape: "queue" } } }],
				["an item kept longer than a year", { stores: { notes: { ...notes, seconds: 31536001 } } }],
				["a value larger than the ceiling", { stores: { notes: { ...notes, max: 1000001 } } }],
				["more stores than the ceiling", { stores: many }],
				["a name not shaped like one", { stores: { "Bad Name": notes } }],
				["a field the file does not have", { stores: { notes: { ...notes, run: "phpinfo" } } }],
				["an owner rule on a value", { stores: { notes: { ...notes, write: "owner" } } }],
				["something beside settings and stores", { stores: { notes }, code: "x" }],
			]
			for (const [why, table] of broken) {
				const refused = await call("table", { method: "POST", key, body: table })
				assert.deepEqual([refused.status, refused.body.error], [400, "invalid_table"], why)
			}
			const after = await call("table", { key })
			assert.deepEqual(
				after.body.table,
				{ settings: { pairCodeSeconds: 120 }, stores: { notes } },
				"a refused table changed the one in force",
			)
		} finally {
			rmSync(path.join(dataDir, "table.json"), { force: true })
		}
	})

	it("marks each event a paired device sends with that device, and hands a device only what is meant for it", async () => {
		const id = "chat-addressed-01"
		assert.equal((await call("session", { method: "POST", key, body: { id, name: "Addressed" } })).status, 200)
		const first = await pairDevice()
		const second = await pairDevice()
		const devices = (await call("devices", { key })).body.devices as Array<{ id: string; createdAt: number }>
		const firstId = devices.at(-2)?.id as string
		const secondId = devices.at(-1)?.id as string

		// A device cannot claim to be another: "from" is set by the relay.
		const sent = await call(`session/${id}/inbound`, {
			method: "POST",
			cookie: first.cookie,
			body: { events: [{ kind: "message", payload: { text: "hi" }, sentAt: 1, from: secondId }] },
		})
		assert.equal(sent.status, 200)
		const read = await call(`session/${id}/inbound`, { key })
		assert.deepEqual(
			(read.body.events as Array<{ from?: string }>).map((event) => event.from),
			[firstId],
		)

		await call(`session/${id}/outbound`, {
			method: "POST",
			key,
			body: {
				events: [
					{ kind: "note", payload: { n: 1 }, sentAt: 2 },
					{ kind: "note", payload: { n: 2 }, sentAt: 3, to: secondId },
				],
			},
		})
		const seen = async (cookie: string) =>
			((await call(`session/${id}/outbound`, { cookie })).body.events as Array<{ payload: { n: number } }>).map(
				(event) => event.payload.n,
			)
		assert.deepEqual(await seen(first.cookie), [1])
		assert.deepEqual(await seen(second.cookie), [1, 2])
		await call(`session/${id}/remove`, { method: "POST", key })
	})

	it("unpairs every device at once, to the relay key only", async () => {
		const { cookie } = await pairDevice()
		assert.equal((await call("devices/remove-all", { method: "POST", cookie })).status, 401)
		const removed = await call("devices/remove-all", { method: "POST", key })
		assert.equal(removed.status, 200)
		assert.ok(removed.body.removed >= 1)
		assert.equal((await call("chats", { cookie })).status, 401)
		assert.deepEqual((await call("devices", { key })).body.devices, [])
	})

	it("replaces its key in two steps, keeping the old key in force until the new one confirms it", async () => {
		assert.equal((await call("key/replace", { method: "POST" })).status, 401)
		const replaced = await call("key/replace", { method: "POST", key })
		assert.equal(replaced.status, 200)
		const next = replaced.body.key as string
		assert.match(next, /^[a-f0-9]{64}$/)
		assert.equal((await call("status", { key })).status, 200, "the old key works until the new one is confirmed")
		assert.equal((await call("key/confirm", { method: "POST", key })).status, 401, "only the new key confirms")
		const confirmed = await call("key/confirm", { method: "POST", key: next })
		assert.equal(confirmed.status, 200)
		assert.equal((await call("status", { key })).status, 401, "the old key stops working")
		assert.equal((await call("status", { key: next })).status, 200)
		assert.equal(readFileSync(path.join(dataDir, "relay.key"), "utf8").trim(), next)
		assert.equal(statSync(path.join(dataDir, "relay.key")).mode & 0o777, 0o600)
		key = next
	})

	it("checks itself for the relay key: writing, locking, its files and its recent failures", async () => {
		assert.equal((await call("check")).status, 401)
		const check = await call("check", { key })
		assert.equal(check.status, 200)
		assert.equal(check.body.writes, true)
		assert.equal(check.body.locks, true)
		const names = (check.body.files as Array<{ name: string; size: number }>).map((file) => file.name)
		assert.ok(names.includes("relay.key"))
		assert.ok(!names.some((name) => name.startsWith("check-")), "the write probe leaves nothing behind")
		assert.ok(Array.isArray(check.body.failures))
	})

	it("keeps one copy of the chat display code and has no route to put an earlier one back", async () => {
		try {
			await call("display", { method: "POST", key, body: { version: "9.9.20", html: "<p>first</p>" } })
			await call("display", { method: "POST", key, body: { version: "9.9.21", html: "<p>second</p>" } })
			assert.ok(!existsSync(path.join(dataDir, "display-previous.json")), "an earlier copy was kept")
			const restore = await call("display/restore", { method: "POST", key })
			assert.deepEqual([restore.status, restore.body.error], [404, "unknown_route"])
			// Cline Cubed puts a page back by sending it again.
			await call("display", { method: "POST", key, body: { version: "9.9.20", html: "<p>first</p>" } })
			assert.ok((await (await fetch(`${base}/relay/`)).text()).includes("<p>first</p>"))
		} finally {
			rmSync(path.join(dataDir, "display.json"), { force: true })
		}
	})

	it("serves code sent as a whole page with nothing of its own around it, and wraps code sent alone", async () => {
		const whole = "<!doctype html><html><head><title>Sent whole</title></head><body><p>the whole page</p></body></html>"
		try {
			const sent = await call("display", { method: "POST", key, body: { version: "9.9.10", html: whole, whole: true } })
			assert.equal(sent.status, 200)
			const page = await fetch(`${base}/relay/`)
			assert.equal(page.status, 200)
			assert.equal(await page.text(), whole)

			const alone = await call("display", {
				method: "POST",
				key,
				body: { version: "9.9.11", html: "<p>the code alone</p>" },
			})
			assert.equal(alone.status, 200)
			const wrapped = await (await fetch(`${base}/relay/`)).text()
			assert.ok(wrapped.startsWith("<!doctype html>"))
			assert.ok(wrapped.includes('<div class="brand">'), "the relay's own shell is around it")
			assert.ok(wrapped.includes("<p>the code alone</p>"))
		} finally {
			rmSync(path.join(dataDir, "display.json"), { force: true })
		}
	})

	it("keeps a chat's name and working state as it is told them, and does not read them out of events", async () => {
		const { cookie } = await pairDevice()
		const id = "chat-summary-01"
		assert.equal((await call("session", { method: "POST", key, body: { id, name: "Named at sharing" } })).status, 200)
		const listed = async () =>
			((await call("chats", { cookie })).body.chats as Array<{ id: string; name: string; working: boolean }>).find(
				(chat) => chat.id === id,
			)
		// Events that state a name and a working state, with nothing said beside them.
		const eventsOnly = await call(`session/${id}/outbound`, {
			method: "POST",
			key,
			body: {
				events: [
					{ kind: "title", payload: { title: "Named inside an event" }, sentAt: 1 },
					{ kind: "working", payload: { working: true }, sentAt: 2 },
					{ kind: "snapshot", payload: { title: "Named inside a snapshot", working: true }, sentAt: 3 },
				],
			},
		})
		assert.equal(eventsOnly.status, 200)
		assert.equal(eventsOnly.body.accepted, 3)
		assert.deepEqual([(await listed())?.name, (await listed())?.working], ["Named at sharing", false])

		// Nor does it take them from anything sent beside the events: a chat's name on the relay is the
		// one it was registered under, and registering again is how it changes.
		const beside = await call(`session/${id}/outbound`, {
			method: "POST",
			key,
			body: { events: [{ kind: "update", payload: {}, sentAt: 4 }], summary: { name: "Told its name", working: true } },
		})
		assert.equal(beside.status, 200)
		assert.deepEqual([(await listed())?.name, (await listed())?.working], ["Named at sharing", false])
		await call("session", { method: "POST", key, body: { id, name: "Registered again" } })
		assert.equal((await listed())?.name, "Registered again")
		await call(`session/${id}/remove`, { method: "POST", key })
	})

	/** A request whose body is raw bytes, as files and assets are sent. */
	const raw = (route: string, init: { method?: string; key?: boolean; cookie?: string; body?: Blob | string } = {}) =>
		fetch(`${base}/relay/index.php?route=${route}`, {
			method: init.method ?? "GET",
			headers: {
				...(init.key ? { Authorization: `Bearer ${key}` } : {}),
				...(init.cookie ? { Cookie: init.cookie } : {}),
				...(init.body !== undefined ? { "Content-Type": "application/octet-stream" } : {}),
			},
			body: init.body,
		})

	it("keeps a file a paired device leaves, and hands it to the relay key once", async () => {
		const { cookie } = await pairDevice()
		const bytes = new Uint8Array([0, 255, 1, 254, 10, 13, 0, 60, 63, 112, 104, 112])
		const left = await raw(`files&type=${encodeURIComponent("image/jpeg")}`, {
			method: "POST",
			cookie,
			body: new Blob([bytes.buffer as ArrayBuffer]),
		})
		assert.equal(left.status, 200)
		const { id, size, expiresInSeconds } = (await left.json()) as { id: string; size: number; expiresInSeconds: number }
		assert.match(id, /^[a-f0-9]{32}$/)
		assert.equal(size, bytes.length)
		assert.equal(expiresInSeconds, 3600)
		// Kept as data under a name the relay made.
		assert.ok(existsSync(path.join(dataDir, `stored-${id}.bin`)))
		assert.ok(!readdirSync(dataDir).some((name) => name.endsWith(".php")))

		const refused = await raw(`files/${id}`, { cookie })
		assert.equal(refused.status, 401, "a paired device cannot fetch a file")
		const fetched = await raw(`files/${id}`, { key: true })
		assert.equal(fetched.status, 200)
		assert.equal(fetched.headers.get("x-file-type"), "image/jpeg")
		assert.deepEqual(new Uint8Array(await fetched.arrayBuffer()), bytes)
		assert.ok(!existsSync(path.join(dataDir, `stored-${id}.bin`)), "gone from the disk once fetched")
		const again = await raw(`files/${id}`, { key: true })
		assert.equal(again.status, 404)
	})

	it("refuses a file from a browser that is not paired, an empty file, and a type that is not one", async () => {
		const unpaired = await raw(`files&type=${encodeURIComponent("image/png")}`, { method: "POST", body: "x" })
		assert.equal(unpaired.status, 401)
		const empty = await raw(`files&type=${encodeURIComponent("image/png")}`, { method: "POST", key: true, body: "" })
		assert.equal(empty.status, 400)
		assert.equal(((await empty.json()) as { error: string }).error, "empty_file")
		const badType = await raw(`files&type=${encodeURIComponent("../../index.php")}`, { method: "POST", key: true, body: "x" })
		assert.equal(badType.status, 400)
		assert.equal(((await badType.json()) as { error: string }).error, "invalid_file_type")
	})

	it("drops a file nobody fetched within its hour", async () => {
		const left = await raw(`files&type=${encodeURIComponent("text/plain")}`, {
			method: "POST",
			key: true,
			body: "kept an hour",
		})
		const { id } = (await left.json()) as { id: string }
		const index = path.join(dataDir, "stored.json")
		const files = JSON.parse(readFileSync(index, "utf8")) as Record<string, { expiresAt: number }>
		files[id].expiresAt = Math.floor(Date.now() / 1000) - 1
		writeFileSync(index, JSON.stringify(files))
		const fetched = await raw(`files/${id}`, { key: true })
		assert.equal(fetched.status, 404)
		assert.ok(!existsSync(path.join(dataDir, `stored-${id}.bin`)))
	})

	it("refuses a file when it already holds as much as it keeps at once", async () => {
		const index = path.join(dataDir, "stored.json")
		const before = readFileSync(index, "utf8")
		const filler = "f".repeat(32)
		writeFileSync(
			index,
			JSON.stringify({
				[filler]: { type: "text/plain", size: 200_000_000, expiresAt: Math.floor(Date.now() / 1000) + 600 },
			}),
		)
		try {
			const left = await raw(`files&type=${encodeURIComponent("text/plain")}`, {
				method: "POST",
				key: true,
				body: "one more",
			})
			assert.equal(left.status, 413)
			assert.equal(((await left.json()) as { error: string }).error, "file_store_full")
		} finally {
			writeFileSync(index, before)
		}
	})

	// ---- The table's stores --------------------------------------------------------------------------

	/** Puts a table in force for one test, and takes it away after. */
	const withTable = async (
		table: { settings?: Record<string, unknown>; stores?: Record<string, unknown> },
		run: () => Promise<void>,
	) => {
		const set = await call("table", { method: "POST", key, body: { settings: {}, stores: {}, ...table } })
		assert.equal(set.status, 200, JSON.stringify(set.body))
		try {
			await run()
		} finally {
			rmSync(path.join(dataDir, "table.json"), { force: true })
			for (const file of readdirSync(dataDir)) {
				if (file.startsWith("store-")) {
					rmSync(path.join(dataDir, file), { force: true })
				}
			}
		}
	}
	/** Pairs a device and answers its cookie and the id the relay gave it. */
	const pairKnownDevice = async () => {
		const before = new Set(
			((await call("devices", { key })).body.devices as Array<{ id: string }>).map((device) => device.id),
		)
		const { cookie } = await pairDevice()
		const added = ((await call("devices", { key })).body.devices as Array<{ id: string }>).find(
			(device) => !before.has(device.id),
		)
		assert.ok(added, "the new device is not listed")
		return { cookie, id: added.id }
	}

	it("keeps a value and a set of records as the table says, each read and written only by whom its rule names", async () => {
		const a = await pairKnownDevice()
		const b = await pairKnownDevice()
		const stores = {
			notes: { shape: "value", read: "right:read", write: "key", seconds: 3600, max: 1000 },
			presence: { shape: "records", read: "key", write: "owner", seconds: 120, max: 50 },
			mine: { shape: "records", read: "owner", write: "owner", seconds: 3600, max: 50 },
			"only-a": { shape: "value", read: `devices:${a.id}`, write: "key", seconds: 3600, max: 1000 },
		}
		await withTable({ stores }, async () => {
			// A value: the key writes it, a paired device reads it and may not write it.
			assert.equal((await call("store/notes", { cookie: a.cookie })).body.value, null)
			assert.equal((await call("store/notes", { method: "POST", key, body: { value: { a: 1 } } })).status, 200)
			assert.deepEqual((await call("store/notes", { cookie: a.cookie })).body.value, { a: 1 })
			const refused = await call("store/notes", { method: "POST", cookie: a.cookie, body: { value: 2 } })
			assert.deepEqual([refused.status, refused.body.error], [403, "not_allowed"])
			assert.equal((await call("store/notes", { method: "POST", key, body: { value: "x".repeat(1001) } })).status, 400)

			// Records written by their owner: each device's record goes under the device's own id,
			// whatever id it names, and only the key reads the set.
			await call("store/presence/anything", { method: "POST", cookie: a.cookie, body: { value: { here: true } } })
			await call(`store/presence/${a.id}`, { method: "POST", cookie: b.cookie, body: { value: { here: "b" } } })
			const present = (await call("store/presence", { key })).body.records
			assert.deepEqual(Object.keys(present).sort(), [a.id, b.id].sort())
			assert.deepEqual([present[a.id].value, present[b.id].value], [{ here: true }, { here: "b" }])
			assert.equal((await call("store/presence", { cookie: a.cookie })).status, 403)

			// Records read by their owner: a device is given its own and no other.
			await call("store/mine/x", { method: "POST", cookie: a.cookie, body: { value: "a's" } })
			await call("store/mine/x", { method: "POST", cookie: b.cookie, body: { value: "b's" } })
			assert.deepEqual(Object.keys((await call("store/mine", { cookie: a.cookie })).body.records), [a.id])
			assert.equal(Object.keys((await call("store/mine", { key })).body.records).length, 2)

			// A store for listed devices only.
			assert.equal((await call("store/only-a", { cookie: a.cookie })).status, 200)
			assert.equal((await call("store/only-a", { cookie: b.cookie })).status, 403)

			// No store of that name, and no pairing.
			assert.deepEqual(
				[(await call("store/nothing", { key })).status, (await call("store/nothing", { key })).body.error],
				[404, "store_not_found"],
			)
			assert.equal((await call("store/notes")).status, 401)
		})
	})

	it("keeps a stream as the table says: capped, emptied as read, addressed to one device, marked with its sender", async () => {
		const a = await pairKnownDevice()
		const b = await pairKnownDevice()
		const event = (n: number, extra: Record<string, unknown> = {}) => ({ kind: "note", payload: { n }, sentAt: n, ...extra })
		const stores = {
			log: { shape: "stream", read: "right:read", write: "key", seconds: 3600, max: 3 },
			inbox: { shape: "stream", read: "key", write: "right:send", seconds: 3600, max: 100, once: true, mark: true },
			notices: { shape: "stream", read: "right:read", write: "key", seconds: 3600, max: 100, address: true },
		}
		await withTable({ stores }, async () => {
			const posted = await call("store/log/one", {
				method: "POST",
				key,
				body: { events: [event(1), event(2), event(3), event(4)] },
			})
			assert.deepEqual([posted.status, posted.body.cursor], [200, 4])
			const read = await call("store/log/one", { cookie: a.cookie, query: "&cursor=0" })
			assert.deepEqual([read.body.events.map((e: { seq: number }) => e.seq), read.body.cursor], [[2, 3, 4], 4])
			assert.equal((await call("store/log/one", { cookie: a.cookie, query: "&cursor=latest" })).body.cursor, 4)
			assert.equal(
				(await call("store/log/one", { method: "POST", cookie: a.cookie, body: { events: [event(5)] } })).status,
				403,
			)

			await call("store/inbox/one", {
				method: "POST",
				cookie: a.cookie,
				body: { events: [event(1, { from: "someone else" })] },
			})
			const taken = await call("store/inbox/one", { key, query: "&cursor=0" })
			assert.deepEqual(
				taken.body.events.map((e: { from: string }) => e.from),
				[a.id],
			)
			assert.equal((await call("store/inbox/one", { key, query: "&cursor=0" })).body.events.length, 0)

			await call("store/notices/one", { method: "POST", key, body: { events: [event(1, { to: a.id }), event(2)] } })
			assert.equal((await call("store/notices/one", { cookie: a.cookie, query: "&cursor=0" })).body.events.length, 2)
			assert.equal((await call("store/notices/one", { cookie: b.cookie, query: "&cursor=0" })).body.events.length, 1)
		})
	})

	it("keeps a file as the table says, hands it back as plain bytes with the type it was given, and holds no more than its settings allow", async () => {
		const a = await pairKnownDevice()
		const stores = { drops: { shape: "file", read: "key", write: "right:send", seconds: 3600, max: 1000, once: true } }
		await withTable({ stores, settings: { storeBytes: 1500 } }, async () => {
			const left = await raw(`store/drops&type=${encodeURIComponent("image/png")}`, {
				method: "POST",
				cookie: a.cookie,
				body: "png bytes",
			})
			assert.equal(left.status, 200)
			const { id } = (await left.json()) as { id: string }
			const fetched = await raw(`store/drops/${id}`, { key: true })
			assert.equal(fetched.status, 200)
			// Never served under the type that was sent: a stored file cannot be a page on the relay's address.
			assert.equal(fetched.headers.get("content-type"), "application/octet-stream")
			assert.equal(fetched.headers.get("x-content-type-options"), "nosniff")
			assert.equal(fetched.headers.get("x-stored-type"), "image/png")
			assert.equal(await fetched.text(), "png bytes")
			assert.equal((await raw(`store/drops/${id}`, { key: true })).status, 404)

			assert.equal(
				(
					await raw(`store/drops&type=${encodeURIComponent("image/png")}`, {
						method: "POST",
						cookie: a.cookie,
						body: "x".repeat(1001),
					})
				).status,
				400,
			)
			// Everything the stores hold together stays under the setting.
			await raw(`store/drops&type=${encodeURIComponent("image/png")}`, {
				method: "POST",
				cookie: a.cookie,
				body: "x".repeat(900),
			})
			const full = await raw(`store/drops&type=${encodeURIComponent("image/png")}`, {
				method: "POST",
				cookie: a.cookie,
				body: "x".repeat(900),
			})
			assert.equal(full.status, 400)
			assert.equal(((await full.json()) as { error: string }).error, "stores_full")
		})
	})

	it("gives each paired device rights, read and send by default, and refuses what a device has no right to", async () => {
		const a = await pairKnownDevice()
		const id = "chat-rights-01"
		await call("session", { method: "POST", key, body: { id, name: "Rights" } })
		const listed = async () =>
			((await call("devices", { key })).body.devices as Array<{ id: string; rights: string[] }>).find(
				(device) => device.id === a.id,
			)
		assert.deepEqual((await listed())?.rights, ["read", "send"])
		assert.equal(
			(
				await call(`session/${id}/inbound`, {
					method: "POST",
					cookie: a.cookie,
					body: { events: [{ kind: "send", payload: {}, sentAt: 1 }] },
				})
			).status,
			200,
		)

		assert.equal(
			(await call(`devices/${a.id}/rights`, { method: "POST", cookie: a.cookie, body: { rights: ["read", "send"] } }))
				.status,
			401,
		)
		const bad = await call(`devices/${a.id}/rights`, { method: "POST", key, body: { rights: ["Not A Label"] } })
		assert.deepEqual([bad.status, bad.body.error], [400, "invalid_rights"])
		assert.equal((await call(`devices/${a.id}/rights`, { method: "POST", key, body: { rights: ["read"] } })).status, 200)
		assert.deepEqual((await listed())?.rights, ["read"])
		// A device that may only read: it reads the chat and the list, and cannot send into the chat.
		assert.equal((await call(`session/${id}/outbound`, { cookie: a.cookie, query: "&cursor=0" })).status, 200)
		assert.equal((await call("chats", { cookie: a.cookie })).status, 200)
		const refused = await call(`session/${id}/inbound`, {
			method: "POST",
			cookie: a.cookie,
			body: { events: [{ kind: "send", payload: {}, sentAt: 2 }] },
		})
		assert.deepEqual([refused.status, refused.body.error], [403, "not_allowed"])
		// And one with no right to read is refused the chat and the list.
		await call(`devices/${a.id}/rights`, { method: "POST", key, body: { rights: [] } })
		assert.equal((await call(`session/${id}/outbound`, { cookie: a.cookie, query: "&cursor=0" })).status, 403)
		assert.equal((await call("chats", { cookie: a.cookie })).status, 403)
		await call(`session/${id}/remove`, { method: "POST", key })
	})

	it("refuses pairing from an address after too many wrong codes, for a time, and writes nothing while it does", async () => {
		const attempts = path.join(dataDir, "pair-attempts.json")
		await withTable({ settings: { pairAttempts: 3, pairAttemptSeconds: 60, pairLockSeconds: 60 } }, async () => {
			try {
				for (let i = 0; i < 3; i++) {
					const wrong = await call("pair", { method: "POST", body: { code: "AAAA-AAAA" } })
					assert.deepEqual([wrong.status, wrong.body.error], [403, "pair_code_invalid"])
				}
				const good = (await call("pair-code", { method: "POST", key })).body.code as string
				const locked = await call("pair", { method: "POST", body: { code: "AAAA-AAAA" } })
				assert.deepEqual([locked.status, locked.body.error], [429, "pair_locked"])
				// A right code is refused too while the address is locked, and is not used up by the try.
				assert.equal((await call("pair", { method: "POST", body: { code: good } })).status, 429)
				const written = readFileSync(attempts, "utf8")
				await call("pair", { method: "POST", body: { code: "BBBB-BBBB" } })
				assert.equal(readFileSync(attempts, "utf8"), written, "a refused try wrote to the file")
				rmSync(attempts, { force: true })
				assert.equal((await call("pair", { method: "POST", body: { code: good } })).status, 200)
			} finally {
				rmSync(attempts, { force: true })
			}
		})
	})

	it("lists a device without a time it was last heard from", async () => {
		const a = await pairKnownDevice()
		await call("chats", { cookie: a.cookie })
		const device = ((await call("devices", { key })).body.devices as Array<Record<string, unknown>>).find(
			(entry) => entry.id === a.id,
		)
		assert.ok(device && !("lastSeenAt" in device), JSON.stringify(device))
	})

	it("serves an asset the relay key sent, with its type, to a browser with no credential", async () => {
		const script = 'console.log("an asset")'
		const refused = await raw(`asset/app.js&type=${encodeURIComponent("text/javascript")}`, { method: "POST", body: script })
		assert.equal(refused.status, 401)
		const sent = await raw(`asset/app.js&type=${encodeURIComponent("text/javascript")}`, {
			method: "POST",
			key: true,
			body: script,
		})
		assert.equal(sent.status, 200, await sent.clone().text())
		const served = await raw("asset/app.js")
		assert.equal(served.status, 200)
		assert.equal(served.headers.get("content-type"), "text/javascript; charset=utf-8")
		assert.equal(served.headers.get("x-content-type-options"), "nosniff")
		assert.equal(await served.text(), script)
		// Kept as data under a name the relay made, never under the name it was sent with.
		assert.ok(!readdirSync(dataDir).some((name) => name.includes("app.js") || name.endsWith(".php")))

		const list = (await (await raw("assets", { key: true })).json()) as {
			assets: Array<{ name: string; type: string; size: number }>
		}
		assert.deepEqual(
			list.assets.map((asset) => [asset.name, asset.type, asset.size]),
			[["app.js", "text/javascript", script.length]],
		)
		assert.equal((await raw("assets")).status, 401)

		const removed = await raw("asset/app.js/remove", { method: "POST", key: true })
		assert.equal(removed.status, 200)
		assert.equal((await raw("asset/app.js")).status, 404)
	})

	it("takes an asset's type from its name when none is named, and a named type over the name", async () => {
		const endings: Array<[string, string]> = [
			["js", "text/javascript"],
			["css", "text/css"],
			["json", "application/json"],
			["webmanifest", "application/manifest+json"],
			["png", "image/png"],
			["jpg", "image/jpeg"],
			["jpeg", "image/jpeg"],
			["webp", "image/webp"],
			["svg", "image/svg+xml"],
			["ico", "image/x-icon"],
			["woff2", "font/woff2"],
		]
		for (const [ending, type] of endings) {
			const name = `by-name.${ending}`
			const sent = await raw(`asset/${name}`, { method: "POST", key: true, body: "x" })
			assert.equal(sent.status, 200, `${name}: ${await sent.clone().text()}`)
			const served = await raw(`asset/${name}`)
			assert.equal(served.status, 200, name)
			assert.equal(served.headers.get("content-type")?.split(";")[0], type, name)
			assert.equal((await raw(`asset/${name}/remove`, { method: "POST", key: true })).status, 200, name)
		}

		// A named type wins over the name's ending, as extensions from before this change send it.
		const named = await raw(`asset/data.js&type=${encodeURIComponent("application/json")}`, {
			method: "POST",
			key: true,
			body: "{}",
		})
		assert.equal(named.status, 200, await named.clone().text())
		assert.equal((await raw("asset/data.js")).headers.get("content-type"), "application/json; charset=utf-8")
		assert.equal((await raw("asset/data.js/remove", { method: "POST", key: true })).status, 200)

		// No type named and no ending it knows: refused, as before.
		for (const name of ["page", "page.html", "page.php"]) {
			const sent = await raw(`asset/${name}`, { method: "POST", key: true, body: "<?php echo 1;" })
			assert.equal(sent.status, 400, name)
			assert.equal(((await sent.json()) as { error: string }).error, "invalid_asset_type", name)
		}
	})

	it("refuses an asset of a type outside its list, one too large, and one past its count", async () => {
		for (const type of ["text/html", "application/x-httpd-php", "application/octet-stream"]) {
			const sent = await raw(`asset/page&type=${encodeURIComponent(type)}`, {
				method: "POST",
				key: true,
				body: "<?php echo 1;",
			})
			assert.equal(sent.status, 400, type)
			assert.equal(((await sent.json()) as { error: string }).error, "invalid_asset_type")
		}
		const large = await raw(`asset/big.js&type=${encodeURIComponent("text/javascript")}`, {
			method: "POST",
			key: true,
			body: "x".repeat(4_000_001),
		})
		assert.equal(large.status, 400)
		assert.equal(((await large.json()) as { error: string }).error, "invalid_asset")

		const index = path.join(dataDir, "assets.json")
		const full: Record<string, { type: string; size: number; sha256: string }> = {}
		for (let i = 0; i < 50; i++) {
			full[`held-${i}.js`] = { type: "text/javascript", size: 1, sha256: "0".repeat(64) }
		}
		writeFileSync(index, JSON.stringify(full))
		try {
			const extra = await raw(`asset/one-more.js&type=${encodeURIComponent("text/javascript")}`, {
				method: "POST",
				key: true,
				body: "x",
			})
			assert.equal(extra.status, 400)
			assert.equal(((await extra.json()) as { error: string }).error, "too_many_assets")
		} finally {
			writeFileSync(index, "{}")
		}
	})

	it("serves the chat page with the headers the relay key set, and takes no header outside its list", async () => {
		const policy = "microphone=(self)"
		const unkeyed = await call("headers", { method: "POST", body: { headers: { "Permissions-Policy": policy } } })
		assert.equal(unkeyed.status, 401)
		for (const headers of [
			{ "Set-Cookie": "session=taken" },
			{ Location: "https://example.com/" },
			{ "Permissions-Policy": "one line\r\nSet-Cookie: session=taken" },
		]) {
			const refused = await call("headers", { method: "POST", key, body: { headers } })
			assert.equal(refused.status, 400, JSON.stringify(headers))
			assert.equal(refused.body.error, "invalid_header")
		}
		const set = await call("headers", { method: "POST", key, body: { headers: { "Permissions-Policy": policy } } })
		assert.equal(set.status, 200)
		assert.deepEqual(set.body.headers, { "Permissions-Policy": policy })
		const page = await fetch(`${base}/relay/`)
		assert.equal(page.status, 200)
		assert.equal(page.headers.get("permissions-policy"), policy)
		assert.equal(page.headers.get("set-cookie"), null)
		const cleared = await call("headers", { method: "POST", key, body: { headers: {} } })
		assert.deepEqual(cleared.body.headers, {})
		assert.equal((await fetch(`${base}/relay/`)).headers.get("permissions-policy"), null)
	})

	it("serves the chat page with Cache-Control: no-store once the relay key sets it, beside the other headers", async () => {
		const before = await fetch(`${base}/relay/`)
		assert.equal(before.headers.get("cache-control"), null)
		const headers = { "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" }
		const set = await call("headers", { method: "POST", key, body: { headers } })
		assert.equal(set.status, 200)
		assert.deepEqual(set.body.headers, headers)
		const page = await fetch(`${base}/relay/`)
		assert.equal(page.status, 200)
		assert.equal(page.headers.get("cache-control"), "no-store")
		assert.equal(page.headers.get("referrer-policy"), "no-referrer")
		await call("headers", { method: "POST", key, body: { headers: {} } })
	})

	it("keeps headers set with a label from being replaced by a write with none, as an extension from before labels sends", async () => {
		const labelFile = path.join(dataDir, "headers-label.json")
		try {
			// No labelled headers held: a write with no label is taken, as before.
			const old = { "Content-Security-Policy": "default-src 'none'" }
			const unlabelled = await call("headers", { method: "POST", key, body: { headers: old } })
			assert.equal(unlabelled.status, 200, JSON.stringify(unlabelled.body))
			assert.deepEqual(unlabelled.body.headers, old)

			// A labelled write is taken, and its label kept.
			const newer = { "Content-Security-Policy": "default-src 'none'; worker-src 'self'", "Cache-Control": "no-store" }
			const labelled = await call("headers", { method: "POST", key, body: { headers: newer, label: "4.1.39+aaaaaaaa+1" } })
			assert.equal(labelled.status, 200, JSON.stringify(labelled.body))
			assert.deepEqual(labelled.body.headers, newer)
			assert.deepEqual(JSON.parse(readFileSync(labelFile, "utf8")), { label: "4.1.39+aaaaaaaa+1" })

			// Then a write with no label is refused, and the page keeps the labelled headers.
			const refused = await call("headers", { method: "POST", key, body: { headers: old } })
			assert.equal(refused.status, 409, JSON.stringify(refused.body))
			assert.equal(refused.body.error, "newer_headers_held")
			assert.equal(refused.body.label, "4.1.39+aaaaaaaa+1")
			assert.deepEqual((await call("headers", { key })).body.headers, newer)
			assert.equal(
				(await fetch(`${base}/relay/`)).headers.get("content-security-policy"),
				"default-src 'none'; worker-src 'self'",
			)

			// A label not shaped like a display label is refused.
			const bad = await call("headers", { method: "POST", key, body: { headers: newer, label: "<script>" } })
			assert.equal(bad.status, 400)
			assert.equal(bad.body.error, "invalid_label")
		} finally {
			rmSync(labelFile, { force: true })
			await call("headers", { method: "POST", key, body: { headers: {} } })
		}
	})

	it("reports its server's details to the relay key", async () => {
		const before = Math.floor(Date.now() / 1000)
		const details = await call("server", { key })
		assert.equal(details.status, 200, JSON.stringify(details.body))
		assert.match(details.body.phpVersion, /^\d+\.\d+\.\d+/)
		assert.equal(details.body.phpInterface, "cli-server")
		assert.ok(details.body.webServer.startsWith("PHP/"), details.body.webServer)
		assert.ok(details.body.extensions.includes("json"))
		assert.equal(typeof details.body.settings.post_max_size, "string")
		assert.equal(typeof details.body.settings.upload_max_filesize, "string")
		assert.equal(typeof details.body.settings.memory_limit, "string")
		assert.ok(Object.keys(details.body.settings).length > 40, "its limits and switches are listed")
		for (const [name, value] of Object.entries(details.body.settings)) {
			assert.match(String(value), /^(-?[0-9]+[KMG]?|on|off|yes|no|true|false|none|[A-Za-z0-9_/+-]{1,64}|)$/i, name)
		}
		assert.equal(details.body.dataDirWritable, true)
		assert.ok(details.body.diskFreeBytes > 0)
		assert.ok(details.body.serverTime >= before - 2 && details.body.serverTime <= before + 10)
	})

	it("reports no setting outside its list, and no listed setting whose value is not shaped like one", async () => {
		const response = await fetch(`${base}/relay/index.php?route=server`, { headers: { Authorization: `Bearer ${key}` } })
		const text = await response.text()
		const details = JSON.parse(text)
		// PHP is started with a credential in one setting and an address in a listed one.
		assert.ok(!text.includes(SETTING_CREDENTIAL))
		assert.ok(!Object.keys(details.settings).some((name) => name.startsWith("mysqli.")))
		assert.ok(!("ignore_user_abort" in details.settings), "a listed setting holding something else is left out")
		assert.ok(!text.includes("6379"))
		assert.ok("default_charset" in details.settings, "a listed setting holding a name is reported")
	})

	it("refuses its server's details without the relay key, and to a paired device", async () => {
		const none = await call("server")
		assert.equal(none.status, 401)
		const { cookie } = await pairDevice()
		const device = await call("server", { cookie })
		assert.equal(device.status, 401)
		assert.equal(device.body.phpVersion, undefined)
	})

	it("trades a pairing code for a device once, and refuses the same code a second time", async () => {
		const { code, cookie } = await pairDevice()
		const chats = await call("chats", { cookie })
		assert.equal(chats.status, 200)
		const again = await call("pair", { method: "POST", body: { code } })
		assert.equal(again.status, 403)
		assert.equal(again.body.error, "pair_code_invalid")
	})

	it("refuses a pairing code past its ten minutes", async () => {
		const code = await call("pair-code", { method: "POST", key })
		const file = path.join(dataDir, "pair-codes.json")
		const codes = JSON.parse(readFileSync(file, "utf8")) as Array<{ expiresAt: number }>
		writeFileSync(file, JSON.stringify(codes.map((entry) => ({ ...entry, expiresAt: Math.floor(Date.now() / 1000) - 1 }))))
		const paired = await call("pair", { method: "POST", body: { code: code.body.code } })
		assert.equal(paired.status, 403)
	})

	it("refuses a device once it is removed", async () => {
		const { cookie } = await pairDevice()
		const devices = await call("devices", { key })
		const newest = devices.body.devices[devices.body.devices.length - 1]
		const removed = await call(`devices/${newest.id}/remove`, { method: "POST", key })
		assert.equal(removed.status, 200)
		const chats = await call("chats", { cookie })
		assert.equal(chats.status, 401)
		assert.equal(chats.body.error, "not_paired")
	})

	it("keeps each direction of a chat's queues to its own side", async () => {
		const { cookie } = await pairDevice()
		assert.equal((await call("session", { method: "POST", key, body: { id: "chat-0001", name: "A chat" } })).status, 200)
		const outboundEvent = { events: [{ kind: "messages", payload: { messages: [] }, sentAt: 1 }] }
		const inboundEvent = { events: [{ kind: "message", payload: { text: "from the phone" }, sentAt: 2 }] }

		// A device may not write the machine's direction, nor read the machine's own queue.
		assert.equal((await call("session/chat-0001/outbound", { method: "POST", cookie, body: outboundEvent })).status, 403)
		assert.equal((await call("session/chat-0001/inbound", { cookie, query: "&cursor=0" })).status, 403)

		// The machine writes outbound; every device can read it, and reading leaves it for the others.
		assert.equal((await call("session/chat-0001/outbound", { method: "POST", key, body: outboundEvent })).status, 200)
		const firstRead = await call("session/chat-0001/outbound", { cookie, query: "&cursor=0" })
		const secondRead = await call("session/chat-0001/outbound", { cookie, query: "&cursor=0" })
		assert.equal(firstRead.body.events.length, 1)
		assert.equal(secondRead.body.events.length, 1)

		// The device writes inbound; the machine's combined poll takes it once.
		assert.equal((await call("session/chat-0001/inbound", { method: "POST", cookie, body: inboundEvent })).status, 200)
		const poll = await call("poll", { method: "POST", key, body: { cursors: { "chat-0001": 0 } } })
		assert.equal(poll.body.sessions["chat-0001"].events[0].payload.text, "from the phone")
		const pollAgain = await call("poll", { method: "POST", key, body: { cursors: { "chat-0001": 0 } } })
		assert.equal(pollAgain.body.sessions["chat-0001"].events.length, 0)
	})

	it("refuses an unpaired browser everything but the pairing check", async () => {
		const pairing = await call("pairing")
		assert.equal(pairing.status, 200)
		assert.equal(pairing.body.paired, false)
		assert.equal((await call("chats")).status, 401)
	})
})

/**
 * A host answers requests in parallel, so the page's posts and reads land at the same moment as the
 * extension's posts and polls. Every event either side sends must still arrive exactly once.
 */
describe.skipIf(!hasPhp)("relay index.php under PHP answering requests in parallel", () => {
	let root = ""
	let dataDir = ""
	let php: ChildProcess | undefined
	let base = ""
	let key = ""

	const call = async (
		route: string,
		options: { method?: string; body?: unknown; key?: string; cookie?: string; query?: string } = {},
	) => {
		const headers: Record<string, string> = {}
		if (options.key) {
			headers.Authorization = `Bearer ${options.key}`
		}
		if (options.cookie) {
			headers.Cookie = options.cookie
		}
		if (options.body !== undefined) {
			headers["Content-Type"] = "application/json"
		}
		const response = await fetch(`${base}/relay/index.php?route=${encodeURIComponent(route)}${options.query ?? ""}`, {
			method: options.method ?? "GET",
			headers,
			body: options.body === undefined ? undefined : JSON.stringify(options.body),
		})
		const text = await response.text()
		return { status: response.status, body: text ? JSON.parse(text) : {}, setCookie: response.headers.getSetCookie() }
	}

	beforeAll(async () => {
		root = mkdtempSync(path.join(tmpdir(), "relay-php-parallel-"))
		dataDir = path.join(root, "data-outside")
		mkdirSync(path.join(root, "relay"))
		mkdirSync(dataDir)
		writeFileSync(path.join(root, "relay", "index.php"), buildRelayInstaller("9.9.9", TOKEN))
		const port = await freePort()
		base = `http://127.0.0.1:${port}`
		php = spawn("php", ["-S", `127.0.0.1:${port}`, "-t", root], {
			env: { ...process.env, CLINE_RELAY_DATA_DIR: dataDir, PHP_CLI_SERVER_WORKERS: "4" },
			stdio: "ignore",
			// Its own process group, so stopping the group stops the workers PHP forks as well.
			detached: true,
		})
		const deadline = Date.now() + 5000
		while (Date.now() < deadline) {
			try {
				await fetch(`${base}/relay/index.php?route=health`)
				break
			} catch {
				await new Promise((resolve) => setTimeout(resolve, 50))
			}
		}
		const install = await fetch(`${base}/relay/`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: `token=${TOKEN}`,
		})
		assert.equal(install.status, 200)
		key = readFileSync(path.join(dataDir, "relay.key"), "utf8").trim()
	})

	afterAll(() => {
		// Stopping only the main process would leave its four workers running.
		if (php?.pid) {
			try {
				process.kill(-php.pid, "SIGTERM")
			} catch {
				php.kill()
			}
		}
		rmSync(root, { recursive: true, force: true })
	})

	it("delivers every event exactly once when both sides post and read at the same moment", async () => {
		const code = await call("pair-code", { method: "POST", key })
		const paired = await call("pair", { method: "POST", body: { code: code.body.code, name: "parallel device" } })
		const cookie = (paired.setCookie.find((line) => line.startsWith("cline_cubed_device=")) ?? "").split(";")[0]
		assert.ok(cookie, "pairing set no device cookie")
		assert.equal(
			(await call("session", { method: "POST", key, body: { id: "chat-parallel", name: "Parallel" } })).status,
			200,
		)

		const ROUNDS = 60
		const received: number[] = []
		let pollCursor = 0
		const poll = async () => {
			const result = await call("poll", { method: "POST", key, body: { cursors: { "chat-parallel": pollCursor } } })
			const session = result.body.sessions?.["chat-parallel"]
			for (const event of session?.events ?? []) {
				received.push(event.payload.n)
			}
			pollCursor = Math.max(pollCursor, session?.cursor ?? 0)
		}

		// Each round fires, all at once: a page post, a page read, an extension post and an extension poll.
		// Rounds go in batches of four, 16 requests at a time, so the four workers answer every request
		// rather than refusing connections; a failure is then a lost event, never a refused request.
		const BATCH = 4
		const failed: string[] = []
		const acceptedFromPage: number[] = []
		const acceptedFromExtension: number[] = []
		const checked = (request: Promise<{ status: number }>, what: string, accepted?: () => void) =>
			request.then((result) => {
				if (result.status !== 200) {
					failed.push(`${what} answered ${result.status}`)
				} else {
					accepted?.()
				}
			})
		for (let start = 0; start < ROUNDS; start += BATCH) {
			const requests: Promise<unknown>[] = []
			for (let n = start; n < Math.min(ROUNDS, start + BATCH); n++) {
				requests.push(
					checked(
						call("session/chat-parallel/inbound", {
							method: "POST",
							cookie,
							body: { events: [{ kind: "message", payload: { n }, sentAt: n }] },
						}),
						`page post ${n}`,
						() => acceptedFromPage.push(n),
					),
					checked(call("session/chat-parallel/outbound", { cookie, query: "&cursor=0" }), `page read ${n}`),
					checked(
						call("session/chat-parallel/outbound", {
							method: "POST",
							key,
							body: { events: [{ kind: "update", payload: { n }, sentAt: n }] },
						}),
						`extension post ${n}`,
						() => acceptedFromExtension.push(n),
					),
					poll(),
				)
			}
			await Promise.all(requests)
		}
		await poll()
		const outbound = await call("session/chat-parallel/outbound", { cookie, query: "&cursor=0" })
		const readable = ((outbound.body.events ?? []) as Array<{ payload: { n: number } }>).map((event) => event.payload.n)

		// Every request answered, and every event the relay accepted arrives exactly once: reported
		// together so one run shows refused requests and lost events side by side.
		const sorted = (values: number[]) => [...values].sort((a, b) => a - b)
		assert.deepEqual(
			{
				refusedRequests: failed,
				pageEventsReceivedByTheExtension: sorted(received),
				extensionUpdatesReadableByThePage: sorted(readable),
			},
			{
				refusedRequests: [],
				pageEventsReceivedByTheExtension: sorted(acceptedFromPage),
				extensionUpdatesReadableByThePage: sorted(acceptedFromExtension),
			},
			`refused ${failed.length}; the extension received ${received.length} of ${acceptedFromPage.length} accepted page events; the page can read ${readable.length} of ${acceptedFromExtension.length} accepted updates`,
		)
	})
})

const runsAsRoot = typeof process.getuid === "function" && process.getuid() === 0

/**
 * A save the host refuses (a full disk, a folder the web server cannot write) is answered as a
 * failure, so neither side is told an event was stored when it was not. Skipped as root, where
 * folder permissions do not apply.
 */
describe.skipIf(!hasPhp || runsAsRoot)("relay index.php when its data folder cannot be written", () => {
	let root = ""
	let dataDir = ""
	let dataDirMode = 0
	let php: ChildProcess | undefined
	let base = ""
	let key = ""

	const call = async (
		route: string,
		options: { method?: string; body?: unknown; key?: string; cookie?: string; query?: string } = {},
	) => {
		const headers: Record<string, string> = {}
		if (options.key) {
			headers.Authorization = `Bearer ${options.key}`
		}
		if (options.cookie) {
			headers.Cookie = options.cookie
		}
		if (options.body !== undefined) {
			headers["Content-Type"] = "application/json"
		}
		const response = await fetch(`${base}/relay/index.php?route=${encodeURIComponent(route)}${options.query ?? ""}`, {
			method: options.method ?? "GET",
			headers,
			body: options.body === undefined ? undefined : JSON.stringify(options.body),
		})
		const text = await response.text()
		return { status: response.status, body: text ? JSON.parse(text) : {}, setCookie: response.headers.getSetCookie() }
	}

	beforeAll(async () => {
		root = mkdtempSync(path.join(tmpdir(), "relay-php-savefail-"))
		dataDir = path.join(root, "data-outside")
		mkdirSync(path.join(root, "relay"))
		mkdirSync(dataDir)
		dataDirMode = statSync(dataDir).mode & 0o777
		writeFileSync(path.join(root, "relay", "index.php"), buildRelayInstaller("9.9.9", TOKEN))
		const port = await freePort()
		base = `http://127.0.0.1:${port}`
		php = spawn("php", ["-S", `127.0.0.1:${port}`, "-t", root], {
			env: { ...process.env, CLINE_RELAY_DATA_DIR: dataDir },
			stdio: "ignore",
		})
		const deadline = Date.now() + 5000
		while (Date.now() < deadline) {
			try {
				await fetch(`${base}/relay/index.php?route=health`)
				break
			} catch {
				await new Promise((resolve) => setTimeout(resolve, 50))
			}
		}
		const install = await fetch(`${base}/relay/`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: `token=${TOKEN}`,
		})
		assert.equal(install.status, 200)
		key = readFileSync(path.join(dataDir, "relay.key"), "utf8").trim()
	})

	afterAll(() => {
		// Writable again before anything else, so a failed run cannot leave the folder locked.
		if (dataDir) {
			chmodSync(dataDir, dataDirMode)
		}
		php?.kill()
		rmSync(root, { recursive: true, force: true })
	})

	it("answers every save it could not make with 500, and stores nothing it refused", async () => {
		const code = await call("pair-code", { method: "POST", key })
		const paired = await call("pair", { method: "POST", body: { code: code.body.code, name: "save-fail device" } })
		const cookie = (paired.setCookie.find((line) => line.startsWith("cline_cubed_device=")) ?? "").split(";")[0]
		assert.ok(cookie, "pairing set no device cookie")
		assert.equal(
			(await call("session", { method: "POST", key, body: { id: "chat-savefail", name: "Save fail" } })).status,
			200,
		)
		const before = { events: [{ kind: "message", payload: { n: 0 }, sentAt: 0 }] }
		assert.equal((await call("session/chat-savefail/inbound", { method: "POST", cookie, body: before })).status, 200)
		assert.equal((await call("session/chat-savefail/outbound", { method: "POST", key, body: before })).status, 200)
		const deviceId = (await call("devices", { key })).body.devices[0].id as string

		// The folder can no longer be written: every save fails.
		chmodSync(dataDir, 0o500)
		const refused = { events: [{ kind: "message", payload: { n: 1 }, sentAt: 1 }] }
		const answer = (result: { status: number; body: { error?: string; events?: unknown[]; sessions?: unknown } }) =>
			`${result.status} ${result.body.error ?? "no error"}`
		const pagePost = await call("session/chat-savefail/inbound", { method: "POST", cookie, body: refused })
		const extensionPost = await call("session/chat-savefail/outbound", { method: "POST", key, body: refused })
		const pairCode = await call("pair-code", { method: "POST", key })
		const removal = await call(`devices/${deviceId}/remove`, { method: "POST", key })
		const lockedPoll = await call("poll", { method: "POST", key, body: { cursors: { "chat-savefail": 0 } } })
		const lockedPollEntry = lockedPoll.body.sessions?.["chat-savefail"]
		const lockedPollEvents = (lockedPollEntry?.events ?? []).length
		chmodSync(dataDir, dataDirMode)

		// Writable again: what was refused is not there, what was stored before is delivered once.
		const poll = await call("poll", { method: "POST", key, body: { cursors: { "chat-savefail": 0 } } })
		const inbound = (poll.body.sessions?.["chat-savefail"]?.events ?? []).map(
			(event: { payload: { n: number } }) => event.payload.n,
		)
		const outbound = (await call("session/chat-savefail/outbound", { cookie, query: "&cursor=0" })).body.events.map(
			(event: { payload: { n: number } }) => event.payload.n,
		)
		const stillPaired = (await call("chats", { cookie })).status

		assert.deepEqual(
			{
				pagePost: answer(pagePost),
				extensionPost: answer(extensionPost),
				pairCode: answer(pairCode),
				deviceRemoval: answer(removal),
				// One poll carries every shared chat, so a chat whose save fails fails on its own.
				poll: `${lockedPoll.status}, chat entry ${lockedPollEntry?.error ?? "no error"}, ${lockedPollEvents} events handed out`,
				pageEventsDeliveredAfterwards: inbound,
				extensionUpdatesReadableAfterwards: outbound,
				deviceStillPaired: stillPaired,
			},
			{
				pagePost: "500 relay_save_failed",
				extensionPost: "500 relay_save_failed",
				pairCode: "500 relay_save_failed",
				deviceRemoval: "500 relay_save_failed",
				poll: "200, chat entry relay_save_failed, 0 events handed out",
				pageEventsDeliveredAfterwards: [0],
				extensionUpdatesReadableAfterwards: [0],
				deviceStillPaired: 200,
			},
		)
	})
})

describe.skipIf(!hasPhp)("relay index.php carrying images as ordinary events under PHP", () => {
	// Images travel through a chat's inbound queue like any event, so a relay needs no route of its own
	// for them.
	let root = ""
	let dataDir = ""
	let php: ChildProcess | undefined
	let base = ""
	let key = ""
	let cookie = ""

	const call = async (route: string, init: { method?: string; body?: string; key?: boolean; device?: boolean } = {}) => {
		const headers: Record<string, string> = { "Content-Type": "application/json" }
		if (init.key) {
			headers.Authorization = `Bearer ${key}`
		}
		if (init.device) {
			headers.Cookie = cookie
		}
		const response = await fetch(`${base}/relay/index.php?route=${encodeURIComponent(route)}`, {
			method: init.method ?? "GET",
			headers,
			body: init.body,
		})
		const text = await response.text()
		return { status: response.status, body: text ? JSON.parse(text) : {} }
	}

	const imageEvent = (bytes: number) => ({
		kind: "image",
		payload: { imageId: "a".repeat(32), mime: "image/jpeg", data: Buffer.alloc(bytes, 7).toString("base64") },
		sentAt: 1,
	})

	beforeAll(async () => {
		root = mkdtempSync(path.join(tmpdir(), "relay-php-image-events-"))
		dataDir = path.join(root, "data-outside")
		mkdirSync(path.join(root, "relay"))
		mkdirSync(dataDir)
		writeFileSync(path.join(root, "relay", "index.php"), buildRelayInstaller("9.9.9", TOKEN))
		const port = await freePort()
		base = `http://127.0.0.1:${port}`
		php = spawn("php", ["-S", `127.0.0.1:${port}`, "-t", root], {
			env: { ...process.env, CLINE_RELAY_DATA_DIR: dataDir },
			stdio: "ignore",
		})
		const deadline = Date.now() + 5000
		while (Date.now() < deadline) {
			try {
				await fetch(`${base}/relay/index.php?route=health`)
				break
			} catch {
				await new Promise((resolve) => setTimeout(resolve, 50))
			}
		}
		const install = await fetch(`${base}/relay/`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: `token=${TOKEN}`,
		})
		assert.equal(install.status, 200)
		key = readFileSync(path.join(dataDir, "relay.key"), "utf8").trim()
		const code = await call("pair-code", { method: "POST", key: true })
		const paired = await fetch(`${base}/relay/index.php?route=pair`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ code: code.body.code, name: "image device" }),
		})
		cookie = (paired.headers.getSetCookie().find((line) => line.startsWith("cline_cubed_device=")) ?? "").split(";")[0]
		assert.ok(cookie, "pairing set no device cookie")
		assert.equal(
			(
				await call("session", {
					method: "POST",
					key: true,
					body: JSON.stringify({ id: "chat-image-events", name: "Images" }),
				})
			).status,
			200,
		)
	})

	afterAll(() => {
		php?.kill()
		rmSync(root, { recursive: true, force: true })
	})

	it("carries an image event from a paired device to the relay key once, whole", async () => {
		const sent = imageEvent(300_000)
		const posted = await call("session/chat-image-events/inbound", {
			method: "POST",
			device: true,
			body: JSON.stringify({ events: [sent] }),
		})
		const first = await call("poll", {
			method: "POST",
			key: true,
			body: JSON.stringify({ cursors: { "chat-image-events": 0 } }),
		})
		const second = await call("poll", {
			method: "POST",
			key: true,
			body: JSON.stringify({ cursors: { "chat-image-events": 0 } }),
		})
		const handed = first.body.sessions["chat-image-events"].events as Array<{ kind: string; payload: { data: string } }>
		assert.deepEqual(
			{
				accepted: posted.body.accepted,
				kinds: handed.map((event) => event.kind),
				whole: handed[0]?.payload.data === sent.payload.data,
				handedAgain: second.body.sessions["chat-image-events"].events.length,
			},
			{ accepted: 1, kinds: ["image"], whole: true, handedAgain: 0 },
		)
	})
})
