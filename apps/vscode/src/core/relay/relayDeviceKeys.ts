import { constants, createHash, createHmac, createPublicKey, publicEncrypt } from "node:crypto"
import { Logger } from "@/shared/services/Logger"

/**
 * A paired device's own key, and what Cline Cubed does with it.
 *
 * The relay knows a device by a cookie the device's browser sends or withholds as it sees fit. So a
 * device the relay recognizes makes an RSA key pair in its browser, keeps the private half where its
 * script cannot copy it, and writes the public half to the relay's `keys` store. While Cline Cubed
 * runs it keeps a pairing code for each such key, encrypted to it, in a file on the relay that anyone
 * may fetch and only that device can read. A device told "not paired" opens its code and pairs again.
 *
 * A device that pairs that way arrives as a new record. Cline Cubed asks it to return a value sealed
 * to the key it presents; the key must be one a device Cline Cubed already trusts wrote before. A new
 * device that does not do so in time, with no code a person asked for outstanding, is removed. One
 * that does takes the place of the record it had before.
 *
 * The stores this needs are declared in RELAY_KEY_STORES. Everything here goes through the relay's
 * existing routes.
 */

/**
 * `keys`: each device's public key, written by that device under its own id. `proofs`: the value
 * Cline Cubed asks a device to return, sealed to its key, in the device's own record. `page-log`: the
 * page's own log, written by each device under its own id. `pairing-open`: until when a pairing code
 * a person asked for is good, the devices already paired when each was asked for, and which new devices
 * the codes have admitted, so every window knows whether a new device may be one typed in by hand. One
 * code admits one device, and only one that paired after that code was asked for.
 * `page-log-seen`: the time of the last log entry of each device already written to Cline Cubed's
 * log, so two windows do not write it twice. `trusted`: each device Cline Cubed has accepted, one record
 * per device, so a window that starts afresh accepts those and judges any other as new. `trusted-started`:
 * written when the trusted list was first filled, so an empty list is told apart from one never kept.
 */
export const RELAY_KEY_STORES = {
	keys: { shape: "records", read: "key", write: "owner", seconds: 31536000, max: 1000 },
	proofs: { shape: "records", read: "owner", write: "key", seconds: 600, max: 1000 },
	"page-log": { shape: "records", read: "key", write: "owner", seconds: 2592000, max: 1000 },
	"pairing-open": { shape: "value", read: "key", write: "key", seconds: 3600, max: 1000 },
	"page-log-seen": { shape: "value", read: "key", write: "key", seconds: 31536000, max: 100000 },
	trusted: { shape: "records", read: "key", write: "key", seconds: 31536000, max: 1000 },
	"trusted-started": { shape: "value", read: "key", write: "key", seconds: 31536000, max: 1000 },
} as const

/** How long a new device has to show its key before it is removed. */
export const PROOF_WAIT_MS = 45_000
/** How long a new device is given to write its key record before it is judged without one. */
export const KEY_WAIT_MS = 10_000
/** A code is written again once the one in a device's file has less than this left. */
export const CODE_RENEW_MS = 5 * 60_000
/** Taken off a code's life in the file, so the page does not send one the relay is about to drop. */
const CODE_MARGIN_MS = 30_000
const ASSET_PREFIX = "pair-"
/** A trusted device's record is written again once it is this old, so it does not lapse with the store's year. */
const TRUSTED_REFRESH_MS = 30 * 24 * 60 * 60_000

export type StoreRecord = { value: unknown; at: number; by: string }
export type KeyDevice = { id: string; name: string; rights?: string[] }

/** What `pairing-open` holds, as read (see `RELAY_KEY_STORES`). */
type PairingOpen = { alive: boolean; until: number; before: string[][]; admitted: string[]; taken: number[] }

