import { createHash } from "node:crypto"
import { RELAY_UNREACHABLE_PREFIX } from "@/shared/ExtensionMessage"
import { Logger } from "@/shared/services/Logger"
import { CHAT_NOTICE_LABELS, type ChatNoticeKind } from "../notifications/chatNotifier"
import { isPushSubscription, sendWebPush, type VapidKeys } from "../notifications/webPush"
import type { ComputerIdentity } from "./computerIdentity"
import { chatDisplayCodeFor, chatDisplayDocumentFor, RELAY_PROTOCOL } from "./relayBundle"
import { DISPLAY_SOURCE_TOKEN, INSTALLED_BASE_TOKEN, PAGE_LABEL_TOKEN, PAGE_SENT_AT_TOKEN } from "./relayChatPage"
import { DeviceKeyKeeper, type DeviceKeyRelay, pagePolicy, RELAY_KEY_STORES, type StoreRecord } from "./relayDeviceKeys"
import { assetSha256, pushAssets } from "./relayPushAssets"

export type RelayLinkState = "idle" | "connecting" | "connected" | "failed"

export type RelayLinkStatus = {
	state: RelayLinkState
	host: string
	error: string
	lastAttemptAt: number
	consecutiveFailures: number
	nextPollInMs: number
	/** Something about the relay worth telling the person while it works, such as being out of date; "" for nothing. */
	notice: string
	/** What the notice is about, so it can be titled without reading its text; "" with no notice. */
	noticeKind: RelayNoticeKind
	/** The version of Cline Cubed that wrote the relay's index.php, as `health` reports it; "" until known. */
	installedVersion: string
	/** The version of the chat display code the relay serves; "" until known. */
	displayVersion: string
	/** Where that code came from: "sent" (auto-updated by Cline Cubed) or "built-in" (the installed base); "" until known. */
	displaySource: string
	/**
	 * What the relay's own check (`check`) found after the link failed or the relay reported a problem,
	 * in plain words; "" when none was asked, the relay cannot check itself, or the check could not be reached.
	 */
	checkFinding: string
	/**
	 * Notes the popover keeps until the person clears them (`clearNotes`): a wrong pair code sent to the
	 * relay, and a device removed because nobody paired it by hand. "" when there are none.
	 */
	notes: string
}

/** What the relay's `check` route answers. */
export type RelaySelfCheck = {
	writes?: boolean
	locks?: boolean
	files?: { name: string; size: number; changedAt: number }[]
	failures?: { at: number; route: string; error: string }[]
}

/** The relay's self-check, put in one plain line for the Remote Control popover. */
export function selfCheckFinding(check: RelaySelfCheck): string {
	const problems: string[] = []
	if (check.writes === false && check.locks === false) {
		problems.push("it cannot write to its data folder or lock its files")
	} else if (check.writes === false) {
		problems.push("it cannot write to its data folder")
	} else if (check.locks === false) {
		problems.push("it cannot lock its data files")
	}
	const failures = Array.isArray(check.failures) ? check.failures : []
	const last = failures[failures.length - 1]
	if (last) {
		const when = new Date(Number(last.at) * 1000).toLocaleString("en-US", {
			month: "short",
			day: "numeric",
			hour: "numeric",
			minute: "2-digit",
		})
		const count = failures.length === 1 ? "1 failure" : `${failures.length} failures`
		problems.push(`it recorded ${count}, the last on ${when}: ${last.error}${last.route ? ` (${last.route})` : ""}`)
	}
	return problems.length === 0 ? "The relay's own check found no problem." : `The relay's own check: ${problems.join("; ")}.`
}

/** update-needed: a relay from before automatic updates; behind: older, with automatic updates off;
 *  update-failed: sending it the current chat display code failed; newer-base: a relay whose installed
 *  base lists no abilities (4.1.32), or lacks those notices to a phone with its page closed need, which
 *  keeps working while a newer installed base is available. While it is up, `health` is re-read every few
 *  seconds, so an upload is taken in at once. */
export type RelayNoticeKind = "" | "update-needed" | "behind" | "update-failed" | "newer-base" | "newer-display"

/** What `health` says about the relay. A relay from before protocol numbers reports neither display field. */
type RelayHealth = {
	version?: string
	protocol?: number
	displayVersion?: string
	displaySource?: string
	/** What the relay can do beyond the routes every protocol-1 relay has; an older relay reports none. */
	abilities?: unknown
}

/**
 * The relay's server as its PHP sees it. `settings` holds PHP's limits and switches by name, as PHP
 * reports them (sizes in PHP's own shorthand, such as "8M"). A setting is absent when the server
 * does not have it, or when its value is not shaped like a limit, a switch or a short name.
 */
export type RelayServerDetails = {
	phpVersion: string
	phpInterface: string
	os: string
	webServer: string
	extensions: string[]
	settings: Record<string, string>
	dataDirWritable: boolean
	diskFreeBytes: number | null
	serverTime: number
}

/** An asset's type by the ending of its name, as an installed base with `asset-types-by-name` reads it
 *  (`ASSET_TYPES_BY_ENDING` in `relayBundle.ts`); undefined for an ending it does not know. */
const ASSET_TYPES_BY_ENDING: Record<string, string> = {
	js: "text/javascript",
	css: "text/css",
	json: "application/json",
	webmanifest: "application/manifest+json",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	svg: "image/svg+xml",
	ico: "image/x-icon",
	woff2: "font/woff2",
}

export function assetTypeByName(name: string): string | undefined {
	const dot = name.lastIndexOf(".")
	return dot === -1
		? undefined
		: Object.hasOwn(ASSET_TYPES_BY_ENDING, name.slice(dot + 1))
			? ASSET_TYPES_BY_ENDING[name.slice(dot + 1)]
			: undefined
}

export const UPLOAD_ONCE =
	"Use Get installer and upload the new index.php over the old one; your relay key and paired devices stay."

/** The notice for a relay on the 4.1.32 installed base, which lists no abilities. */
export function newerBaseNotice(version: string | undefined): string {
	return `Our goal in the last update was a thin-client relay for Remote Control that never needs manual updating. However, we discovered that it should have been made thinner, in a few important ways. Our apologies. This relay's index.php (v${version || "unknown"}) keeps working. A newer one is available that lets Cline Cubed replace the relay key, unpair every device at once, and fit images to what your server accepts. ${UPLOAD_ONCE}`
}

/** The abilities notices to a phone with its page closed need from the installed base. */
const CLOSED_PAGE_ABILITIES = ["asset-types-by-name", "labelled-headers"]

/** The notice for a relay whose installed base lists abilities but not those notices to a closed page need. */
export const CLOSED_PAGE_BASE_NOTICE =
	"Notify me works in VS Code, and on the Remote Control page while it is open, with the relay you already have. Notices on your phone while its Remote Control page is closed need a new index.php. Get installer makes it; upload it once over the old one. Your relay key and paired devices stay."

/** What is left to tell about a relay whose chat display code is current: that a newer installed base is available, or nothing. */
function noticeWhenCurrent(health: RelayHealth): { notice: string; noticeKind: RelayNoticeKind } {
	if (!Array.isArray(health.abilities)) {
		return { notice: newerBaseNotice(health.version), noticeKind: "newer-base" }
	}
	return CLOSED_PAGE_ABILITIES.every((ability) => relayCan(health, ability))
		? { notice: "", noticeKind: "" }
		: { notice: CLOSED_PAGE_BASE_NOTICE, noticeKind: "newer-base" }
}

/** `from`: on an event a paired device sent, that device's id, set by the relay and never by the device. */
/**
 * An event in a chat's queue. `from` is set by the relay on what a paired device sent; `to` addresses an
 * event the extension sends to one device, which installed bases from 4.1.33 on honor and older ones
 * give to every device.
 */
export type RelayEvent = { kind: string; payload: unknown; sentAt: number; seq?: number; from?: string; to?: string }

/** A size in PHP's own shorthand ("8M", "512K", "1G", "1048576") in bytes; null when it is not one. */
export function phpSizeInBytes(value: string | undefined): number | null {
	const match = /^\s*(\d+)\s*([KMG]?)\s*$/i.exec(value ?? "")
	if (!match) {
		return null
	}
	const scale = { "": 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 }[match[2].toUpperCase() as "" | "K" | "M" | "G"]
	return Number(match[1]) * scale
}

/**
 * The most one request to the relay should carry, from what its server reported: PHP's
 * `post_max_size`, less a tenth for what a request adds around what it carries. Null when the
 * server reported no limit ("0"), reported nothing, or the relay cannot report its server.
 */
export function relayRequestLimit(details: RelayServerDetails | null): number | null {
	const bytes = phpSizeInBytes(details?.settings.post_max_size)
	return bytes ? Math.floor(bytes * 0.9) : null
}

/**
 * The label the chat display code is sent under: this version and the first 8 hex digits of the
 * code's SHA-256, such as `4.1.33+3fa9c21b`, so code rebuilt under the same version number still
 * differs from what the relay holds. Both installed bases take `^[0-9A-Za-z.+-]{1,40}$`.
 */
export function displayLabel(version: string, html: string, buildTime?: number): string {
	const label = `${version}+${createHash("sha256").update(html).digest("hex").slice(0, 8)}`
	return buildTime !== undefined && Number.isSafeInteger(buildTime) && buildTime > 0
		? `${label}+${buildTime.toString(36)}`
		: label
}

