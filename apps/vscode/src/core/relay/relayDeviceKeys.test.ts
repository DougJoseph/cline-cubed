import { constants, createHash, generateKeyPairSync, privateDecrypt } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/services/Logger", () => ({
	Logger: { info: vi.fn(), record: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), log: vi.fn() },
}))

import { Logger } from "@/shared/services/Logger"
import {
	CODE_RENEW_MS,
	DeviceKeyKeeper,
	type DeviceKeyRelay,
	KEY_WAIT_MS,
	type KeyDevice,
	PROOF_WAIT_MS,
	pagePolicy,
	proofValue,
	readDeviceKey,
	type StoreRecord,
} from "./relayDeviceKeys"

/** A device's key pair, as its browser would hold it. */
function deviceKey() {
	const pair = generateKeyPairSync("rsa", { modulusLength: 2048 })
	const der = pair.publicKey.export({ format: "der", type: "spki" })
	return {
		spki: der.toString("base64"),
		id: createHash("sha256").update(der).digest("hex").slice(0, 32),
		open: (sealed: string) =>
			privateDecrypt(
				{ key: pair.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
				Buffer.from(sealed, "base64"),
			).toString(),
	}
}

/** A relay kept in memory, with the calls the keeper makes of it. */
function standInRelay() {
	const state = {
		devices: [] as KeyDevice[],
		records: {} as Record<string, Record<string, StoreRecord>>,
		values: {} as Record<string, unknown>,
		assets: {} as Record<string, string>,
		codes: 0,
		removed: [] as string[],
		rights: {} as Record<string, string[]>,
		notes: [] as string[],
	}
	const relay: DeviceKeyRelay = {
		host: () => "relay.test",
		listDevices: async () => state.devices.map((device) => ({ ...device })),
		removeDevice: async (id) => {
			state.removed.push(id)
			state.devices = state.devices.filter((device) => device.id !== id)
		},
		setDeviceRights: async (id, rights) => {
			state.rights[id] = rights
		},
		createPairingCode: async () => ({ code: `CODE-${++state.codes}`, expiresInSeconds: 600 }),
		readRecords: async (store) => ({ ...(state.records[store] ?? {}) }),
		writeRecord: async (store, id, value) => {
			state.records[store] = { ...(state.records[store] ?? {}), [id]: { value, at: 1, by: "key" } }
		},
		removeRecord: async (store, id) => {
			delete state.records[store]?.[id]
		},
		readValue: async (store) => state.values[store] ?? null,
		writeValue: async (store, value) => {
			state.values[store] = value
		},
		readAsset: async (name) => (state.assets[name] ? JSON.parse(state.assets[name]) : null),
		listAssets: async () => Object.keys(state.assets),
		writeAsset: async (name, _type, body) => {
			state.assets[name] = body
		},
		removeAsset: async (name) => {
			delete state.assets[name]
		},
		proofSecret: () => "relay-key-for-tests",
		note: (text) => {
			state.notes.push(text)
		},
	}
	/** A device writes its own record, as the relay marks it. */
	const deviceWrites = (store: string, deviceId: string, value: unknown) => {
		state.records[store] = { ...(state.records[store] ?? {}), [deviceId]: { value, at: 1, by: deviceId } }
	}
	return { relay, state, deviceWrites }
}

const warned = () => vi.mocked(Logger.warn).mock.calls.map((call) => String(call[0]))
const told = () => vi.mocked(Logger.record).mock.calls.map((call) => String(call[0]))

describe("a paired device's own key", () => {
	let clock = 1_000_000
	const now = () => clock

	beforeEach(() => {
		clock = 1_000_000
		vi.mocked(Logger.warn).mockClear()
		vi.mocked(Logger.record).mockClear()
	})

	it("a device's public key is read, and anything else is not", () => {
		const key = deviceKey()
		expect(readDeviceKey(key.spki)?.id).toBe(key.id)
		expect(key.open(readDeviceKey(key.spki)!.seal("ABCD-EFGH"))).toBe("ABCD-EFGH")
		expect(readDeviceKey("not a key")).toBeNull()
		expect(readDeviceKey(undefined)).toBeNull()
		const small = generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ format: "der", type: "spki" })
		expect(readDeviceKey(small.toString("base64"))).toBeNull()
	})

	it("a code is written, sealed to the key, for a key whose device is on the list", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const key = deviceKey()
		state.devices = [{ id: "aaaa", name: "Phone", rights: ["read", "send"] }]
		deviceWrites("keys", "aaaa", { key: key.spki, id: key.id })
		await new DeviceKeyKeeper(relay, now).keepCodes()
		const file = JSON.parse(state.assets[`pair-${key.id}.json`])
		expect(key.open(file.code)).toBe("CODE-1")
		expect(file.until).toBeGreaterThan(clock)
		expect(file.until).toBeLessThan(clock + 600_000)
	})

	it("a file whose code still has time is left as it is, and one near its end is written again", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const key = deviceKey()
		state.devices = [{ id: "aaaa", name: "Phone" }]
		deviceWrites("keys", "aaaa", { key: key.spki, id: key.id })
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.keepCodes()
		await keeper.keepCodes()
		expect(state.codes).toBe(1)
		clock += 600_000 - 30_000 - CODE_RENEW_MS + 1000
		await keeper.keepCodes()
		expect(state.codes).toBe(2)
	})

	it("a key whose device is gone loses its record and its file, and gets no code", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const key = deviceKey()
		deviceWrites("keys", "gone", { key: key.spki, id: key.id })
		state.assets[`pair-${key.id}.json`] = JSON.stringify({ code: "x", until: clock + 600_000 })
		await new DeviceKeyKeeper(relay, now).keepCodes()
		expect(state.records.keys.gone).toBeUndefined()
		expect(state.assets).toEqual({})
		expect(state.codes).toBe(0)
	})

	it("removing a device removes its key and its file", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const key = deviceKey()
		state.devices = [{ id: "aaaa", name: "Phone" }]
		deviceWrites("keys", "aaaa", { key: key.spki, id: key.id })
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.keepCodes()
		await keeper.forget("aaaa")
		expect(state.records.keys.aaaa).toBeUndefined()
		expect(state.assets).toEqual({})
	})

	it("a device that paired itself and shows its key takes its earlier record's place and rights", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const key = deviceKey()
		state.devices = [{ id: "old1", name: "Phone", rights: ["read"] }]
		deviceWrites("keys", "old1", { key: key.spki, id: key.id })
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		state.devices.push({ id: "new1", name: "Phone", rights: ["read", "send"] })
		deviceWrites("keys", "new1", { key: key.spki, id: key.id })
		await keeper.watchDevices()
		expect(keeper.isHeld("new1")).toBe(true)
		const proof = key.open((state.records.proofs.new1.value as { challenge: string }).challenge)
		expect(proof).toBe(proofValue("relay-key-for-tests", "new1", key.id))
		deviceWrites("keys", "new1", { key: key.spki, id: key.id, proof })
		await keeper.watchDevices()
		expect(keeper.isHeld("new1")).toBe(false)
		expect(state.devices.map((device) => device.id)).toEqual(["new1"])
		expect(state.rights.new1).toEqual(["read"])
		expect(state.records.keys.old1).toBeUndefined()
		expect(told().some((line) => line.includes("showed its key"))).toBe(true)
	})

	it("a new device with no code asked for that shows no known key is held, then removed and logged", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const known = deviceKey()
		const own = deviceKey()
		state.devices = [{ id: "old1", name: "Phone" }]
		deviceWrites("keys", "old1", { key: known.spki, id: known.id })
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		state.devices.push({ id: "rogue", name: "Other" })
		deviceWrites("keys", "rogue", { key: own.spki, id: own.id })
		await keeper.watchDevices()
		expect(keeper.isHeld("rogue")).toBe(true)
		expect(state.removed).toEqual([])
		clock += PROOF_WAIT_MS
		await keeper.watchDevices()
		expect(state.removed).toEqual(["rogue"])
		expect(keeper.isHeld("rogue")).toBe(false)
		expect(warned().some((line) => line.includes("removed device") && line.includes("rogue"))).toBe(true)
	})

	it("a new device presenting a trusted device's key without the value is removed", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const key = deviceKey()
		state.devices = [{ id: "old1", name: "Phone" }]
		deviceWrites("keys", "old1", { key: key.spki, id: key.id })
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		state.devices.push({ id: "rogue", name: "Other" })
		deviceWrites("keys", "rogue", { key: key.spki, id: key.id, proof: "a guess" })
		await keeper.watchDevices()
		clock += PROOF_WAIT_MS
		await keeper.watchDevices()
		expect(state.removed).toEqual(["rogue"])
		expect(state.devices.map((device) => device.id)).toEqual(["old1"])
		expect(state.notes).toHaveLength(1)
		expect(state.notes[0]).toContain('A device nobody paired by hand, "Other", was removed at')
	})

	it("a new device is accepted while a code a person asked for is good", async () => {
		const { relay, state } = standInRelay()
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		await keeper.notePairingOpen(600)
		state.devices.push({ id: "hand", name: "Tablet" })
		await keeper.watchDevices()
		clock += PROOF_WAIT_MS * 2
		await keeper.watchDevices()
		expect(keeper.isHeld("hand")).toBe(false)
		expect(state.removed).toEqual([])
	})

	it("a page's log entries already written are not written again under the id it gets by pairing itself", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const key = deviceKey()
		state.devices = [{ id: "old1", name: "Phone" }]
		deviceWrites("keys", "old1", { key: key.spki, id: key.id })
		const entries = [{ at: 10, kind: "refusal", text: "told not paired" }]
		deviceWrites("page-log", "old1", { entries })
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		await keeper.readPageLogs()
		const written = () =>
			vi.mocked(Logger.warn).mock.calls.filter(([line]) => String(line).includes("told not paired")).length
		expect(written()).toBe(1)
		state.devices.push({ id: "new1", name: "Phone" })
		deviceWrites("keys", "new1", { key: key.spki, id: key.id, how: "self" })
		await keeper.watchDevices()
		const sealed = (state.records.proofs.new1.value as { challenge: string }).challenge
		deviceWrites("keys", "new1", { key: key.spki, id: key.id, how: "self", proof: key.open(sealed) })
		await keeper.watchDevices()
		deviceWrites("page-log", "new1", { entries: [...entries, { at: 11, kind: "error", text: "boom" }] })
		await keeper.readPageLogs()
		expect(written()).toBe(1)
		expect(vi.mocked(Logger.warn).mock.calls.some(([line]) => String(line).includes("boom"))).toBe(true)
	})

	it("one code asked for admits one device; the next new device must show a key", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const key = deviceKey()
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		await keeper.notePairingOpen(600)
		state.devices.push({ id: "hand", name: "Tablet" })
		deviceWrites("keys", "hand", { key: key.spki, id: key.id })
		await keeper.watchDevices()
		expect(keeper.isHeld("hand")).toBe(false)
		state.devices.push({ id: "second", name: "Other" })
		deviceWrites("keys", "second", { key: deviceKey().spki })
		await keeper.watchDevices()
		expect(keeper.isHeld("second")).toBe(true)
		clock += PROOF_WAIT_MS
		await keeper.watchDevices()
		expect(state.removed).toEqual(["second"])
	})

	it("a second code asked for closes the first code's unused place: two codes admit one device", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		await keeper.notePairingOpen(600)
		await keeper.notePairingOpen(600)
		for (const id of ["one", "two"]) {
			state.devices.push({ id, name: id })
			deviceWrites("keys", id, { key: deviceKey().spki })
		}
		await keeper.watchDevices()
		expect(keeper.isHeld("one")).toBe(false)
		expect(keeper.isHeld("two")).toBe(true)
		clock += PROOF_WAIT_MS
		await keeper.watchDevices()
		expect(state.removed).toEqual(["two"])
		expect(told().some((line) => line.includes("1 unused place of earlier codes closed"))).toBe(true)
	})

	it("a device a code admitted stays admitted when another code is asked for, which admits one more", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		await keeper.notePairingOpen(600)
		state.devices.push({ id: "hand", name: "Tablet" })
		deviceWrites("keys", "hand", { key: deviceKey().spki })
		await keeper.watchDevices()
		expect(keeper.isHeld("hand")).toBe(false)
		await keeper.notePairingOpen(600)
		state.devices.push({ id: "next", name: "Laptop" })
		deviceWrites("keys", "next", { key: deviceKey().spki })
		await keeper.watchDevices()
		expect(keeper.isHeld("hand")).toBe(false)
		expect(keeper.isHeld("next")).toBe(false)
		// A keeper started afterwards, as after a window reload, finds both on the relay's list.
		const later = new DeviceKeyKeeper(relay, now)
		await later.watchDevices()
		expect(later.isHeld("hand")).toBe(false)
		expect(later.isHeld("next")).toBe(false)
		expect(state.removed).toEqual([])
	})

	it("after a reload, only the devices on the relay's trusted list are accepted; another is judged as new", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		state.devices = [{ id: "old1", name: "Phone" }]
		const first = new DeviceKeyKeeper(relay, now)
		await first.watchDevices()
		// While no window is looking, a browser elsewhere pairs with a code it took.
		state.devices.push({ id: "rogue", name: "Other" })
		deviceWrites("keys", "rogue", { key: deviceKey().spki })
		const reloaded = new DeviceKeyKeeper(relay, now)
		await reloaded.watchDevices()
		expect(reloaded.isHeld("old1")).toBe(false)
		expect(reloaded.isHeld("rogue")).toBe(true)
		clock += PROOF_WAIT_MS
		await reloaded.watchDevices()
		expect(state.removed).toEqual(["rogue"])
		expect(state.records.trusted?.rogue).toBeUndefined()
	})

	it("the first look at a relay with no trusted list accepts every device there and starts the list", async () => {
		const { relay, state } = standInRelay()
		state.devices = [
			{ id: "aaaa", name: "Phone" },
			{ id: "bbbb", name: "Mac" },
		]
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		expect(keeper.isHeld("aaaa")).toBe(false)
		expect(keeper.isHeld("bbbb")).toBe(false)
		expect(Object.keys(state.records.trusted ?? {}).sort()).toEqual(["aaaa", "bbbb"])
		expect((state.records.trusted.aaaa.value as { how?: string }).how).toBe("first-look")
		expect(state.values["trusted-started"]).toBeTruthy()
		expect(state.removed).toEqual([])
	})

	it("each device accepted is put on the trusted list, and each one removed or gone is taken off", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const key = deviceKey()
		state.devices = [{ id: "old1", name: "Phone" }]
		deviceWrites("keys", "old1", { key: key.spki, id: key.id })
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		// Admitted by a code asked for here.
		await keeper.notePairingOpen(600)
		state.devices.push({ id: "hand", name: "Tablet" })
		deviceWrites("keys", "hand", { key: deviceKey().spki })
		await keeper.watchDevices()
		expect((state.records.trusted.hand.value as { how?: string }).how).toBe("code")
		// A page that paired itself and showed its key takes its earlier record's place on the list.
		state.devices.push({ id: "new1", name: "Phone" })
		deviceWrites("keys", "new1", { key: key.spki, id: key.id, how: "self" })
		await keeper.watchDevices()
		const sealed = (state.records.proofs.new1.value as { challenge: string }).challenge
		deviceWrites("keys", "new1", { key: key.spki, id: key.id, how: "self", proof: key.open(sealed) })
		await keeper.watchDevices()
		expect((state.records.trusted.new1.value as { how?: string }).how).toBe("key")
		expect(state.records.trusted.old1).toBeUndefined()
		// Removed in Devices.
		await keeper.forget("hand")
		expect(state.records.trusted.hand).toBeUndefined()
		// Gone from the relay's list by some other way.
		state.devices = []
		await keeper.watchDevices()
		expect(state.records.trusted.new1).toBeUndefined()
	})

	it("Remove all empties the trusted list, so the next device is judged, not accepted on a first look", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		state.devices = [{ id: "aaaa", name: "Phone" }]
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		state.devices = []
		await keeper.forgetAll()
		expect(state.records.trusted ?? {}).toEqual({})
		expect(state.values["trusted-started"]).toBeTruthy()
		state.devices.push({ id: "rogue", name: "Other" })
		deviceWrites("keys", "rogue", { key: deviceKey().spki })
		const reloaded = new DeviceKeyKeeper(relay, now)
		await reloaded.watchDevices()
		expect(reloaded.isHeld("rogue")).toBe(true)
	})

	it("a failed read of the trusted list accepts no device, and the failure is logged", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		state.devices = [{ id: "old1", name: "Phone" }]
		await new DeviceKeyKeeper(relay, now).watchDevices()
		state.devices.push({ id: "rogue", name: "Other" })
		deviceWrites("keys", "rogue", { key: deviceKey().spki })
		const readRecords = relay.readRecords
		relay.readRecords = async (store) => {
			if (store === "trusted") {
				throw new Error("relay_store_read_500")
			}
			return readRecords(store)
		}
		const reloaded = new DeviceKeyKeeper(relay, now)
		await reloaded.pass("watchDevices")
		expect(warned().some((line) => line.includes("relay_store_read_500"))).toBe(true)
		relay.readRecords = readRecords
		await reloaded.watchDevices()
		expect(reloaded.isHeld("old1")).toBe(false)
		expect(reloaded.isHeld("rogue")).toBe(true)
	})

	it("a page that paired itself is judged by its key even while a code asked for is good, and leaves that code's place free", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const key = deviceKey()
		state.devices = [{ id: "old1", name: "Phone" }]
		deviceWrites("keys", "old1", { key: key.spki, id: key.id })
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		await keeper.notePairingOpen(600)
		state.devices.push({ id: "new1", name: "Phone" })
		deviceWrites("keys", "new1", { key: key.spki, id: key.id, how: "self" })
		await keeper.watchDevices()
		expect(keeper.isHeld("new1")).toBe(true)
		const sealed = (state.records.proofs.new1.value as { challenge: string }).challenge
		deviceWrites("keys", "new1", { key: key.spki, id: key.id, how: "self", proof: key.open(sealed) })
		await keeper.watchDevices()
		expect(keeper.isHeld("new1")).toBe(false)
		expect(state.removed).toEqual(["old1"])
		state.devices.push({ id: "hand", name: "Tablet" })
		deviceWrites("keys", "hand", { key: deviceKey().spki })
		await keeper.watchDevices()
		expect(keeper.isHeld("hand")).toBe(false)
	})

	it("a device another window admitted is admitted here too, after the code's place is taken", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const first = new DeviceKeyKeeper(relay, now)
		const second = new DeviceKeyKeeper(relay, now)
		await first.watchDevices()
		await second.watchDevices()
		await first.notePairingOpen(600)
		state.devices.push({ id: "hand", name: "Tablet" })
		deviceWrites("keys", "hand", { key: deviceKey().spki })
		await first.watchDevices()
		await second.watchDevices()
		expect(first.isHeld("hand")).toBe(false)
		expect(second.isHeld("hand")).toBe(false)
	})

	it("a device that paired before a code was asked for cannot take that code's place", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		// A browser elsewhere pairs with a code it took; nothing admits it, so it waits for its key.
		state.devices.push({ id: "rogue", name: "Other" })
		deviceWrites("keys", "rogue", { key: deviceKey().spki })
		await keeper.watchDevices()
		expect(keeper.isHeld("rogue")).toBe(true)
		// A person then asks for a code for a tablet: the device already there does not take its place.
		await keeper.notePairingOpen(600)
		await keeper.watchDevices()
		expect(keeper.isHeld("rogue")).toBe(true)
		state.devices.push({ id: "hand", name: "Tablet" })
		deviceWrites("keys", "hand", { key: deviceKey().spki })
		await keeper.watchDevices()
		expect(keeper.isHeld("hand")).toBe(false)
		clock += PROOF_WAIT_MS
		await keeper.watchDevices()
		expect(state.removed).toEqual(["rogue"])
	})

	it("a new device with no key record yet is held a short while, then takes the code's place", async () => {
		const { relay, state } = standInRelay()
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		await keeper.notePairingOpen(600)
		state.devices.push({ id: "hand", name: "Tablet" })
		await keeper.watchDevices()
		expect(keeper.isHeld("hand")).toBe(true)
		clock += KEY_WAIT_MS
		await keeper.watchDevices()
		expect(keeper.isHeld("hand")).toBe(false)
		expect(state.removed).toEqual([])
	})

	it("each page's log entries are written once, with the device's name", async () => {
		const { relay, state, deviceWrites } = standInRelay()
		state.devices = [{ id: "aaaa", name: "Phone" }]
		const keeper = new DeviceKeyKeeper(relay, now)
		await keeper.watchDevices()
		deviceWrites("page-log", "aaaa", { entries: [{ at: 10, kind: "refusal", text: "told not paired" }] })
		await keeper.readPageLogs()
		await keeper.readPageLogs()
		deviceWrites("page-log", "aaaa", {
			entries: [
				{ at: 10, kind: "refusal", text: "told not paired" },
				{ at: 11, kind: "error", text: "boom" },
			],
		})
		await keeper.readPageLogs()
		const lines = warned().filter((line) => line.includes("Remote Control page"))
		expect(lines).toHaveLength(2)
		expect(lines[0]).toContain('"Phone"')
		expect(lines[0]).toContain("told not paired")
		expect(lines[1]).toContain("boom")
	})

	it("the page's policy allows each inline script by its hash and nothing from elsewhere", () => {
		const policy = pagePolicy(
			"<html><script>var a = 1;</script><p>x</p><script>var b = 2;</script></html>",
			"https://icons.test/i.png",
		)
		const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`
		expect(policy).toContain(`script-src ${hash("var a = 1;")} ${hash("var b = 2;")}`)
		expect(policy).toContain("connect-src 'self'")
		expect(policy).toContain("img-src 'self' blob: data: https://icons.test")
		// A service worker from the relay's own address, and from nowhere else.
		expect(policy.split("; ")).toContain("worker-src 'self'")
		expect(policy).not.toContain("unsafe-eval")
		expect(policy.length).toBeLessThan(2000)
	})
})