/** What the keeper needs of the relay. Each call is one request to a route the relay already has. */
export interface DeviceKeyRelay {
	host(): string
	listDevices(): Promise<KeyDevice[]>
	removeDevice(deviceId: string): Promise<void>
	setDeviceRights(deviceId: string, rights: string[]): Promise<void>
	createPairingCode(): Promise<{ code: string; expiresInSeconds: number }>
	readRecords(store: string): Promise<Record<string, StoreRecord>>
	writeRecord(store: string, id: string, value: unknown): Promise<void>
	removeRecord(store: string, id: string): Promise<void>
	readValue(store: string): Promise<unknown>
	writeValue(store: string, value: unknown): Promise<void>
	/** The file as anyone may fetch it, or null when there is none. */
	readAsset(name: string): Promise<unknown>
	listAssets(): Promise<string[]>
	writeAsset(name: string, type: string, body: string): Promise<void>
	removeAsset(name: string): Promise<void>
	/** A secret only holders of the relay key can make, for the value a device is asked to return. */
	proofSecret(): string
	/** A line for the Remote Control popover. */
	note(text: string): void
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A public key as a device wrote it: base64 of its SPKI form. Null unless it is an RSA key of 2048 bits or more. */
export function readDeviceKey(spkiBase64: unknown): { id: string; seal: (text: string) => string } | null {
	if (typeof spkiBase64 !== "string" || spkiBase64.length < 100 || spkiBase64.length > 2000) {
		return null
	}
	try {
		const der = Buffer.from(spkiBase64, "base64")
		const key = createPublicKey({ key: der, format: "der", type: "spki" })
		if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
			return null
		}
		return {
			id: createHash("sha256").update(der).digest("hex").slice(0, 32),
			seal: (text) =>
				publicEncrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(text)).toString(
					"base64",
				),
		}
	} catch {
		return null
	}
}

/** The value a device must return to show it holds a key: the same for every window that holds the relay key. */
export function proofValue(secret: string, deviceId: string, keyId: string): string {
	return createHmac("sha256", secret).update(`cline-cubed-proof:${deviceId}:${keyId}`).digest("hex").slice(0, 40)
}

/**
 * The Content-Security-Policy for the chat page as the relay serves it: only the page's own inline
 * scripts run, each allowed by its hash, and the page connects to and loads from its own address, the
 * brand icon's, and pictures the person chose. `served` is the document exactly as the relay sends it,
 * or several such documents, whose scripts are then all allowed.
 */
export function pagePolicy(served: string | string[], iconUrl: string): string {
	const hashes: string[] = []
	for (const document of Array.isArray(served) ? served : [served]) {
		const pattern = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi
		for (let match = pattern.exec(document); match; match = pattern.exec(document)) {
			const hash = `'sha256-${createHash("sha256").update(match[1], "utf8").digest("base64")}'`
			if (!hashes.includes(hash)) {
				hashes.push(hash)
			}
		}
	}
	let iconOrigin = ""
	try {
		iconOrigin = new URL(iconUrl).origin
	} catch {
		iconOrigin = ""
	}
	return [
		"default-src 'none'",
		`script-src ${hashes.length ? hashes.join(" ") : "'none'"}`,
		"style-src 'unsafe-inline'",
		`img-src 'self' blob: data:${iconOrigin ? ` ${iconOrigin}` : ""}`,
		"connect-src 'self'",
		"media-src 'self' blob:",
		"manifest-src 'self'",
		// A service worker, from the relay's own address only. Without this the browser falls back to
		// script-src, which allows only the page's inline scripts, and refuses to register any worker.
		"worker-src 'self'",
		"font-src 'self'",
		"form-action 'self'",
		"base-uri 'none'",
		"frame-ancestors 'none'",
	].join("; ")
}

const PASS_NAMES = {
	watchDevices: "the look at the device list",
	keepCodes: "keeping each device's pairing file",
	readPageLogs: "reading the pages' logs",
} as const

type PageLogEntry = { at: number; kind: string; text: string; code?: string }

/**
 * Keeps each device's pairing file fresh, judges new devices, and writes the pages' logs to Cline
 * Cubed's own. Every pass is safe to run from several windows and computers at once: each reads the
 * relay's state and does only what is still undone.
 */