/** When this build was made, in seconds, as `esbuild.mjs` writes it in; undefined in a build without it. */
export function buildTimeOfThisBuild(): number | undefined {
	const value = Number(process.env.CLINE_CUBED_BUILD_TIME)
	return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

/**
 * Which of two chat display labels is from the newer build: above 0 when `a` is, below 0 when `b` is, 0
 * when neither is. The version is compared part by part as numbers, then the build time; a label without
 * a build time is older than one with, at the same version. null when either cannot be read, so the
 * relay's code is replaced as before.
 */
export function compareDisplayLabels(a: string, b: string): number | null {
	const read = (label: string) => {
		const [version, hash, stamp] = label.split("+")
		const parts = (version ?? "").split(".")
		if (!hash || parts.some((part) => !/^[0-9]+$/.test(part))) {
			return null
		}
		const time = stamp === undefined ? -1 : Number.parseInt(stamp, 36)
		return Number.isNaN(time) ? null : { parts: parts.map(Number), time }
	}
	const left = read(a)
	const right = read(b)
	if (!left || !right) {
		return null
	}
	for (let i = 0; i < Math.max(left.parts.length, right.parts.length); i++) {
		const diff = (left.parts[i] ?? 0) - (right.parts[i] ?? 0)
		if (diff !== 0) {
			return diff
		}
	}
	return left.time - right.time
}

/** The chat display code with the time it is sent written in, for its About to show. */
export function withSendTime(html: string, sentAt: number): string {
	return html.split(PAGE_SENT_AT_TOKEN).join(String(sentAt))
}

/**
 * Cline Cubed: the chat display code with its own label written in, as the send time is, after the
 * label is worked out from the code without it, so writing it in never changes the label.
 */
export function withLabel(html: string, label: string): string {
	return html.split(PAGE_LABEL_TOKEN).join(label)
}

/** The version part of a display label, which is what a person is shown. */
export function versionOf(label: string): string {
	return label.split("+")[0]
}

/** How often `health` is read again while a notice asks for a new installed base. */
const HEALTH_REREAD_MS = 5_000

/** The header that keeps a browser from showing a chat page served before an upload. */
const PAGE_CACHE_HEADER = "Cache-Control"
const PAGE_CACHE_VALUE = "no-store"

/** The abilities a relay lists in `health`; none from a relay before abilities. */
function abilitiesOf(health: RelayHealth): string[] {
	return Array.isArray(health.abilities)
		? health.abilities.filter((ability): ability is string => typeof ability === "string")
		: []
}

/** Whether a relay lists an ability in `health`. A relay from before abilities lists none. */
function relayCan(health: RelayHealth, ability: string): boolean {
	return Array.isArray(health.abilities) && health.abilities.includes(ability)
}

/**
 * The stores Cline Cubed keeps in a relay's table. `chats`: each shared chat's name and whether it
 * is working, written by Cline Cubed and read by a paired device holding the right to read, for the
 * page's list of chats. `presence`: a record each paired device writes for itself while a page is
 * open, read by Cline Cubed alone, for when each device was last heard from. `windows`: a record
 * each VS Code window with Remote Control connected writes for itself every minute (its computer and
 * folder), read by a paired device with the right to read, so the page can offer a new chat in it; a
 * closed or sleeping window's record lapses after three minutes. `requests`: a new chat asked for
 * from the page, naming the window, written by a paired device with the right to send and read by
 * Cline Cubed alone, which removes each one as it takes it. `notices`: one list for every shared chat
 * (the stream `NOTICES_STREAM`), each entry a chat's event (an approval waiting, a question, a turn
 * finished, an error, a command still running) with the chat's id and name and never its content,
 * written by Cline Cubed and read by a paired device with the right to read, so an open page can alert
 * for any chat; each entry is kept an hour. `push`: a record each paired device writes for itself, its
 * browser's push subscription, read by Cline Cubed alone, so a notice can reach that device with its page
 * closed; kept a year, and written again each time the page opens.
 */
export const RELAY_STORES = {
	chats: { shape: "records", read: "right:read", write: "key", seconds: 86400, max: 1000 },
	presence: { shape: "records", read: "key", write: "owner", seconds: 600, max: 1000 },
	windows: { shape: "records", read: "right:read", write: "key", seconds: 180, max: 1000 },
	requests: { shape: "records", read: "key", write: "right:send", seconds: 120, max: 50 },
	notices: { shape: "stream", read: "right:read", write: "key", seconds: 3600, max: 200 },
	push: { shape: "records", read: "key", write: "owner", seconds: 31536000, max: 1000 },
} as const

/**
 * A device's presence record older than this means its Remote Control page is closed or hidden: the page
 * writes it every 60 seconds only while it is visible, so two minutes allows one missed beat. It is only the
 * fallback: the page marks its record hidden the moment it leaves the screen, which counts at once.
 */
export const PAGE_CLOSED_AFTER_SECONDS = 120

/** A notice's notification tag: its chat and when it was written, so each notice is its own notification. */
export function noticeTag(chatId: string, sentAt: number): string {
	return `${chatId}:${sentAt}`
}

/** The one stream in the `notices` store: every shared chat's notices, in the order they were written. */
export const NOTICES_STREAM = "all"

/**
 * The relay's own settings Cline Cubed asks for: how many wrong pair codes are accepted before pairing
 * locks, and for how many seconds it stays locked. Kept in the table's `settings`, with any others there.
 */
export const RELAY_SETTINGS = { pairAttempts: 5, pairLockSeconds: 3600 } as const

/** Every store Cline Cubed keeps in a relay's table: the chat list's, and those a device's own key needs. */
const TABLE_STORES = { ...RELAY_STORES, ...RELAY_KEY_STORES }

/** How often the device list is looked at for a new device, each device's pairing file is kept, and the pages' logs and the page's policy are read. */
const DEVICE_WATCH_MS = 5_000
const DEVICE_CODES_MS = 60_000
const PAGE_LOGS_MS = 60_000
const PAGE_POLICY_HEADER = "Content-Security-Policy"
/** Text only the chat page carries, so a host's verification page is never mistaken for it. */
const CHAT_PAGE_MARK = 'id="pair-view"'

/** How often the relay's `check` is read while the link is up. */
const RELAY_WATCH_MS = 60_000
/** The relay's files, named in its `check`, that report a change to pairing. */
const PAIR_ATTEMPTS_FILE = "pair-attempts.json"
const DEVICES_FILE = "devices.json"

/** A time in seconds, as a person reads it: month, day, 12-hour clock. */
function seconds12Hour(seconds: number): string {
	return new Date(Number(seconds) * 1000).toLocaleString("en-US", {
		month: "short",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	})
}

/** How often a window rewrites its record in the `windows` store, well inside the store's three minutes. */
const WINDOW_RECORD_MS = 60_000
/** How often a window reads the `requests` store for a new chat asked for in it. */
const REQUESTS_EVERY_MS = 3_000
/** A new chat's id on the relay: the request's own id, of the form the page makes. */
export const NEW_CHAT_ID = /^new_[a-f0-9]{24}$/

/** A chat's name and whether it is working, as the events being sent state them; what they do not state is left out. */
function chatStateOf(events: RelayEvent[]): { name?: string; working?: boolean } {
	const state: { name?: string; working?: boolean } = {}
	for (const event of events) {
		const payload = (event.payload ?? {}) as { working?: unknown; title?: unknown }
		const statesWorking = event.kind === "working" || event.kind === "update" || event.kind === "snapshot"
		if (statesWorking && typeof payload.working === "boolean") {
			state.working = payload.working
		}
		if ((event.kind === "title" || event.kind === "snapshot") && typeof payload.title === "string") {
			state.name = payload.title
		}
	}
	return state
}

export type RelayLinkOptions = {
	/** Where the user installed the relay, e.g. https://example.com/relay */
	url: string
	/** The value written into the bundle's relay.key file. */
	key: string
	/** The version this extension is. A relay serving older chat display code is sent this version's. */
	extensionVersion: string
	/** Send the relay this version's chat display code when its copy is older. On unless set false. */
	autoUpdate?: boolean
	/** When this build was made, in seconds, carried in its display label; `buildTimeOfThisBuild()` unless set. */
	buildTime?: number
	pollIntervalMs?: number
	/**
	 * This VS Code window's id: made once per workspace and kept in its storage (`windowIdFrom`), so it is the
	 * same after a window reload or an extension host restart. A chat this window owns carries it in its record on the
	 * relay, and a window leaves out of its poll every chat whose record names another window. Without one,
	 * no record names a window and every shared chat is polled.
	 */
	windowId?: string
	/**
	 * The computer this window runs on, as Remote Control shows it: written into every shared chat's record,
	 * so the page can group the chats under the computer they are on. Without one, records carry none.
	 */
	computer?: ComputerIdentity
	/** This window's workspace folder, as its record in the `windows` store names it. */
	folder?: string
	/**
	 * The key pair web push notices to paired phones are signed with, made once and kept by the caller. Without
	 * it, no notice is pushed to a phone and no push asset is kept on the relay.
	 */
	pushKeys?: () => VapidKeys | undefined
	/**
	 * Whether a paired device may start a new chat in this window; true unless set. With it false the window
	 * does not list itself in the `windows` store and takes no request naming it.
	 */
	newChatsAllowed?: boolean
	/**
	 * A new chat a paired device asked for in this window, by the request's id and the device that wrote
	 * it. The request is already removed from the relay when this is called, so it is taken once.
	 */
	onNewChatRequest?: (requestId: string, from: string) => void
	/** How often the relay's `health` is read again while an update notice stands; five seconds unless set. */
	healthRereadMs?: number
	/** How often the relay's `check` is read while the link is up; sixty seconds unless set. */
	watchMs?: number
	/** The longest wait between tries while the relay keeps failing; thirty seconds unless set. */
	backoffCeilingMs?: number
	/**
	 * An event a paired device sent into one shared chat, and which of the chat's queues it came from:
	 * its own, or its second queue (`SECOND_QUEUE_SUFFIX`), which only a window on 4.1.38 or later reads.
	 */
	onChatEvent?: (chatId: string, event: RelayEvent, queue: "own" | "second") => void
	/** A gap: the relay dropped events for one chat before they were read. */
	onChatGap?: (chatId: string, dropped: number) => void
	onStatus?: (status: RelayLinkStatus) => void
}

/** One shared chat as the relay lists it: the chat's own session id, and its name. */
export type RelaySharedChat = { id: string; name: string }

/**
 * A paired device as the relay lists it. `lastSeenAt` is when it last made a request, kept to the minute; a
 * relay from before 4.1.32's device lights reports no such field, and the extension then uses `lastUsedAt`.
 */
export type RelayDevice = { id: string; name: string; createdAt: number; lastUsedAt: number; lastSeenAt?: number }

const DEFAULT_POLL_MS = 1500

/**
 * The ending of a chat's second queue: the queue a paired device sends into once it has a copy of the
 * chat from a window on 4.1.38 or later. Only the window that holds the chat reads it; older windows know
 * nothing of it, so nothing sent there can be taken by one of them.
 */
export const SECOND_QUEUE_SUFFIX = "-phone"

/** The chat a queue id belongs to, and whether it is the chat's own queue or its second. */
function queueOf(id: string): { chatId: string; queue: "own" | "second" } {
	return id.endsWith(SECOND_QUEUE_SUFFIX)
		? { chatId: id.slice(0, -SECOND_QUEUE_SUFFIX.length), queue: "second" }
		: { chatId: id, queue: "own" }
}
/** Reported while the relay is reached but could not save a chat's data. */
export const RELAY_CANNOT_SAVE = "relay_save_failed: the relay could not save its data"

/**
 * Past this many consecutive failures the link tries at the longest wait, and logs a failure only when its
 * text changes. It never stops trying: a relay down for half a minute would otherwise leave the link down
 * until Remote Control was turned off and on.
 */
const FAILURE_CEILING = 5
const BACKOFF_CEILING_MS = 30_000
/**
 * Cline Cubed: how long the link waits between polls while no chat is shared. The poll is then only a
 * health check, and nothing is waiting on it; the usual interval is back as soon as a chat is shared.
 */
const IDLE_POLL_MS = 30_000
/**
 * Cline Cubed: the wait between polls while no chat is shared but this window is listed in the `windows`
 * store, so a new chat asked for from the page is taken within seconds rather than half a minute.
 */
const LISTED_IDLE_POLL_MS = 5_000

/** How long the check of a saved Relay URL may take before the address is reported as not answering. */
const PROBE_TIMEOUT_MS = 5_000

const isLocalHost = (hostname: string) =>
	hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1"

/**
 * The relay is reached over the public internet, so a plain http relay would carry the key in the
 * clear. Loopback is allowed because that is where the relay is tested before anyone installs it.
 */
export function validateRelayUrl(rawUrl: string): { url: URL | null; error: string } {
	let parsed: URL
	try {
		parsed = new URL(rawUrl)
	} catch (_error) {
		return { url: null, error: "not_a_url" }
	}
	if (parsed.protocol === "https:") {
		return { url: parsed, error: "" }
	}
	if (parsed.protocol === "http:" && isLocalHost(parsed.hostname)) {
		return { url: parsed, error: "" }
	}
	return { url: null, error: parsed.protocol === "http:" ? "relay_requires_https" : "unsupported_protocol" }
}

/**
 * Every relay route goes through the file itself, as `<folder>/index.php?route=health`. A path such
 * as `<folder>/health` is not a file, and a web server sends it to `index.php` only when a rewrite
 * rule says so; some hosts read rewrite rules only from the document root, so no rule inside the
 * relay's folder could ever make that address work. The query string needs no rule on any host.
 */
function relayRouteUrl(url: URL, ...segments: string[]): string {
	const folder = url.pathname.replace(/\/+$/, "").replace(/\/index\.php$/i, "")
	const target = new URL(`${folder}/index.php`, url.origin)
	target.searchParams.set("route", segments.join("/"))
	return target.toString()
}

/**
 * The host of a relay already installed at this address, or "" when none answers as installed. Get
 * installer uses it to show the steps for updating that relay beside the steps for a new install.
 * `health` needs no credential.
 */
export async function installedRelayHost(rawUrl: string): Promise<string> {
	const { url } = validateRelayUrl(rawUrl)
	if (!url) {
		return ""
	}
	try {
		const response = await fetch(relayRouteUrl(url, "health"), { method: "GET", signal: AbortSignal.timeout(5000) })
		if (!response.ok || !(response.headers.get("content-type") ?? "").includes("application/json")) {
			return ""
		}
		const body = (await response.json()) as { installed?: boolean }
		return body.installed === true ? url.host : ""
	} catch (error) {
		Logger.warn(
			`Could not ask the relay at ${url.host} whether it is installed: ${error instanceof Error ? error.message : String(error)}`,
		)
		return ""
	}
}

/**
 * One plain sentence about what a saved Relay URL answers, for the popover to show right where the URL
 * was typed. The `health` route needs no credential, so this says nothing about the key; the link
 * reports a refused key a moment later. It never throws — an address that cannot be reached is one of
 * the answers it reports, not a failure of the save.
 */
export async function probeRelayAddress(rawUrl: string): Promise<string> {
	if (!rawUrl.trim()) {
		return ""
	}
	const { url, error } = validateRelayUrl(rawUrl)
	if (!url) {
		return `That is not a usable relay address (${error}).`
	}
	const health = relayRouteUrl(url, "health")
	let response: Response
	try {
		response = await fetch(health, { method: "GET", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
	} catch (failure) {
		const message = failure instanceof Error ? failure.message : String(failure)
		const code = (failure as { cause?: { code?: unknown } })?.cause?.code
		return `No answer from ${url.host}: ${message}${typeof code === "string" ? ` (${code})` : ""}.`
	}
	const type = response.headers.get("content-type") ?? ""
	if (!type.includes("application/json")) {
		return `${health} answered ${response.status} as ${type || "no content type"}; that is not the relay's JSON. Check the Relay URL — or the host may be showing a verification page.`
	}
	let body: { installed?: boolean; version?: string; protocol?: number }
	try {
		body = (await response.json()) as typeof body
	} catch {
		return `${health} answered as JSON that could not be read. Check the Relay URL.`
	}
	if (body.installed !== true) {
		return "That address answered, but no relay is installed there. Use Get installer to upload index.php to that folder."
	}
	const protocol = typeof body.protocol === "number" ? body.protocol : 1
	const version = body.version ? ` — index.php v${body.version}` : ""
	return `Relay reached${version}, protocol ${protocol}.`
}

export class RelayLink {
	private readonly url: URL
	private readonly key: string
	private readonly extensionVersion: string
	private readonly buildTime?: number
	/** This build's chat display label for this relay, once `keepDisplayCurrent` has worked it out. */
	private ownDisplayLabel?: string
	/** Cline Cubed: the label of the chat display code the relay is known to hold from this extension, if any. */
	private heldDisplayLabel?: string
	/** Whether the relay's chat display code is from a newer build than this one, as `keepDisplayCurrent` last found. */
	private relayDisplayNewer = false
	private readonly autoUpdate: boolean
	private readonly pushKeys?: () => VapidKeys | undefined
	private readonly pollIntervalMs: number
	private readonly healthRereadMs: number
	private readonly backoffCeilingMs: number
	private readonly watchMs: number
	/** When the link first failed in the run of failures now standing, and how many tries failed; 0 when it is up. */
	private downSince = 0
	private failedTries = 0
	/** The text of the last failure logged, so a relay that stays down is not logged on every try. */
	private lastFailureLogged = ""
	private readonly windowId: string
	private readonly computer?: ComputerIdentity
	private readonly windowFolder: string
	private readonly onNewChatRequest?: (requestId: string, from: string) => void
	/** New chats asked for from the page whose first message has not come yet; their records say so. */
	private readonly pendingChats = new Set<string>()
	/** When this window's record was last written to the `windows` store, and the requests last read. */
	private windowRecordAt = 0
	private newChatsAllowed: boolean
	private requestsReadAt = 0
	/** The chats this window has claimed and no other window has claimed since; their records name this window. */
	private readonly owned = new Set<string>()
	/** The chats whose records named another window when the records were last read; this window writes none of them. */
	private elsewhere = new Set<string>()
	private readonly onChatEvent?: (chatId: string, event: RelayEvent, queue: "own" | "second") => void
	private readonly onChatGap?: (chatId: string, dropped: number) => void
	private readonly onStatus?: (status: RelayLinkStatus) => void

	private timer: NodeJS.Timeout | null = null
	/** Shared chats by id, each with the inbound cursor the next poll continues from. */
	/**
	 * Shared chats by id: the inbound cursor the next poll continues from, the name it was registered
	 * under, whether it is working as last sent, the record last written for it to the chats store, and
	 * the cursor of its second queue and whether that queue is registered.
	 */
	private chats = new Map<
		string,
		{
			name: string
			cursor: number
			registeredName: string | null
			working: boolean
			recorded: string
			secondCursor: number
			secondRegistered: boolean
		}
	>()
	private status: RelayLinkStatus
	private serverDetails: RelayServerDetails | null = null
	/** What the relay said it can do when this link last connected; none from a relay before abilities. */
	private abilities: string[] = []
	/** The installed base's version when `health` was last read, and when that was. */
	private healthVersion = ""
	/** The chat display label `health` reported when last taken in by `applyHealth`. */
	private healthDisplayVersion = ""
	private healthReadAt = 0
	private stopped = false

	constructor(options: RelayLinkOptions) {
		const { url, error } = validateRelayUrl(options.url)
		if (!url) {
			throw new Error(`Relay URL rejected (${error}): ${options.url}`)
		}
		this.url = url
		this.key = options.key
		this.extensionVersion = options.extensionVersion
		this.buildTime = options.buildTime ?? buildTimeOfThisBuild()
		this.autoUpdate = options.autoUpdate !== false
		this.pushKeys = options.pushKeys
		this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_MS
		this.healthRereadMs = options.healthRereadMs ?? HEALTH_REREAD_MS
		this.backoffCeilingMs = options.backoffCeilingMs ?? BACKOFF_CEILING_MS
		this.watchMs = options.watchMs ?? RELAY_WATCH_MS
		this.windowId = options.windowId ?? ""
		this.computer = options.computer
		this.windowFolder = options.folder ?? ""
		this.newChatsAllowed = options.newChatsAllowed !== false
		this.onNewChatRequest = options.onNewChatRequest
		this.onChatEvent = options.onChatEvent
		this.onChatGap = options.onChatGap
		this.onStatus = options.onStatus
		this.status = {
			state: "idle",
			host: url.host,
			error: "",
			lastAttemptAt: 0,
			consecutiveFailures: 0,
			nextPollInMs: this.pollIntervalMs,
			notice: "",
			noticeKind: "",
			installedVersion: "",
			displayVersion: "",
			displaySource: "",
			checkFinding: "",
			notes: "",
		}
	}

	private report(patch: Partial<RelayLinkStatus>): void {
		this.status = { ...this.status, ...patch }
		this.onStatus?.(this.status)
	}

	currentStatus(): RelayLinkStatus {
		return { ...this.status }
	}

	private headers(): Record<string, string> {
		return { Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" }
	}

	/**
	 * One request to the relay, answered in JSON. An address that is not the relay answers with whatever
	 * is there — a 404 page, a login redirect, another site — and a host's bot protection can answer with
	 * a verification page of its own. The failure names the address, the status and the content type it
	 * saw, so a mistyped Relay URL shows itself in the popover instead of sending someone after a cause
	 * that nothing here checked.
	 */
	private async request<T>(failurePrefix: string, url: string, init: RequestInit): Promise<T> {
		let response: Response
		try {
			response = await fetch(url, init)
		} catch (error) {
			// No answer at all (refused, no route, name not found): named as its own failure, with the
			// system's own text and its code kept after the prefix for the relay details.
			const message = error instanceof Error ? error.message : String(error)
			const code = (error as { cause?: { code?: unknown } })?.cause?.code
			throw new Error(`${RELAY_UNREACHABLE_PREFIX}${message}${typeof code === "string" ? ` (${code})` : ""}`)
		}
		const type = response.headers.get("content-type") ?? ""
		if (!type.includes("application/json")) {
			throw new Error(
				`relay_not_json: ${url} answered ${response.status} as ${type || "no content type"}; that is not the relay's JSON (${failurePrefix}_${response.status}). Check the Relay URL — or the host may be showing a verification page.`,
			)
		}
		if (!response.ok) {
			throw new Error(`${failurePrefix}_${response.status}`)
		}
		return (await response.json()) as T
	}

	/** The folder the user named, without a trailing slash or a trailing `index.php`. */
	private folder(): string {
		return this.url.pathname.replace(/\/+$/, "").replace(/\/index\.php$/i, "")
	}

	/** A relay route, through the file itself (see `relayRouteUrl`). */
	private route(...segments: string[]): string {
		return relayRouteUrl(this.url, ...segments)
	}

	/** A file under the relay's folder, requested directly rather than through `index.php`. */
	private fileUrl(...segments: string[]): string {
		return new URL(`${this.folder()}/${segments.join("/")}`, this.url.origin).toString()
	}

	/**
	 * The label of older chat display code the relay holds in place of this build's, or undefined. Asked
	 * when a page reports the label of the code it runs: only a label older than this build's leads to one
	 * read of `health`, which confirms what the relay holds now.
	 */
	async olderDisplayOnRelay(pageLabel: string): Promise<string | undefined> {
		const own = this.ownDisplayLabel
		const pageOrder = own ? compareDisplayLabels(pageLabel, own) : null
		if (!own || pageOrder === null || pageOrder >= 0) {
			return undefined
		}
		const health = await this.checkHealth()
		const held = health.displayVersion ?? health.version ?? ""
		const order = compareDisplayLabels(held, own)
		return order !== null && order < 0 ? held : undefined
	}

	/** Sends this build's chat display code to a relay that holds older code, as connecting does. */
	async putDisplayBack(): Promise<void> {
		await this.keepDisplayCurrent(await this.checkHealth())
	}

	/**
	 * GET /health needs no credential. A relay is refused only when its protocol, its routes and what
	 * they answer, differs from this extension's; a different Cline Cubed version alone is no reason. A
	 * relay from before protocol numbers reports none and speaks protocol 1.
	 */
	private async checkHealth(): Promise<RelayHealth> {
		const body = await this.request<RelayHealth>("relay_health", this.route("health"), { method: "GET" })
		const protocol = typeof body.protocol === "number" ? body.protocol : 1
		if (protocol !== RELAY_PROTOCOL) {
			throw new Error(
				`relay_protocol_mismatch: this relay (index.php v${body.version ?? "unknown"}) speaks relay protocol ${protocol}, and this Cline Cubed speaks ${RELAY_PROTOCOL}. ${UPLOAD_ONCE}`,
			)
		}
		return body
	}

	/**
	 * Cline Cubed: the label of this version's chat display code once the relay holds it (seen in
	 * `health`, or sent and taken); undefined while it holds other code, so nothing is written for a page
	 * that the relay is not serving.
	 */
	get currentDisplayLabel(): string | undefined {
		return this.heldDisplayLabel
	}

	/**
	 * Keeps the relay's chat display code current. A relay from before protocol numbers cannot take it,
	 * so the person is told once how to bring it up to date; a current relay is sent this version's code
	 * when its copy is older, unless automatic updates are off, in which case it is said to be behind.
	 * A failed send leaves the relay working on the code it has.
	 */
	private async keepDisplayCurrent(health: RelayHealth): Promise<void> {
		// What the relay serves now, for the popover's relay details. A relay from before protocol numbers
		// serves the code built into its index.php.
		this.report({
			installedVersion: health.version ?? "",
			displayVersion: versionOf(health.displayVersion ?? health.version ?? ""),
			displaySource: health.displaySource ?? "built-in",
		})
		if (typeof health.protocol !== "number") {
			this.report({
				notice: `This relay's index.php (v${health.version ?? "unknown"}) predates automatic updates. ${UPLOAD_ONCE} After that, updates reach the relay on their own.`,
				noticeKind: "update-needed",
			})
			return
		}
		const current = health.displayVersion ?? health.version ?? ""
		this.relayDisplayNewer = false
		// A relay that serves what it is sent as the whole page gets the whole page; any other puts its
		// own shell around the code, so it gets the code alone.
		const whole = relayCan(health, "page")
		const html = whole ? chatDisplayDocumentFor(this.extensionVersion) : chatDisplayCodeFor(this.extensionVersion)
		const label = displayLabel(this.extensionVersion, html, this.buildTime)
		this.ownDisplayLabel = label
		// Cline Cubed: what the relay serves is not known to be this code until it is seen to hold it or
		// has taken it, so the label is given out only then.
		this.heldDisplayLabel = undefined
		if (current === label) {
			this.heldDisplayLabel = label
			this.report(noticeWhenCurrent(health))
			return
		}
		// Code from a newer build stays: replacing it would put this older code back on the page, and the
		// newer computer would replace it again when it next connected.
		const order = compareDisplayLabels(current, label)
		if (order !== null && order > 0) {
			this.relayDisplayNewer = true
			const theirs = versionOf(current)
			this.report({
				notice:
					theirs === this.extensionVersion
						? `The relay's chat display code is from a newer build of Cline Cubed v${theirs} than this one, so it is left in place. Install that build on this computer to match.`
						: `The relay's chat display code is from a newer Cline Cubed (v${theirs}) than this one (v${this.extensionVersion}), so it is left in place. Install v${theirs} on this computer to match.`,
				noticeKind: "newer-display",
			})
			return
		}
		if (!this.autoUpdate) {
			// With automatic updates off, only a different version number is worth a notice.
			if (versionOf(current) === this.extensionVersion) {
				this.report(noticeWhenCurrent(health))
				return
			}
			this.report({
				notice: `The relay's chat display code is v${versionOf(current) || "unknown"}, and this Cline Cubed is v${this.extensionVersion}. Automatic relay updates are off: turn on "Keep the relay up to date automatically", or ${UPLOAD_ONCE.charAt(0).toLowerCase()}${UPLOAD_ONCE.slice(1)}`,
				noticeKind: "behind",
			})
			return
		}
		try {
			// The send time and the label go in after the label is worked out, so they never make the code look new.
			const sent = withSendTime(withLabel(html, label), Date.now())
			// The page's policy allows scripts by hash, so the new code's scripts are allowed before the
			// relay starts serving them: no page is served under a policy that refuses its own script.
			await this.keepPagePolicy([
				sent
					.split(INSTALLED_BASE_TOKEN)
					.join(health.version ?? "")
					.split(DISPLAY_SOURCE_TOKEN)
					.join("sent"),
			])
			await this.request("relay_display", this.route("display"), {
				method: "POST",
				headers: this.headers(),
				body: JSON.stringify(whole ? { version: label, html: sent, whole: true } : { version: label, html: sent }),
			})
			this.heldDisplayLabel = label
			Logger.record(`Relay ${this.status.host}: chat display code updated from ${current || "none"} to ${label}`)
			this.report({ ...noticeWhenCurrent(health), displayVersion: this.extensionVersion, displaySource: "sent" })
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error)
			Logger.error(`Relay ${this.status.host}: could not update its chat display code: ${message}`)
			this.report({
				notice: `Could not update the relay's chat display code (${message}); it keeps working on v${versionOf(current) || "unknown"}.`,
				noticeKind: "update-failed",
			})
			void this.askSelfCheck()
		}
	}

	/** Whether the relay has a problem standing that its self-check was, or would be, asked about. */
	private problemStanding(cannotSave = false): boolean {
		return cannotSave || this.status.noticeKind === "update-failed"
	}

	/** What the relay's server reported when this link last connected; null from a relay that cannot say. */
	server(): RelayServerDetails | null {
		return this.serverDetails
	}

	/**
	 * Reads the server's details from a relay that can report them. A relay without the ability is
	 * not asked, and a failed read leaves the link working without them.
	 */
	private async readServerDetails(health: RelayHealth): Promise<void> {
		this.serverDetails = null
		if (!relayCan(health, "server")) {
			return
		}
		try {
			const details = await this.request<RelayServerDetails>("relay_server", this.route("server"), {
				method: "GET",
				headers: this.headers(),
			})
			this.serverDetails = details
			Logger.record(
				`Relay ${this.status.host}: PHP ${details.phpVersion} (${details.phpInterface}) on ${details.webServer || "an unnamed web server"}`,
			)
		} catch (error) {
			Logger.error(
				`Relay ${this.status.host}: could not read its server's details: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}

	/** Registers a shared chat under its own id, so its address on the relay never changes. */
	private async registerChat(chatId: string, name: string): Promise<void> {
		await this.request("relay_session_registration", this.route("session"), {
			method: "POST",
			headers: this.headers(),
			body: JSON.stringify({ id: chatId, name }),
		})
	}

	/**
	 * Brings the relay's list of shared chats in line with this machine's. A chat this window holds also
	 * gets its second queue, for what the phone sends: registering it again keeps its queue, so a window
	 * that takes a chat from another uses the same one.
	 */
	private async syncChats(): Promise<void> {
		for (const [chatId, chat] of this.chats) {
			if (chat.registeredName !== chat.name) {
				await this.registerChat(chatId, chat.name)
				chat.registeredName = chat.name
			}
			if (!chat.secondRegistered && this.holds(chatId)) {
				await this.registerChat(`${chatId}${SECOND_QUEUE_SUFFIX}`, "")
				chat.secondRegistered = true
				chat.secondCursor = 0
			}
			await this.recordChat(chatId)
		}
	}

	/**
	 * Writes a chat's name and whether it is working to the relay's chats store, when they differ from
	 * what was last written. Only on a relay with a table; a failure is logged and tried again later.
	 */
	private async recordChat(chatId: string): Promise<void> {
		const chat = this.chats.get(chatId)
		if (!chat || !this.can("table") || this.elsewhere.has(chatId)) {
			return
		}
		// Only the window that holds a chat writes its record. A window that does not hold it writing a
		// record with no window named would invite any window to claim the chat before its own window had
		// recorded it.
		if (this.windowId && !this.owned.has(chatId)) {
			return
		}
		const value: { name: string; working: boolean; window?: string; computer?: ComputerIdentity; pending?: true } = {
			name: chat.name,
			working: chat.working,
		}
		// A new chat still waiting for its first message: the page opens it, and leaves it out of the list.
		if (this.pendingChats.has(chatId)) {
			value.pending = true
		}
		if (this.windowId && this.owned.has(chatId)) {
			value.window = this.windowId
		}
		if (this.computer) {
			value.computer = { name: this.computer.name, kind: this.computer.kind }
		}
		const key = JSON.stringify(value)
		if (key === chat.recorded) {
			return
		}
		try {
			await this.request("relay_store_write", this.route("store", "chats", chatId), {
				method: "POST",
				headers: this.headers(),
				body: JSON.stringify({ value }),
			})
			chat.recorded = key
		} catch (error) {
			Logger.warn(`Relay could not record chat ${chatId}: ${error instanceof Error ? error.message : String(error)}`)
		}
	}

	/**
	 * This window takes the chat: its record names this window from now on, and the other windows' links
	 * leave it out of their polls. A chat already held is left as it is. Only with a window id. A relay with
	 * a table keeps the record; on one without, the chat is held by this window's own memory alone, and a
	 * window polls only what it holds. A chat not yet shared here, or a link not yet connected, writes the
	 * record when the chat is registered.
	 */
	async claimChat(chatId: string): Promise<void> {
		if (!this.windowId || this.owned.has(chatId)) {
			return
		}
		this.owned.add(chatId)
		this.elsewhere.delete(chatId)
		const chat = this.chats.get(chatId)
		if (chat && this.can("table")) {
			chat.recorded = ""
			await this.recordChat(chatId)
		}
	}

	/**
	 * Reads which window each shared chat's record names, and brings what this window holds in line with it:
	 * a chat naming this window is held (also after a reload, when nothing is remembered); a chat naming
	 * another window is that window's and is let go; a chat whose record names no window is claimed, so no
	 * chat is left with no window to answer it. Two windows that claim the same chat both write; each reads
	 * the records again before its next poll, and the one not named lets go. A failed read is logged and
	 * changes nothing, so the window goes on polling only what it already holds. On a relay without a table
	 * there are no records: a window holds only the chats shared from it or opened in it.
	 */
	private async readOwnership(): Promise<void> {
		if (!this.windowId || !this.can("table")) {
			return
		}
		let records: Record<string, { value?: { window?: unknown } }>
		try {
			const body = await this.request<{ records?: Record<string, { value?: { window?: unknown } }> }>(
				"relay_store_read",
				this.route("store", "chats"),
				{ method: "GET", headers: this.headers() },
			)
			records = body.records ?? {}
		} catch (error) {
			Logger.warn(
				`Relay could not read which window each chat belongs to, so only the chats this window already holds are polled: ${error instanceof Error ? error.message : String(error)}`,
			)
			return
		}
		const elsewhere = new Set<string>()
		for (const [chatId, record] of Object.entries(records)) {
			const window = record?.value?.window
			if (typeof window === "string" && window !== "" && window !== this.windowId) {
				elsewhere.add(chatId)
				// Another window took it after this one did: it is no longer this window's.
				this.owned.delete(chatId)
			} else if (window === this.windowId) {
				this.owned.add(chatId)
			} else if (this.chats.has(chatId) && !this.owned.has(chatId)) {
				// A record naming no window: this window takes the chat, and writes its name on the record.
				this.owned.add(chatId)
				const chat = this.chats.get(chatId)
				if (chat) {
					chat.recorded = ""
				}
			}
		}
		this.elsewhere = elsewhere
	}

	/**
	 * Writes the chat's record again naming this window, even when this window already holds it, so a
	 * record that drifted is put right at once. Called when a paired device asks for the chat whole: the
	 * request reached this window, so this window answers the chat. Only with a window id and a table.
	 */
	async renewClaim(chatId: string): Promise<void> {
		const chat = this.chats.get(chatId)
		if (!this.windowId || !chat) {
			return
		}
		this.owned.add(chatId)
		this.elsewhere.delete(chatId)
		if (this.can("table")) {
			chat.recorded = ""
			await this.recordChat(chatId)
			Logger.debug(`Relay ${this.status.host}: renewed this window's claim on chat ${chatId}`)
		}
	}

	/** Whether this window answers for the chat: every shared chat without a window id, else only one it holds. */
	holds(chatId: string): boolean {
		return this.chats.has(chatId) && (this.windowId === "" || this.owned.has(chatId))
	}

	/**
	 * Marks a new chat as waiting for its first message, or no longer waiting, and writes its record again
	 * when it is shared, so the page knows to leave it out of the list.
	 */
	async setChatPending(chatId: string, pending: boolean): Promise<void> {
		if (pending === this.pendingChats.has(chatId)) {
			return
		}
		if (pending) {
			this.pendingChats.add(chatId)
		} else {
			this.pendingChats.delete(chatId)
		}
		const chat = this.chats.get(chatId)
		if (chat && this.status.state === "connected") {
			chat.recorded = ""
			await this.recordChat(chatId)
		}
	}

	/**
	 * Whether this window lists itself in the `windows` store: only with a window id, on a relay with a table,
	 * while new chats are allowed here.
	 */
	private listsWindow(): boolean {
		return this.windowId !== "" && this.newChatsAllowed && this.can("table")
	}

	/**
	 * Lets a paired device start new chats in this window, or stops it. Stopping removes the window's record
	 * from the `windows` store; allowing them again lists it on the next poll.
	 */
	setNewChatsAllowed(allowed: boolean): void {
		if (allowed === this.newChatsAllowed) {
			return
		}
		if (!allowed) {
			// Removed while still listed, so the removal is sent.
			this.removeWindowRecord()
		}
		this.newChatsAllowed = allowed
		this.windowRecordAt = 0
		// A poll waiting out the idle interval would leave the window unlisted for up to 30 s.
		if (allowed && this.timer) {
			this.scheduleNextPoll(this.pollIntervalMs)
		}
	}

	/**
	 * Writes this window's record in the `windows` store (its computer and folder) once a minute, so a page
	 * can offer a new chat in it. A failure is logged and tried again on a later poll.
	 */
	private async keepWindowRecord(): Promise<void> {
		if (!this.listsWindow() || Date.now() - this.windowRecordAt < WINDOW_RECORD_MS) {
			return
		}
		const value: { folder: string; computer?: ComputerIdentity } = { folder: this.windowFolder }
		if (this.computer) {
			value.computer = { name: this.computer.name, kind: this.computer.kind }
		}
		try {
			await this.request("relay_store_write", this.route("store", "windows", this.windowId), {
				method: "POST",
				headers: this.headers(),
				body: JSON.stringify({ value }),
			})
			this.windowRecordAt = Date.now()
		} catch (error) {
			Logger.warn(`Relay could not list this window: ${error instanceof Error ? error.message : String(error)}`)
		}
	}

	/**
	 * Takes the new chats asked for in this window: each request naming this window is removed from the
	 * relay first, so it is never taken twice, then handed on. Requests naming another window are left
	 * for it. A failed read is logged and tried again later.
	 */
	private async takeRequests(): Promise<void> {
		if (!this.listsWindow() || !this.onNewChatRequest || Date.now() - this.requestsReadAt < REQUESTS_EVERY_MS) {
			return
		}
		this.requestsReadAt = Date.now()
		let records: Record<string, { value?: { window?: unknown }; by?: unknown }>
		try {
			const body = await this.request<{ records?: Record<string, { value?: { window?: unknown }; by?: unknown }> }>(
				"relay_store_read",
				this.route("store", "requests"),
				{ method: "GET", headers: this.headers() },
			)
			records = body.records ?? {}
		} catch (error) {
			Logger.warn(`Relay could not read the new chats asked for: ${error instanceof Error ? error.message : String(error)}`)
			return
		}
		for (const [requestId, record] of Object.entries(records)) {
			if (record?.value?.window !== this.windowId) {
				continue
			}
			try {
				await this.request("relay_store_remove", `${this.route("store", "requests", requestId)}&remove=1`, {
					method: "POST",
					headers: this.headers(),
				})
			} catch (error) {
				Logger.warn(
					`Relay could not take new chat request ${requestId}: ${error instanceof Error ? error.message : String(error)}`,
				)
				continue
			}
			if (!NEW_CHAT_ID.test(requestId)) {
				Logger.warn(`Relay dropped a new chat request with an id of the wrong form: ${requestId}`)
				continue
			}
			this.onNewChatRequest(requestId, typeof record.by === "string" ? record.by : "")
		}
	}

	/** Removes this window's record from the `windows` store as Remote Control stops; a failure is left to lapse. */
	private removeWindowRecord(): void {
		if (!this.listsWindow() || this.windowRecordAt === 0) {
			return
		}
		this.windowRecordAt = 0
		void this.request("relay_store_remove", `${this.route("store", "windows", this.windowId)}&remove=1`, {
			method: "POST",
			headers: this.headers(),
		}).catch((error) =>
			Logger.warn(`Relay could not remove this window's record: ${error instanceof Error ? error.message : String(error)}`),
		)
	}

	/**
	 * The chats paired devices may see. A chat dropped from the list is removed from the relay; a new
	 * one, or a renamed one, is registered on the next poll.
	 */
	async setSharedChats(chats: RelaySharedChat[]): Promise<void> {
		const wanted = new Map(chats.map((chat) => [chat.id, chat.name]))
		for (const chatId of [...this.chats.keys()]) {
			if (!wanted.has(chatId)) {
				this.chats.delete(chatId)
				this.pendingChats.delete(chatId)
				if (this.status.state === "connected") {
					await this.request("relay_session_remove", this.route("session", chatId, "remove"), {
						method: "POST",
						headers: this.headers(),
					}).catch((error) => Logger.warn(`Relay could not remove chat ${chatId}: ${String(error)}`))
					// Its second queue goes with it; a chat never given one answers that nothing was there.
					await this.request(
						"relay_session_remove",
						this.route("session", `${chatId}${SECOND_QUEUE_SUFFIX}`, "remove"),
						{
							method: "POST",
							headers: this.headers(),
						},
					).catch((error) => Logger.warn(`Relay could not remove chat ${chatId}'s second queue: ${String(error)}`))
					if (this.can("table")) {
						await this.request("relay_store_remove", `${this.route("store", "chats", chatId)}&remove=1`, {
							method: "POST",
							headers: this.headers(),
						}).catch((error) => Logger.warn(`Relay could not remove chat ${chatId}'s record: ${String(error)}`))
					}
				}
			}
		}
		const added: string[] = []
		for (const [chatId, name] of wanted) {
			const existing = this.chats.get(chatId)
			if (existing) {
				existing.name = name
			} else {
				this.chats.set(chatId, {
					name,
					cursor: 0,
					registeredName: null,
					working: false,
					recorded: "",
					secondCursor: 0,
					secondRegistered: false,
				})
				added.push(chatId)
			}
		}
		if (added.length === 0 || this.stopped || this.status.state !== "connected") {
			return
		}
		// Cline Cubed: a newly shared chat is registered with the relay, and its entry written, before this
		// returns. The caller says the chat is shared as soon as it does, and a page that opened the chat
		// before the next poll registered it found no chat there. A registration that fails is left for the
		// next poll, as before.
		for (const chatId of added) {
			const chat = this.chats.get(chatId)
			if (!chat) {
				continue
			}
			try {
				await this.registerChat(chatId, chat.name)
				chat.registeredName = chat.name
				// Its second queue too, so a page that opens the chat at once can send into it.
				if (this.holds(chatId)) {
					await this.registerChat(`${chatId}${SECOND_QUEUE_SUFFIX}`, "")
					chat.secondRegistered = true
				}
				await this.recordChat(chatId)
			} catch (error) {
				Logger.warn(
					`Relay could not register chat ${chatId} yet: ${error instanceof Error ? error.message : String(error)}`,
				)
			}
		}
		// A poll waiting out the idle interval would leave a newly shared chat unpolled for up to 30 s.
		if (this.timer) {
			this.scheduleNextPoll(this.pollIntervalMs)
		}
	}

	/** A single-use code a device types, or reads from a QR code, to pair with this relay. */
	async createPairingCode(): Promise<{ code: string; expiresInSeconds: number }> {
		const made = await this.request<{ code: string; expiresInSeconds: number }>("relay_pair_code", this.route("pair-code"), {
			method: "POST",
			headers: this.headers(),
		})
		Logger.record(`Relay ${this.status.host}: a pair code was made, good for ${made.expiresInSeconds} seconds`)
		if (this.deviceKeysUsable()) {
			// Every window learns a device may now be typed in by hand, so none removes it as unknown.
			try {
				await this.deviceKeys.notePairingOpen(made.expiresInSeconds)
			} catch (error) {
				Logger.warn(
					`Relay ${this.status.host}: could not record that a pair code is out: ${error instanceof Error ? error.message : String(error)}`,
				)
			}
		}
		return made
	}

	async listDevices(): Promise<RelayDevice[]> {
		const body = await this.request<{ devices?: RelayDevice[] }>("relay_devices", this.route("devices"), {
			method: "GET",
			headers: this.headers(),
		})
		const heard = await this.presence()
		return (body.devices ?? []).map((device) => ({
			...device,
			lastSeenAt: heard.get(device.id) ?? device.lastSeenAt ?? device.lastUsedAt,
		}))
	}

	/**
	 * When each device last wrote its presence record, by device id; none on a relay without a table. With
	 * debug logging on, every read leaves one line in the log, whatever it finds: each device's time with the
	 * record's writer (`by`), which under the store's `owner` rule is the device itself; or that there are no
	 * records; or that the relay has no table. A failed read is logged as a warning.
	 */
	private async presence(): Promise<Map<string, number>> {
		const heard = new Map<string, number>()
		if (!this.can("table")) {
			Logger.debug(`Relay ${this.status.host}: presence not read, this relay has no table`)
			return heard
		}
		try {
			const body = await this.request<{ records?: Record<string, { at?: number; by?: string }> }>(
				"relay_store_read",
				this.route("store", "presence"),
				{ method: "GET", headers: this.headers() },
			)
			const found: string[] = []
			for (const [id, record] of Object.entries(body.records ?? {})) {
				if (typeof record?.at === "number") {
					heard.set(id, record.at)
					found.push(
						`device ${id} at ${new Date(record.at * 1000).toISOString()}, by ${typeof record.by === "string" && record.by ? record.by : "no writer named"}`,
					)
				}
			}
			Logger.debug(
				`Relay ${this.status.host}: presence read, ${found.length > 0 ? found.join("; ") : "no presence records"}`,
			)
		} catch (error) {
			Logger.warn(`Relay could not read which devices are there: ${error instanceof Error ? error.message : String(error)}`)
		}
		return heard
	}

	async removeDevice(deviceId: string): Promise<void> {
		await this.request("relay_device_remove", this.route("devices", deviceId, "remove"), {
			method: "POST",
			headers: this.headers(),
		})
		Logger.record(`Relay ${this.status.host}: device ${deviceId} was removed`)
		await this.forgetDeviceKeys(deviceId)
		await this.watchRelay(true)
	}

	/** Whether the relay said it can do this when the link last connected. */
	can(ability: string): boolean {
		return this.abilities.includes(ability)
	}

	/** Unpairs every device at once, and answers how many there were. */
	async removeAllDevices(): Promise<number> {
		const body = await this.request<{ removed?: number }>("relay_devices_remove_all", this.route("devices", "remove-all"), {
			method: "POST",
			headers: this.headers(),
		})
		Logger.record(`Relay ${this.status.host}: all devices were removed (${body.removed ?? 0})`)
		await this.forgetDeviceKeys("")
		await this.watchRelay(true)
		return body.removed ?? 0
	}

	/** The first step of replacing the key: the relay makes a new one, and the current one stays in force. */
	async beginKeyReplacement(): Promise<string> {
		const body = await this.request<{ key?: string }>("relay_key_replace", this.route("key", "replace"), {
			method: "POST",
			headers: this.headers(),
		})
		if (typeof body.key !== "string" || !/^[a-f0-9]{64}$/.test(body.key)) {
			throw new Error("relay_key_replace: the relay answered with no new key")
		}
		return body.key
	}

	/** The second step: a request made with the new key, which puts it in force on the relay. */
	async confirmKey(next: string): Promise<void> {
		await this.request("relay_key_confirm", this.route("key", "confirm"), {
			method: "POST",
			headers: { ...this.headers(), Authorization: `Bearer ${next}` },
		})
	}

	/**
	 * Replaces the relay's key in its two steps. The new key is handed to `store` before it is put in
	 * force, so it cannot be lost on the way. If the confirming request fails, the relay is asked which
	 * key it now accepts: the new one stays stored if it works, and otherwise the current one is
	 * stored back, and the failure is reported.
	 */
	async replaceKey(store: (key: string) => void): Promise<void> {
		const next = await this.beginKeyReplacement()
		store(next)
		try {
			await this.confirmKey(next)
		} catch (error) {
			if (await this.keyWorks(next)) {
				return
			}
			if (await this.keyWorks(this.key)) {
				store(this.key)
			}
			throw error
		}
	}

	/** Whether the relay accepts this key now, asked of its key-only status route. */
	async keyWorks(key: string): Promise<boolean> {
		try {
			await this.request("relay_status", this.route("status"), {
				method: "GET",
				headers: { ...this.headers(), Authorization: `Bearer ${key}` },
			})
			return true
		} catch {
			return false
		}
	}

	/** Where the relay keeps its data on the server, from its key-only status route. */
	async dataLocation(): Promise<string> {
		const body = await this.request<{ dataDir?: string }>("relay_status", this.route("status"), {
			method: "GET",
			headers: this.headers(),
		})
		return body.dataDir ?? ""
	}

	/** The relay's own address, where a person opens the chat page. */
	pageUrl(): string {
		return new URL(`${this.folder()}/`, this.url.origin).toString()
	}

	/**
	 * Ask the relay for its own data file from outside. The relay cannot do this check itself — a file
	 * requesting its own server deadlocks on a single-worker PHP server, which is the shape shared
	 * hosting has — but the machine dialing out can, and it is the machine whose credential and session
	 * records would be exposed.
	 *
	 * Only a 200 disqualifies the relay. 403 and 404 are both proof the data is not reachable, and any
	 * other answer says something about the server rather than about the placement.
	 */
	private async checkDataNotExposed(): Promise<void> {
		const response = await fetch(this.fileUrl("data", "config.json"), { method: "GET" })
		if (response.status === 200) {
			throw new Error("relay_exposed: the relay's data directory is readable over the web")
		}
	}

	/**
	 * Health check, version handshake, exposure check, session registration, then the poll loop.
	 * A failure at any step is reported as a named state rather than left as a spinner.
	 */
	async start(): Promise<RelayLinkStatus> {
		this.stopped = false
		this.watched = null
		this.watchedAt = 0
		this.report({ state: "connecting", error: "", lastAttemptAt: Date.now(), consecutiveFailures: 0 })
		try {
			const health = await this.checkHealth()
			await this.checkDataNotExposed()
			await this.applyHealth(health)
			for (const chat of this.chats.values()) {
				chat.registeredName = null
			}
			await this.syncChats()
			await this.keepWindowRecord()
			// Stopped while it waited: it reports nothing more. Its owner has already moved on, and a
			// late "connected" would be taken for the state of whatever link replaced it.
			if (this.stopped) {
				return this.currentStatus()
			}
			const standing = this.problemStanding()
			if (!standing) {
				this.selfCheckAsked = false
			}
			this.noteAnswering()
			this.report({
				state: "connected",
				error: "",
				consecutiveFailures: 0,
				lastAttemptAt: Date.now(),
				...(standing ? {} : this.clearedFinding()),
			})
			this.scheduleNextPoll(this.pollIntervalMs)
			return this.currentStatus()
		} catch (error) {
			if (this.stopped) {
				return this.currentStatus()
			}
			return this.handleFailure(error)
		}
	}

	/** Logs that the relay answered again, when it was down, with how long. Called as the link reports itself connected. */
	private noteAnswering(): void {
		if (this.downSince === 0) {
			return
		}
		const seconds = Math.round((Date.now() - this.downSince) / 1000)
		Logger.record(
			`Relay ${this.status.host}: answering again after ${this.failedTries} failed ${this.failedTries === 1 ? "try" : "tries"}, down for ${seconds} seconds`,
		)
		this.downSince = 0
		this.failedTries = 0
	}

	/** Whether the relay's own check was already asked for the failure or problem now standing. */
	private selfCheckAsked = false
	/** What the relay's self-check found for a standing problem; it goes when the problem clears. */
	private selfFinding = ""
	/** The note of a wrong pair code; it stays until the person clears it. */
	private pairNote = ""
	/** The note of a device removed because nobody paired it by hand; it stays until the person clears it. */
	private deviceNote = ""
	/** The notes line the popover shows: the pair-code note, then the removed-device note. */
	private shownNotes(): string {
		return [this.pairNote, this.deviceNote].filter(Boolean).join(" ")
	}
	/** Forgets the self-check's finding, as a cleared problem does, and answers the line the popover then shows. */
	private clearedFinding(): { checkFinding: string } {
		this.selfFinding = ""
		return { checkFinding: "" }
	}

	/** The person cleared the popover's notes: the wrong-code and removed-device notes go until something new happens. */
	clearNotes(): void {
		if (!this.pairNote && !this.deviceNote) {
			return
		}
		this.pairNote = ""
		this.deviceNote = ""
		Logger.record(`Relay ${this.status.host}: the popover's notes were cleared`)
		if (!this.stopped) {
			this.report({ notes: "" })
		}
	}

	/** What the relay's `check` showed last: each file's change time, the failures seen, the devices known. null before the first reading. */
	private watched: {
		changedAt: Map<string, number>
		failures: Set<string>
		devices: Map<string, string>
	} | null = null
	private watchedAt = 0

	/**
	 * Asks the relay to check itself, once for the failure or problem now standing, on a relay that
	 * lists the ability; logs what it found and puts it in one plain line for the popover. A check
	 * that cannot be reached adds nothing to the popover and is logged.
	 */
	private async askSelfCheck(): Promise<void> {
		if (this.selfCheckAsked || this.stopped || !this.can("check")) {
			return
		}
		this.selfCheckAsked = true
		try {
			const check = await this.request<RelaySelfCheck>("relay_check", this.route("check"), {
				method: "GET",
				headers: this.headers(),
			})
			const finding = selfCheckFinding(check)
			Logger.warn(
				`Relay ${this.status.host} self-check: writes ${check.writes}, locks ${check.locks}, ${
					(check.failures ?? []).length
				} recorded failure(s)${(check.failures ?? []).length ? `: ${JSON.stringify((check.failures ?? []).slice(-5))}` : ""}`,
			)
			if (!this.stopped) {
				this.selfFinding = finding
				this.report({ checkFinding: finding })
			}
		} catch (error) {
			Logger.warn(
				`Relay ${this.status.host}: its self-check could not be reached: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}

	/**
	 * Reads the relay's `check` once a minute while the link is up (`own`: at once, after this extension
	 * changed the devices itself, so that change is not reported as someone else's). The first reading is
	 * the baseline and logs nothing. After it: a moved `pair-attempts.json` is a wrong pair code, logged
	 * and put in the popover's line; each failure not seen before is logged; a moved `devices.json` not
	 * caused by this extension is read, and each device that appeared or went is logged by name.
	 */
	private async watchRelay(own = false): Promise<void> {
		if (this.stopped || !this.can("check")) {
			return
		}
		const now = Date.now()
		if (!own && this.watchedAt !== 0 && now - this.watchedAt < this.watchMs) {
			return
		}
		this.watchedAt = now
		const host = this.status.host
		try {
			const check = await this.request<RelaySelfCheck>("relay_check", this.route("check"), {
				method: "GET",
				headers: this.headers(),
			})
			const changedAt = new Map<string, number>()
			for (const file of Array.isArray(check.files) ? check.files : []) {
				if (file && typeof file.name === "string") {
					changedAt.set(file.name, Number(file.changedAt))
				}
			}
			const failures = Array.isArray(check.failures) ? check.failures : []
			const failureKey = (failure: { at: number; route: string; error: string }) =>
				`${failure.at}|${failure.route}|${failure.error}`
			const before = this.watched
			if (!before) {
				this.watched = {
					changedAt,
					failures: new Set(failures.map(failureKey)),
					devices: changedAt.has(DEVICES_FILE) ? await this.deviceNamesById() : new Map(),
				}
				return
			}
			const moved = (name: string) => changedAt.has(name) && changedAt.get(name) !== before.changedAt.get(name)
			if (moved(PAIR_ATTEMPTS_FILE)) {
				const when = seconds12Hour(changedAt.get(PAIR_ATTEMPTS_FILE) as number)
				Logger.warn(`Relay ${host}: a wrong pair code was sent at ${when}`)
				this.pairNote = `A wrong pair code was sent to the relay at ${when}.`
				if (!this.stopped) {
					this.report({ notes: this.shownNotes() })
				}
			}
			for (const failure of failures) {
				const key = failureKey(failure)
				if (!before.failures.has(key)) {
					before.failures.add(key)
					Logger.warn(
						`Relay ${host}: it recorded a failure at ${seconds12Hour(failure.at)}: ${failure.error}${failure.route ? ` (${failure.route})` : ""}`,
					)
				}
			}
			if (moved(DEVICES_FILE)) {
				const listed = await this.deviceNamesById()
				if (!own) {
					for (const [id, name] of listed) {
						if (!before.devices.has(id)) {
							Logger.record(`Relay ${host}: the device "${name}" appeared`)
						}
					}
					for (const [id, name] of before.devices) {
						if (!listed.has(id)) {
							Logger.record(`Relay ${host}: the device "${name}" went`)
						}
					}
				}
				before.devices = listed
			}
			before.changedAt = changedAt
		} catch (error) {
			Logger.warn(`Relay ${host}: its check could not be read: ${error instanceof Error ? error.message : String(error)}`)
		}
	}

	/** The paired devices' names by id, as the relay lists them now; the last known list when it cannot be read. */
	private async deviceNamesById(): Promise<Map<string, string>> {
		try {
			const body = await this.request<{ devices?: RelayDevice[] }>("relay_devices", this.route("devices"), {
				method: "GET",
				headers: this.headers(),
			})
			return new Map((body.devices ?? []).map((device) => [device.id, device.name]))
		} catch (error) {
			Logger.warn(
				`Relay ${this.status.host}: could not read the devices: ${error instanceof Error ? error.message : String(error)}`,
			)
			return this.watched?.devices ?? new Map()
		}
	}

	/**
	 * Keeps the chat page's Content-Security-Policy allowing exactly the scripts of the page the relay
	 * serves, read back from the relay, with those of `coming` documents too. Sent only when the policy
	 * held lacks one of them. Nothing is sent when what the relay's address answers is not the chat
	 * page, as when the host shows a verification page. Throws when the policy could not be read or set.
	 */
	private async keepPagePolicy(coming: string[] = []): Promise<void> {
		if (!this.autoUpdate || !this.can("headers")) {
			return
		}
		// The page is a newer build's, and so is the policy that matches it: an older build's policy could
		// leave out one of that page's scripts, or a source it needs.
		if (this.relayDisplayNewer) {
			return
		}
		const folder = this.url.pathname.replace(/\/+$/, "").replace(/\/index\.php$/i, "")
		const response = await fetch(new URL(`${folder}/`, this.url.origin).toString())
		const served = await response.text()
		if (!response.ok || !served.includes(CHAT_PAGE_MARK)) {
			return
		}
		const icon = /<img src="(https:\/\/[^"]+)"/.exec(served)?.[1] ?? ""
		const wanted = pagePolicy([served, ...coming], icon)
		const stored = await this.request<{ headers?: Record<string, string> }>("relay_headers", this.route("headers"), {
			method: "GET",
			headers: this.headers(),
		})
		const headers = stored.headers ?? {}
		const held = headers[PAGE_POLICY_HEADER] ?? ""
		const scripts = (policy: string) => policy.match(/'sha256-[^']+'/g) ?? []
		const rest = (policy: string) => policy.replace(/script-src [^;]*/, "")
		if (rest(held) === rest(wanted) && scripts(wanted).every((hash) => held.includes(hash))) {
			return
		}
		await this.request("relay_headers", this.route("headers"), {
			method: "POST",
			headers: this.headers(),
			body: JSON.stringify({
				headers: { ...headers, [PAGE_POLICY_HEADER]: wanted },
				...this.headersLabel(this.can("labelled-headers")),
			}),
		})
		Logger.record(`Relay ${this.status.host}: the chat page's policy now allows ${scripts(wanted).length} script(s) by hash`)
	}

	/** Whether the relay can hold what a device's own key needs: stores, assets and the device list. */
	private deviceKeysUsable(): boolean {
		return this.can("stores") && this.can("assets") && this.can("devices")
	}

	private readonly deviceKeys = new DeviceKeyKeeper(this.deviceKeyRelay())
	private deviceKeysAt = { watch: 0, codes: 0, logs: 0 }

	/** Whether what this device sends is left unapplied: it is new and has not yet shown its key. */
	deviceHeld(deviceId: string): boolean {
		return this.deviceKeys.isHeld(deviceId)
	}

	/** Runs each of the keeper's passes when its time has come. Called from the poll, so only while the link is up. */
	private async keepDeviceKeys(): Promise<void> {
		if (this.stopped || this.deviceKeysBusy || !this.deviceKeysUsable()) {
			return
		}
		this.deviceKeysBusy = true
		try {
			await this.runDeviceKeyPasses()
		} finally {
			this.deviceKeysBusy = false
		}
	}

	private deviceKeysBusy = false

	private async runDeviceKeyPasses(): Promise<void> {
		const now = Date.now()
		if (now - this.deviceKeysAt.watch >= DEVICE_WATCH_MS) {
			this.deviceKeysAt.watch = now
			await this.deviceKeys.pass("watchDevices")
		}
		if (now - this.deviceKeysAt.codes >= DEVICE_CODES_MS) {
			this.deviceKeysAt.codes = now
			await this.deviceKeys.pass("keepCodes")
		}
		if (now - this.deviceKeysAt.logs >= PAGE_LOGS_MS) {
			this.deviceKeysAt.logs = now
			await this.deviceKeys.pass("readPageLogs")
			await this.rereadHealth().catch((error) =>
				Logger.warn(
					`Relay ${this.status.host}: could not read its health: ${error instanceof Error ? error.message : String(error)}`,
				),
			)
			await this.keepPagePolicy().catch((error) =>
				Logger.warn(
					`Relay ${this.status.host}: could not check the chat page's policy: ${error instanceof Error ? error.message : String(error)}`,
				),
			)
		}
	}

	/** A removed device's key and pairing file go with it; "" for every device. */
	private async forgetDeviceKeys(deviceId: string): Promise<void> {
		await this.forgetPushSubscriptions(deviceId)
		if (!this.deviceKeysUsable()) {
			return
		}
		try {
			await (deviceId ? this.deviceKeys.forget(deviceId) : this.deviceKeys.forgetAll())
		} catch (error) {
			Logger.error(
				`Relay ${this.status.host}: could not remove the key and pairing file of a removed device: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}

	/** A removed device's push subscription goes with it; "" for every device. A failure is logged. */
	private async forgetPushSubscriptions(deviceId: string): Promise<void> {
		if (!this.can("stores")) {
			return
		}
		try {
			const ids = deviceId
				? [deviceId]
				: Object.keys(
						(
							await this.request<{ records?: Record<string, unknown> }>(
								"relay_store_read",
								this.route("store", "push"),
								{
									method: "GET",
									headers: this.headers(),
								},
							)
						).records ?? {},
					)
			for (const id of ids) {
				await this.request("relay_store_remove", `${this.route("store", "push", id)}&remove=1`, {
					method: "POST",
					headers: this.headers(),
					body: "{}",
				})
			}
		} catch (error) {
			Logger.error(
				`Relay ${this.status.host}: could not remove the push subscription of a removed device: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}

	/**
	 * Sends one asset to the relay. A relay that takes the type from the name is not told it, since some
	 * hosts refuse a request with "javascript" in its URL.
	 */
	private async sendAsset(name: string, type: string, body: string): Promise<void> {
		const byName = this.can("asset-types-by-name") && assetTypeByName(name) === type
		const response = await fetch(
			byName ? this.route("asset", name) : `${this.route("asset", name)}&type=${encodeURIComponent(type)}`,
			{
				method: "POST",
				headers: { Authorization: `Bearer ${this.key}`, "Content-Type": type },
				body,
			},
		)
		if (!response.ok) {
			throw new Error(`relay_asset_write_${response.status}`)
		}
	}

	/**
	 * Keeps the service worker, the manifest and the public push key on the relay, sending only what differs
	 * from what it holds: on a relay that takes an asset's type from its name and has stores, with automatic
	 * updates on, and not while the relay's chat display code is from a newer build, whose assets those are.
	 */
	private async keepPushAssets(): Promise<void> {
		const keys = this.pushKeys?.()
		if (!keys || !this.autoUpdate || this.relayDisplayNewer || !this.can("asset-types-by-name") || !this.can("stores")) {
			return
		}
		try {
			const held = new Map(
				(
					(
						await this.request<{ assets?: { name: string; sha256?: string }[] }>(
							"relay_assets",
							this.route("assets"),
							{
								method: "GET",
								headers: this.headers(),
							},
						)
					).assets ?? []
				).map((asset) => [asset.name, asset.sha256 ?? ""]),
			)
			for (const asset of pushAssets(keys.publicKey)) {
				if (held.get(asset.name) !== assetSha256(asset.body)) {
					await this.sendAsset(asset.name, asset.type, asset.body)
					Logger.record(`Relay ${this.status.host}: ${asset.name} updated`)
				}
			}
		} catch (error) {
			Logger.error(
				`Relay ${this.status.host}: could not keep the notification worker on the relay: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}

	/**
	 * Pushes a chat's notice to each paired device whose page is closed: a device with a push subscription in
	 * the `push` store and a presence record marked hidden, older than `PAGE_CLOSED_AFTER_SECONDS`, or none. The notice holds
	 * the event and the chat's name and id, never its content, encrypted for that device and sent from this
	 * computer straight to its push service. A subscription the push service no longer has (404 or 410) is
	 * removed. A failure is logged and changes nothing else.
	 */
	private async pushToClosedPages(chatId: string, name: string, event: string, sentAt: number): Promise<void> {
		const keys = this.pushKeys?.()
		if (!keys || !this.can("stores")) {
			return
		}
		try {
			const read = async (store: string) =>
				(
					await this.request<{ records?: Record<string, { value?: unknown; at?: number }> }>(
						"relay_store_read",
						this.route("store", store),
						{ method: "GET", headers: this.headers() },
					)
				).records ?? {}
			const subscriptions = await read("push")
			if (Object.keys(subscriptions).length === 0) {
				return
			}
			const presence = await read("presence")
			const now = Math.floor(Date.now() / 1000)
			let label = CHAT_NOTICE_LABELS[event as ChatNoticeKind] as string | undefined
			if (!label) {
				label = "Unclassified notice"
				Logger.warn(`Relay ${this.status.host}: a notice of an unclassified kind (${event}) was pushed as "${label}"`)
			}
			// One tag per notice, the same the page gives its own notification for it: the two merge into one,
			// and a later notice for the same chat alerts rather than silently replacing an earlier one.
			const payload = { body: `${label}: ${name || "Untitled chat"}`, chat: chatId, tag: noticeTag(chatId, sentAt) }
			for (const [deviceId, record] of Object.entries(subscriptions)) {
				// Open only while its page is on screen: a record marked hidden, the page's last word as it left the
				// screen, means closed at once; an old or missing one means closed too.
				const seen = presence[deviceId]
				const hidden = (seen?.value as { hidden?: unknown } | undefined)?.hidden === true
				if (!hidden && typeof seen?.at === "number" && now - seen.at <= PAGE_CLOSED_AFTER_SECONDS) {
					continue
				}
				if (!isPushSubscription(record.value)) {
					continue
				}
				try {
					const status = await sendWebPush(record.value, payload, keys, this.url.origin)
					if (status === 404 || status === 410) {
						await this.request("relay_store_remove", `${this.route("store", "push", deviceId)}&remove=1`, {
							method: "POST",
							headers: this.headers(),
							body: "{}",
						})
						Logger.record(`Relay ${this.status.host}: device ${deviceId}'s push subscription is gone and was removed`)
					} else if (status < 200 || status >= 300) {
						Logger.warn(
							`Relay ${this.status.host}: a notice to device ${deviceId} was refused by its push service (${status})`,
						)
					}
				} catch (error) {
					Logger.warn(
						`Relay ${this.status.host}: a notice could not be pushed to device ${deviceId}: ${error instanceof Error ? error.message : String(error)}`,
					)
				}
			}
		} catch (error) {
			Logger.warn(
				`Relay ${this.status.host}: notices could not be pushed for chat ${chatId}: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}

	/** The relay as the device-key keeper uses it: each call one request to a route the relay already has. */
	private deviceKeyRelay(): DeviceKeyRelay {
		const send = <T>(prefix: string, url: string, method: string, body?: unknown) =>
			this.request<T>(prefix, url, {
				method,
				headers: this.headers(),
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			})
		const removing = (url: string) => `${url}&remove=1`
		return {
			host: () => this.status.host,
			listDevices: async () => {
				const devices =
					(
						await send<{ devices?: (RelayDevice & { rights?: string[] })[] }>(
							"relay_devices",
							this.route("devices"),
							"GET",
						)
					).devices ?? []
				// The device check runs this every few seconds; with debug logging on, it also reads the presence
				// store, so each device's new presence time reaches the log. Only the log uses the result.
				if (Logger.isDebugEnabled()) {
					await this.presence()
				}
				return devices
			},
			removeDevice: async (deviceId) => {
				await send("relay_device_remove", this.route("devices", deviceId, "remove"), "POST")
			},
			setDeviceRights: async (deviceId, rights) => {
				await send("relay_device_rights", this.route("devices", deviceId, "rights"), "POST", { rights })
			},
			createPairingCode: () => send("relay_pair_code", this.route("pair-code"), "POST"),
			readRecords: async (store) =>
				(await send<{ records?: Record<string, StoreRecord> }>("relay_store_read", this.route("store", store), "GET"))
					.records ?? {},
			writeRecord: async (store, id, value) => {
				await send("relay_store_write", this.route("store", store, id), "POST", { value })
			},
			removeRecord: async (store, id) => {
				await send("relay_store_remove", removing(this.route("store", store, id)), "POST", {})
			},
			readValue: async (store) =>
				(await send<{ value?: unknown }>("relay_store_read", this.route("store", store), "GET")).value,
			writeValue: async (store, value) => {
				await send("relay_store_write", this.route("store", store), "POST", { value })
			},
			readAsset: async (name) => {
				// Read as anyone may read it, with no credential.
				const response = await fetch(this.route("asset", name))
				return response.ok ? await response.json() : null
			},
			listAssets: async () =>
				((await send<{ assets?: { name: string }[] }>("relay_assets", this.route("assets"), "GET")).assets ?? []).map(
					(asset) => asset.name,
				),
			writeAsset: (name, type, body) => this.sendAsset(name, type, body),
			removeAsset: async (name) => {
				await send("relay_asset_remove", this.route("asset", name, "remove"), "POST")
			},
			proofSecret: () => this.key,
			note: (text) => {
				this.deviceNote = text
				if (!this.stopped) {
					this.report({ notes: this.shownNotes() })
				}
			},
		}
	}

	private handleFailure(error: unknown): RelayLinkStatus {
		const message = error instanceof Error ? error.message : String(error)
		const failures = this.status.consecutiveFailures + 1
		if (this.downSince === 0) {
			this.downSince = Date.now()
		}
		this.failedTries += 1
		const backoff = Math.min(this.pollIntervalMs * 2 ** (failures - 1), this.backoffCeilingMs)
		if (failures <= FAILURE_CEILING || message !== this.lastFailureLogged) {
			Logger.warn(`Relay link failed (${this.status.host}): ${message}`)
			this.lastFailureLogged = message
		}
		if (failures === FAILURE_CEILING) {
			Logger.warn(
				`Relay ${this.status.host}: ${FAILURE_CEILING} failures in a row; trying every ${Math.round(this.backoffCeilingMs / 1000)} seconds until it answers`,
			)
		}
		this.report({
			state: "failed",
			error: message,
			lastAttemptAt: Date.now(),
			consecutiveFailures: failures,
			nextPollInMs: backoff,
		})
		void this.askSelfCheck()
		if (!this.stopped) {
			this.scheduleNextPoll(backoff)
		}
		return this.currentStatus()
	}

	/**
	 * Takes in what `health` says: the abilities, the chat display code, the page's headers, the
	 * server's details and the notice. Done on connecting, and again when a re-read finds the
	 * installed base or the chat display code it serves changed while the link was up.
	 */
	private async applyHealth(health: RelayHealth): Promise<void> {
		this.healthVersion = health.version ?? ""
		this.healthDisplayVersion = health.displayVersion ?? ""
		this.healthReadAt = Date.now()
		this.abilities = abilitiesOf(health)
		await this.keepTable()
		await this.keepDisplayCurrent(health)
		await this.keepPushAssets()
		await this.keepPageHeaders(health)
		await this.keepPagePolicy().catch((error) =>
			Logger.error(
				`Relay ${this.status.host}: could not set the chat page's policy: ${error instanceof Error ? error.message : String(error)}`,
			),
		)
		await this.readServerDetails(health)
	}

	/**
	 * Puts Cline Cubed's stores (`RELAY_STORES`) in a relay's table, keeping every setting and every
	 * other store the table holds. Sent only when the table lacks them or holds them differently. On a
	 * relay without a table, nothing; a failure is logged, and the chat list falls back to `/chats`.
	 */
	private async keepTable(): Promise<void> {
		if (!this.can("table")) {
			return
		}
		try {
			const held = await this.request<{ table?: { settings?: Record<string, unknown>; stores?: Record<string, unknown> } }>(
				"relay_table",
				this.route("table"),
				{ method: "GET", headers: this.headers() },
			)
			const settings = held.table?.settings ?? {}
			const stores = held.table?.stores ?? {}
			const missing = Object.entries(TABLE_STORES).some(
				([name, store]) => JSON.stringify(stores[name]) !== JSON.stringify(store),
			)
			const settingsDiffer = Object.entries(RELAY_SETTINGS).some(([name, value]) => settings[name] !== value)
			if (!missing && !settingsDiffer) {
				return
			}
			await this.request("relay_table_write", this.route("table"), {
				method: "POST",
				headers: this.headers(),
				body: JSON.stringify({ settings: { ...settings, ...RELAY_SETTINGS }, stores: { ...stores, ...TABLE_STORES } }),
			})
		} catch (error) {
			Logger.warn(`Relay could not take Cline Cubed's stores: ${error instanceof Error ? error.message : String(error)}`)
		}
	}

	/**
	 * Reads `health` again and takes it in when the installed base, its abilities or the chat display code it
	 * serves changed since the link last took it in: a newer build's code arriving after this link connected,
	 * or an upload of a new installed base. Run once a minute while the link is up.
	 */
	private async rereadHealth(): Promise<void> {
		const health = await this.checkHealth()
		this.healthReadAt = Date.now()
		const abilities = abilitiesOf(health)
		const changed =
			(health.version ?? "") !== this.healthVersion ||
			(health.displayVersion ?? "") !== this.healthDisplayVersion ||
			abilities.length !== this.abilities.length ||
			abilities.some((ability) => !this.abilities.includes(ability))
		if (changed) {
			await this.applyHealth(health)
		}
	}

	/**
	 * While a notice asks for a new installed base, reads `health` again at most once per
	 * `healthRereadMs`, so an upload is noticed without Remote Control being turned off and on.
	 */
	private async rereadHealthIfNoticed(): Promise<void> {
		const waitingForUpload = this.status.noticeKind === "update-needed" || this.status.noticeKind === "newer-base"
		if (!waitingForUpload || Date.now() - this.healthReadAt < this.healthRereadMs) {
			return
		}
		const health = await this.checkHealth()
		this.healthReadAt = Date.now()
		const abilities = abilitiesOf(health)
		const changed =
			(health.version ?? "") !== this.healthVersion ||
			abilities.length !== this.abilities.length ||
			abilities.some((ability) => !this.abilities.includes(ability))
		if (changed) {
			Logger.record(`Relay ${this.status.host}: its index.php is now v${health.version ?? "unknown"}`)
			await this.applyHealth(health)
		}
	}

	/**
	 * This build's chat display label, sent with the page headers to a relay that keeps it, so headers a newer
	 * build set are not replaced by an extension from before labels.
	 */
	private headersLabel(relayKeepsIt: boolean): { label?: string } {
		return relayKeepsIt && this.ownDisplayLabel ? { label: this.ownDisplayLabel } : {}
	}

	/**
	 * Asks a relay that takes response headers to send the chat page with `Cache-Control: no-store`,
	 * so a browser is not shown a page served before an upload. Kept with whatever other headers the
	 * relay holds. Not sent with automatic updates off, and a failure leaves the page as it is.
	 */
	private async keepPageHeaders(health: RelayHealth): Promise<void> {
		if (!this.autoUpdate || !relayCan(health, "headers")) {
			return
		}
		try {
			const stored = await this.request<{ headers?: Record<string, string> }>("relay_headers", this.route("headers"), {
				method: "GET",
				headers: this.headers(),
			})
			const headers = stored.headers ?? {}
			if (headers[PAGE_CACHE_HEADER] === PAGE_CACHE_VALUE) {
				return
			}
			await this.request("relay_headers", this.route("headers"), {
				method: "POST",
				headers: this.headers(),
				body: JSON.stringify({
					headers: { ...headers, [PAGE_CACHE_HEADER]: PAGE_CACHE_VALUE },
					...this.headersLabel(relayCan(health, "labelled-headers")),
				}),
			})
		} catch (error) {
			Logger.error(
				`Relay ${this.status.host}: could not set the chat page's headers: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}

	private scheduleNextPoll(delayMs: number): void {
		if (this.timer) {
			clearTimeout(this.timer)
		}
		// Jitter keeps several sessions on one relay from synchronizing onto the same request window.
		const jittered = delayMs + Math.floor(Math.random() * 250)
		this.timer = setTimeout(() => {
			void this.pollOnce()
		}, jittered)
		this.timer.unref?.()
		this.report({ nextPollInMs: jittered })
	}

	/**
	 * One request for every shared chat. With no chat shared, the poll is a health check, so the state
	 * the popover shows stays true.
	 */
	private async pollOnce(): Promise<void> {
		if (this.stopped) {
			return
		}
		try {
			let cannotSave = false
			if (this.chats.size > 0) {
				await this.readOwnership()
			}
			await this.syncChats()
			// A window asks only for the chats it holds, so exactly one window answers a chat.
			const cursors: Record<string, number> = {}
			for (const [chatId, chat] of this.chats) {
				if (this.holds(chatId)) {
					cursors[chatId] = chat.cursor
					if (chat.secondRegistered) {
						cursors[`${chatId}${SECOND_QUEUE_SUFFIX}`] = chat.secondCursor
					}
				}
			}
			await this.keepWindowRecord()
			await this.takeRequests()
			if (Object.keys(cursors).length === 0) {
				await this.checkHealth()
			} else {
				const body = await this.request<{
					sessions?: Record<string, { events?: RelayEvent[]; cursor?: number; dropped?: number; error?: string }>
					missing?: string[]
				}>("relay_poll", this.route("poll"), {
					method: "POST",
					headers: this.headers(),
					body: JSON.stringify({ cursors }),
				})
				for (const id of body.missing ?? []) {
					// The relay forgot this chat, or its second queue (it expired, or the relay was
					// reinstalled): it is registered again.
					const { chatId, queue } = queueOf(id)
					const chat = this.chats.get(chatId)
					if (chat && queue === "second") {
						chat.secondRegistered = false
						chat.secondCursor = 0
					} else if (chat) {
						chat.registeredName = null
						chat.cursor = 0
					}
				}
				for (const [id, result] of Object.entries(body.sessions ?? {})) {
					// The relay could not empty this chat's queue; it handed out nothing and keeps the
					// events for the next poll. Reported, so the failure is not silent.
					if (result.error === "relay_save_failed") {
						cannotSave = true
					}
					const { chatId, queue } = queueOf(id)
					const chat = this.chats.get(chatId)
					if (!chat) {
						continue
					}
					if (queue === "second") {
						chat.secondCursor = result.cursor ?? chat.secondCursor
					} else {
						chat.cursor = result.cursor ?? chat.cursor
					}
					if (result.dropped && result.dropped > 0) {
						this.onChatGap?.(chatId, result.dropped)
					}
					for (const event of result.events ?? []) {
						this.onChatEvent?.(chatId, event, queue)
					}
				}
			}
			await this.rereadHealthIfNoticed()
			await this.watchRelay()
			// Not waited for: the upkeep is several requests, and the next poll does not wait behind them.
			void this.keepDeviceKeys()
			const standing = this.problemStanding(cannotSave)
			if (!standing) {
				// A problem that has cleared: the next one is checked afresh.
				this.selfCheckAsked = false
			}
			this.noteAnswering()
			this.report({
				state: "connected",
				error: cannotSave ? RELAY_CANNOT_SAVE : "",
				consecutiveFailures: 0,
				lastAttemptAt: Date.now(),
				...(standing ? {} : this.clearedFinding()),
			})
			if (cannotSave) {
				void this.askSelfCheck()
			}
			this.scheduleNextPoll(
				this.chats.size > 0 ? this.pollIntervalMs : this.listsWindow() ? LISTED_IDLE_POLL_MS : IDLE_POLL_MS,
			)
		} catch (error) {
			this.handleFailure(error)
		}
	}

	/** Pushes events from one shared chat up for its paired devices to read. */
	async post(chatId: string, events: RelayEvent[]): Promise<boolean> {
		if (this.status.state !== "connected" || !this.chats.has(chatId) || events.length === 0) {
			return false
		}
		try {
			await this.request("relay_post", this.route("session", chatId, "outbound"), {
				method: "POST",
				headers: this.headers(),
				body: JSON.stringify({ events }),
			})
			const chat = this.chats.get(chatId)
			const state = chatStateOf(events)
			if (chat) {
				chat.name = state.name ?? chat.name
				chat.working = state.working ?? chat.working
				await this.recordChat(chatId)
			}
			return true
		} catch (error) {
			Logger.warn(`Relay post failed (${this.status.host}): ${error instanceof Error ? error.message : String(error)}`)
			return false
		}
	}

	/**
	 * Adds one notice to the `notices` list for a chat this window answers: the chat's id, its name and
	 * the event, never its content. Not on a relay without a table, which has no list. A failed write is
	 * logged and changes nothing else.
	 */
	async postNotice(chatId: string, name: string, event: string): Promise<boolean> {
		if (this.status.state !== "connected" || !this.holds(chatId) || !this.can("table")) {
			return false
		}
		try {
			const sentAt = Date.now()
			await this.request("relay_notice", this.route("store", "notices", NOTICES_STREAM), {
				method: "POST",
				headers: this.headers(),
				body: JSON.stringify({ events: [{ chat: chatId, name, event, sentAt }] }),
			})
			await this.pushToClosedPages(chatId, name, event, sentAt)
			return true
		} catch (error) {
			Logger.warn(
				`Relay could not add a notice for chat ${chatId} (${event}): ${error instanceof Error ? error.message : String(error)}`,
			)
			return false
		}
	}

	stop(): void {
		if (!this.stopped && this.status.state === "connected") {
			this.removeWindowRecord()
		}
		this.stopped = true
		if (this.timer) {
			clearTimeout(this.timer)
			this.timer = null
		}
		this.report({ state: "idle", nextPollInMs: this.pollIntervalMs })
	}
}