export class DeviceKeyKeeper {
	/** Devices this keeper accepts: those on the relay's trusted list at its first look, and those accepted since. */
	private trusted = new Set<string>()
	/** New devices not yet accepted, with when this keeper first saw each. */
	private held = new Map<string, number>()
	/** Held devices already logged as waiting to show their key. */
	private waiting = new Set<string>()
	private looked = false
	private failed = new Map<string, { text: string; at: number }>()
	private names = new Map<string, string>()

	constructor(
		private readonly relay: DeviceKeyRelay,
		private readonly now: () => number = Date.now,
	) {}

	/** Whether what this device sends is to be left unapplied: it is new and has not shown its key. */
	isHeld(deviceId: string): boolean {
		return this.held.has(deviceId)
	}

	/** A person asked for a pairing code: a new device may be typed in by hand until it lapses. */
	async notePairingOpen(expiresInSeconds: number): Promise<void> {
		const open = await this.readPairingOpen()
		const until = this.now() + expiresInSeconds * 1000
		// The devices already paired cannot have used this code: none of them may take its place.
		const paired = (await this.relay.listDevices()).map((device) => device.id)
		if (!open.alive) {
			await this.relay.writeValue("pairing-open", { until, before: [paired], admitted: [], taken: [] })
			return
		}
		// A new code closes the places earlier codes left untaken: one device per code asked for, from now on.
		// The devices those codes admitted stay admitted.
		const unused = open.before.filter((_, slot) => !open.taken.includes(slot)).length
		await this.relay.writeValue("pairing-open", {
			until: Math.max(until, open.until),
			before: [paired],
			admitted: open.admitted,
			taken: open.admitted.map(() => -1),
		})
		if (unused > 0) {
			Logger.record(
				`Relay ${this.relay.host()}: a new pairing code was asked for; ${unused} unused place${unused === 1 ? "" : "s"} of earlier codes closed`,
			)
		}
	}

	/** Puts a device on the relay's trusted list, then accepts it here; a failed write leaves it unaccepted. */
	private async trust(deviceId: string, how: "first-look" | "code" | "key"): Promise<void> {
		await this.relay.writeRecord("trusted", deviceId, { how, since: this.now() })
		this.trusted.add(deviceId)
	}

	/** Takes a device off the relay's trusted list and off this keeper's. */
	private async untrust(deviceId: string): Promise<void> {
		this.trusted.delete(deviceId)
		await this.relay.removeRecord("trusted", deviceId)
	}

	/**
	 * The codes asked for by hand: until when they are good; for each code, the devices already paired
	 * when it was asked for (`before`); and the devices they admitted, each with the code it took (`taken`).
	 */
	private async readPairingOpen(): Promise<PairingOpen> {
		const open = (await this.relay.readValue("pairing-open")) as {
			until?: unknown
			before?: unknown
			admitted?: unknown
			taken?: unknown
		} | null
		const until = typeof open?.until === "number" ? open.until : 0
		const ids = (list: unknown): string[] =>
			Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : []
		const before = Array.isArray(open?.before) ? open.before.map(ids) : []
		const admitted = ids(open?.admitted)
		const taken = Array.isArray(open?.taken) ? open.taken.filter((slot): slot is number => typeof slot === "number") : []
		return {
			alive: until > this.now() && before.length > 0,
			until,
			before,
			admitted,
			taken: taken.length === admitted.length ? taken : admitted.map(() => -1),
		}
	}

	/**
	 * The code's place a new device may take: one asked for before the device paired (the device is not
	 * among those already paired then) and not yet taken. The latest such place is given, so a device that
	 * paired later can still take an earlier one. -1 for none.
	 */
	private freePlace(open: PairingOpen, deviceId: string): number {
		for (let slot = open.before.length - 1; slot >= 0; slot--) {
			if (!open.before[slot].includes(deviceId) && !open.taken.includes(slot)) {
				return slot
			}
		}
		return -1
	}

	/** A person removed this device: its key and its file go with it, so it cannot pair itself again. */
	async forget(deviceId: string): Promise<void> {
		this.release(deviceId)
		await this.untrust(deviceId)
		const records = await this.relay.readRecords("keys")
		const key = readDeviceKey((records[deviceId]?.value as { key?: unknown } | undefined)?.key)
		await this.relay.removeRecord("keys", deviceId)
		if (key && !Object.entries(records).some(([id, record]) => id !== deviceId && this.keyOf(record)?.id === key.id)) {
			await this.relay.removeAsset(`${ASSET_PREFIX}${key.id}.json`)
		}
	}

	/** Every device was removed: every key and file goes. */
	async forgetAll(): Promise<void> {
		this.trusted.clear()
		this.held.clear()
		this.waiting.clear()
		// The list is emptied but stays started, so the next device is judged, not accepted on a first look.
		for (const id of Object.keys(await this.relay.readRecords("trusted"))) {
			await this.relay.removeRecord("trusted", id)
		}
		await this.relay.writeValue("trusted-started", { at: this.now() })
		for (const id of Object.keys(await this.relay.readRecords("keys"))) {
			await this.relay.removeRecord("keys", id)
		}
		for (const name of await this.relay.listAssets()) {
			if (name.startsWith(ASSET_PREFIX)) {
				await this.relay.removeAsset(name)
			}
		}
	}

	private keyOf(record: StoreRecord | undefined) {
		return readDeviceKey((record?.value as { key?: unknown } | undefined)?.key)
	}

	private label(deviceId: string): string {
		const name = this.names.get(deviceId)
		return name ? `"${name}" (${deviceId})` : deviceId
	}

	/**
	 * Looks at the device list and judges each new device. Run every few seconds. The first look accepts
	 * the devices on the relay's trusted list; on a relay where that list was never kept, every device
	 * already there, which then starts the list.
	 */
	async watchDevices(): Promise<void> {
		const devices = await this.relay.listDevices()
		const present = new Set(devices.map((device) => device.id))
		for (const device of devices) {
			this.names.set(device.id, device.name)
		}
		for (const id of [...this.trusted]) {
			if (!present.has(id)) {
				await this.untrust(id)
			}
		}
		for (const id of [...this.held.keys()]) {
			if (!present.has(id)) {
				this.release(id)
			}
		}
		if (!this.looked) {
			if (!(await this.relay.readValue("trusted-started"))) {
				// The list was never kept here: the devices already paired are accepted, once.
				for (const id of present) {
					await this.trust(id, "first-look")
				}
				await this.relay.writeValue("trusted-started", { at: this.now() })
				this.looked = true
				Logger.record(`Relay ${this.relay.host()}: the trusted device list was started with ${present.size} device(s)`)
				return
			}
			const listed = await this.relay.readRecords("trusted")
			for (const [id, record] of Object.entries(listed)) {
				if (!present.has(id)) {
					await this.relay.removeRecord("trusted", id)
					continue
				}
				if (this.now() - record.at * 1000 >= TRUSTED_REFRESH_MS) {
					await this.relay.writeRecord("trusted", id, record.value)
				}
				this.trusted.add(id)
			}
			await this.relay.writeValue("trusted-started", { at: this.now() })
			this.looked = true
		}
		const fresh = devices.filter((device) => !this.trusted.has(device.id))
		if (fresh.length === 0) {
			return
		}
		const open = await this.readPairingOpen()
		const keys = await this.relay.readRecords("keys")
		for (const device of fresh) {
			if (!this.held.has(device.id)) {
				this.held.set(device.id, this.now())
			}
			const record = keys[device.id]
			// A page that paired itself says so, and is judged by its key alone.
			const pairedItself = (record?.value as { how?: unknown } | undefined)?.how === "self"
			if (!pairedItself) {
				const admittedBefore = open.admitted.includes(device.id)
				if (!admittedBefore && open.alive && !record && this.now() - (this.held.get(device.id) ?? 0) < KEY_WAIT_MS) {
					// Its page has not written its key record yet: that record says how it paired.
					continue
				}
				const place = admittedBefore || !open.alive ? -1 : this.freePlace(open, device.id)
				if (admittedBefore || place >= 0) {
					if (!admittedBefore) {
						open.admitted.push(device.id)
						open.taken.push(place)
						await this.relay.writeValue("pairing-open", {
							until: open.until,
							before: open.before,
							admitted: open.admitted,
							taken: open.taken,
						})
					}
					await this.trust(device.id, "code")
					this.release(device.id)
					Logger.record(`Relay ${this.relay.host()}: device ${this.label(device.id)} paired with a code asked for here`)
					continue
				}
			}
			if (!this.waiting.has(device.id)) {
				this.waiting.add(device.id)
				Logger.record(`Relay ${this.relay.host()}: new device ${this.label(device.id)}; waiting for it to show its key`)
			}
			await this.judge(device, devices, keys)
		}
	}

	private release(deviceId: string): void {
		this.held.delete(deviceId)
		this.waiting.delete(deviceId)
	}

	private async judge(device: KeyDevice, devices: KeyDevice[], keys: Record<string, StoreRecord>): Promise<void> {
		const key = this.keyOf(keys[device.id])
		// The key must be one a trusted device wrote before: a key of the newcomer's own making proves nothing.
		const before = key
			? Object.keys(keys).filter((id) => id !== device.id && this.trusted.has(id) && this.keyOf(keys[id])?.id === key.id)
			: []
		if (key && before.length > 0) {
			const wanted = proofValue(this.relay.proofSecret(), device.id, key.id)
			const given = (keys[device.id].value as { proof?: unknown }).proof
			if (given === wanted) {
				await this.accept(device, before, devices)
				return
			}
			await this.relay.writeRecord("proofs", device.id, { challenge: key.seal(wanted) })
		}
		if (this.now() - (this.held.get(device.id) ?? this.now()) >= PROOF_WAIT_MS) {
			await this.relay.removeDevice(device.id)
			this.release(device.id)
			Logger.warn(
				`Relay ${this.relay.host()}: removed device ${this.label(device.id)}. It paired with no code asked for here and did not show a known key within ${Math.round(PROOF_WAIT_MS / 1000)} seconds.`,
			)
			this.relay.note(
				`A device nobody paired by hand${this.names.get(device.id) ? `, "${this.names.get(device.id)?.slice(0, 60)}",` : ""} was removed at ${new Date(this.now()).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`,
			)
			await this.relay.removeRecord("keys", device.id)
			await this.relay.removeRecord("proofs", device.id)
		}
	}

	/** The newcomer showed its key: it takes the place of the records that key had before. */
	private async accept(device: KeyDevice, before: string[], devices: KeyDevice[]): Promise<void> {
		await this.trust(device.id, "key")
		this.release(device.id)
		Logger.record(`Relay ${this.relay.host()}: device ${this.label(device.id)} paired itself again and showed its key`)
		for (const oldId of before) {
			const old = devices.find((candidate) => candidate.id === oldId)
			if (old?.rights && JSON.stringify([...old.rights].sort()) !== JSON.stringify([...(device.rights ?? [])].sort())) {
				await this.relay.setDeviceRights(device.id, old.rights)
				Logger.record(
					`Relay ${this.relay.host()}: device ${this.label(device.id)} given the rights ${old.rights.join(", ")}`,
				)
			}
			if (old) {
				await this.relay.removeDevice(oldId)
			}
			await this.relay.removeRecord("keys", oldId)
			await this.untrust(oldId)
			Logger.record(`Relay ${this.relay.host()}: its earlier record ${this.label(oldId)} was retired`)
		}
		await this.relay.removeRecord("proofs", device.id)
		// The page sends its whole log under its new id: what was written from the earlier record is not written again.
		const seen = { ...(((await this.relay.readValue("page-log-seen")) as Record<string, number> | null) ?? {}) }
		const already = Math.max(0, ...before.map((oldId) => (typeof seen[oldId] === "number" ? seen[oldId] : 0)))
		if (already > (seen[device.id] ?? 0)) {
			// The earlier record's own entry stays: its log is still on the relay until it lapses.
			seen[device.id] = already
			await this.relay.writeValue("page-log-seen", seen)
		}
	}

	/**
	 * Writes a fresh code to the file of every key whose device is on the list, where the code there
	 * has little time left; removes the key record and file of a device that is gone. Run every few minutes.
	 */
	async keepCodes(): Promise<void> {
		const present = new Set((await this.relay.listDevices()).map((device) => device.id))
		const keys = await this.relay.readRecords("keys")
		const wanted = new Set<string>()
		for (const [deviceId, record] of Object.entries(keys)) {
			const key = this.keyOf(record)
			if (!key || !present.has(deviceId)) {
				await this.relay.removeRecord("keys", deviceId)
				continue
			}
			if (this.held.has(deviceId) || wanted.has(key.id)) {
				continue
			}
			wanted.add(key.id)
			const name = `${ASSET_PREFIX}${key.id}.json`
			const file = (await this.relay.readAsset(name)) as { until?: number } | null
			if (typeof file?.until === "number" && file.until - this.now() > CODE_RENEW_MS) {
				continue
			}
			const made = await this.relay.createPairingCode()
			await this.relay.writeAsset(
				name,
				"application/json",
				JSON.stringify({ code: key.seal(made.code), until: this.now() + made.expiresInSeconds * 1000 - CODE_MARGIN_MS }),
			)
		}
		for (const name of await this.relay.listAssets()) {
			if (name.startsWith(ASSET_PREFIX) && !wanted.has(name.slice(ASSET_PREFIX.length, -".json".length))) {
				await this.relay.removeAsset(name)
			}
		}
	}

	/** Writes each page's log entries not yet written to Cline Cubed's own log. Run every minute. */
	async readPageLogs(): Promise<void> {
		const logs = await this.relay.readRecords("page-log")
		if (Object.keys(logs).length === 0) {
			return
		}
		const seen = { ...(((await this.relay.readValue("page-log-seen")) as Record<string, number> | null) ?? {}) }
		let wrote = false
		for (const [deviceId, record] of Object.entries(logs)) {
			const entries = (record.value as { entries?: unknown } | null)?.entries
			if (!Array.isArray(entries)) {
				continue
			}
			const last = typeof seen[deviceId] === "number" ? seen[deviceId] : 0
			for (const entry of entries as PageLogEntry[]) {
				if (!entry || typeof entry.at !== "number" || entry.at <= last) {
					continue
				}
				const text = String(entry.text ?? "")
					.replace(/[\r\n]+/g, " ")
					.slice(0, 600)
				Logger.warn(
					`Remote Control page on ${this.label(deviceId)}, ${new Date(entry.at).toLocaleString()} [${String(entry.kind ?? "").slice(0, 20)}]: ${text}${entry.code ? ` (page code ${String(entry.code).slice(0, 60)})` : ""}`,
				)
				seen[deviceId] = Math.max(seen[deviceId] ?? 0, entry.at)
				wrote = true
			}
		}
		if (wrote) {
			await this.relay.writeValue("page-log-seen", seen)
		}
	}

	/** Runs one pass and logs its failure, so one failed request does not stop the passes after it. */
	async pass(what: "watchDevices" | "keepCodes" | "readPageLogs"): Promise<void> {
		try {
			await this[what]()
			this.failed.delete(what)
		} catch (error) {
			// The same failure of the same pass is logged again only after a minute.
			const text = message(error)
			const last = this.failed.get(what)
			if (!last || last.text !== text || this.now() - last.at >= 60_000) {
				this.failed.set(what, { text, at: this.now() })
				Logger.warn(`Relay ${this.relay.host()}: ${PASS_NAMES[what]} failed: ${text}`)
			}
		}
	}
}
