import { createHash } from "node:crypto"
import { RELAY_UNREACHABLE_PREFIX } from "@/shared/ExtensionMessage"
import { Logger } from "@/shared/services/Logger"
import { chatDisplayCodeFor, chatDisplayDocumentFor, RELAY_PROTOCOL } from "./relayBundle"
import { PAGE_LABEL_TOKEN, PAGE_SENT_AT_TOKEN } from "./relayChatPage"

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
 *  base lists no abilities (4.1.32), which keeps working while a newer installed base is available. */
export type RelayNoticeKind = "" | "update-needed" | "behind" | "update-failed" | "newer-base"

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

export const UPLOAD_ONCE =
	"Use Get installer and upload the new index.php over the old one; your relay key and paired devices stay."

/** The notice for a relay on the 4.1.32 installed base, which lists no abilities. */
export function newerBaseNotice(version: string | undefined): string {
	return `Our goal in the last update was a thin-client relay for Remote Control that never needs manual updating. However, we discovered that it should have been made thinner, in a few important ways. Our apologies. This relay's index.php (v${version || "unknown"}) keeps working. A newer one is available that lets Cline Cubed replace the relay key, unpair every device at once, and fit images to what your server accepts. It is meant to be the last index.php you need to manually upload. ${UPLOAD_ONCE}`
}

/** What is left to tell about a relay whose chat display code is current: that a newer installed base is available, or nothing. */
function noticeWhenCurrent(health: RelayHealth): { notice: string; noticeKind: RelayNoticeKind } {
	return Array.isArray(health.abilities)
		? { notice: "", noticeKind: "" }
		: { notice: newerBaseNotice(health.version), noticeKind: "newer-base" }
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
export function displayLabel(version: string, html: string): string {
	return `${version}+${createHash("sha256").update(html).digest("hex").slice(0, 8)}`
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
 * open, read by Cline Cubed alone, for when each device was last heard from.
 */
export const RELAY_STORES = {
	chats: { shape: "records", read: "right:read", write: "key", seconds: 86400, max: 1000 },
	presence: { shape: "records", read: "key", write: "owner", seconds: 600, max: 1000 },
} as const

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
	pollIntervalMs?: number
	/**
	 * This VS Code window's id: made once per workspace and kept in its storage (`windowIdFrom`), so it is the
	 * same after a window reload or an extension host restart. A chat this window owns carries it in its record on the
	 * relay, and a window leaves out of its poll every chat whose record names another window. Without one,
	 * no record names a window and every shared chat is polled.
	 */
	windowId?: string
	/** How often the relay's `health` is read again while an update notice stands; five seconds unless set. */
	healthRereadMs?: number
	/** An event a paired device sent into one shared chat. */
	onChatEvent?: (chatId: string, event: RelayEvent) => void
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
/** Reported while the relay is reached but could not save a chat's data. */
export const RELAY_CANNOT_SAVE = "relay_save_failed: the relay could not save its data"

/** Past this many consecutive failures the link stops retrying and reports itself unreachable. */
const FAILURE_CEILING = 5
const BACKOFF_CEILING_MS = 30_000
/**
 * Cline Cubed: how long the link waits between polls while no chat is shared. The poll is then only a
 * health check, and nothing is waiting on it; the usual interval is back as soon as a chat is shared.
 */
const IDLE_POLL_MS = 30_000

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
	/** Cline Cubed: the label of the chat display code the relay is known to hold from this extension, if any. */
	private heldDisplayLabel?: string
	private readonly autoUpdate: boolean
	private readonly pollIntervalMs: number
	private readonly healthRereadMs: number
	private readonly windowId: string
	/** The chats this window has claimed and no other window has claimed since; their records name this window. */
	private readonly owned = new Set<string>()
	/** The chats whose records named another window when the records were last read; this window writes none of them. */
	private elsewhere = new Set<string>()
	private readonly onChatEvent?: (chatId: string, event: RelayEvent) => void
	private readonly onChatGap?: (chatId: string, dropped: number) => void
	private readonly onStatus?: (status: RelayLinkStatus) => void

	private timer: NodeJS.Timeout | null = null
	/** Shared chats by id, each with the inbound cursor the next poll continues from. */
	/**
	 * Shared chats by id: the inbound cursor the next poll continues from, the name it was registered
	 * under, whether it is working as last sent, and the record last written for it to the chats store.
	 */
	private chats = new Map<
		string,
		{ name: string; cursor: number; registeredName: string | null; working: boolean; recorded: string }
	>()
	private status: RelayLinkStatus
	private serverDetails: RelayServerDetails | null = null
	/** What the relay said it can do when this link last connected; none from a relay before abilities. */
	private abilities: string[] = []
	/** The installed base's version when `health` was last read, and when that was. */
	private healthVersion = ""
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
		this.autoUpdate = options.autoUpdate !== false
		this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_MS
		this.healthRereadMs = options.healthRereadMs ?? HEALTH_REREAD_MS
		this.windowId = options.windowId ?? ""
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
		// A relay that serves what it is sent as the whole page gets the whole page; any other puts its
		// own shell around the code, so it gets the code alone.
		const whole = relayCan(health, "page")
		const html = whole ? chatDisplayDocumentFor(this.extensionVersion) : chatDisplayCodeFor(this.extensionVersion)
		const label = displayLabel(this.extensionVersion, html)
		// Cline Cubed: what the relay serves is not known to be this code until it is seen to hold it or
		// has taken it, so the label is given out only then.
		this.heldDisplayLabel = undefined
		if (current === label) {
			this.heldDisplayLabel = label
			this.report(noticeWhenCurrent(health))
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
			await this.request("relay_display", this.route("display"), {
				method: "POST",
				headers: this.headers(),
				// The send time and the label go in after the label is worked out, so they never make the code look new.
				body: JSON.stringify(
					whole
						? { version: label, html: withSendTime(withLabel(html, label), Date.now()), whole: true }
						: { version: label, html: withSendTime(withLabel(html, label), Date.now()) },
				),
			})
			this.heldDisplayLabel = label
			Logger.info(`Relay ${this.status.host}: chat display code updated from ${current || "none"} to ${label}`)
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
			Logger.info(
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

	/** Brings the relay's list of shared chats in line with this machine's. */
	private async syncChats(): Promise<void> {
		for (const [chatId, chat] of this.chats) {
			if (chat.registeredName !== chat.name) {
				await this.registerChat(chatId, chat.name)
				chat.registeredName = chat.name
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
		// A chat this window has not claimed, written for the first time, must not erase another window's
		// claim on it: the records are read first, and a chat another window owns is left to that window.
		if (this.windowId && !this.owned.has(chatId) && chat.recorded === "") {
			await this.chatsOwnedElsewhere()
			if (this.elsewhere.has(chatId)) {
				return
			}
		}
		const value: { name: string; working: boolean; window?: string } = { name: chat.name, working: chat.working }
		if (this.windowId && this.owned.has(chatId)) {
			value.window = this.windowId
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
	 * leave it out of their polls. A chat already owned is left as it is. Only with a window id, and only a
	 * relay with a table keeps the record; without one every window polls every shared chat as before. A chat
	 * not yet shared here, or a link not yet connected, writes the record when the chat is registered.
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
	 * Which windows own which chats, as the chats store records them. Chats whose record names another
	 * window are those this window must not poll. A failed read is logged and answers none, so every chat
	 * is polled as it was.
	 */
	private async chatsOwnedElsewhere(): Promise<Set<string>> {
		const elsewhere = new Set<string>()
		if (!this.windowId || !this.can("table")) {
			return elsewhere
		}
		try {
			const body = await this.request<{ records?: Record<string, { value?: { window?: unknown } }> }>(
				"relay_store_read",
				this.route("store", "chats"),
				{ method: "GET", headers: this.headers() },
			)
			for (const [chatId, record] of Object.entries(body.records ?? {})) {
				const window = record?.value?.window
				if (typeof window === "string" && window !== "" && window !== this.windowId) {
					elsewhere.add(chatId)
					// Another window took it after this one did: it is no longer this window's.
					this.owned.delete(chatId)
				}
			}
		} catch (error) {
			Logger.warn(
				`Relay could not read which window each chat belongs to, so every shared chat is polled: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
		this.elsewhere = elsewhere
		return elsewhere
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
				if (this.status.state === "connected") {
					await this.request("relay_session_remove", this.route("session", chatId, "remove"), {
						method: "POST",
						headers: this.headers(),
					}).catch((error) => Logger.warn(`Relay could not remove chat ${chatId}: ${String(error)}`))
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
				this.chats.set(chatId, { name, cursor: 0, registeredName: null, working: false, recorded: "" })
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
		return this.request("relay_pair_code", this.route("pair-code"), { method: "POST", headers: this.headers() })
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

	/** When each device last wrote its presence record, by device id; none on a relay without a table. */
	private async presence(): Promise<Map<string, number>> {
		const heard = new Map<string, number>()
		if (!this.can("table")) {
			return heard
		}
		try {
			const body = await this.request<{ records?: Record<string, { at?: number }> }>(
				"relay_store_read",
				this.route("store", "presence"),
				{ method: "GET", headers: this.headers() },
			)
			for (const [id, record] of Object.entries(body.records ?? {})) {
				if (typeof record?.at === "number") {
					heard.set(id, record.at)
				}
			}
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
		this.report({ state: "connecting", error: "", lastAttemptAt: Date.now(), consecutiveFailures: 0 })
		try {
			const health = await this.checkHealth()
			await this.checkDataNotExposed()
			await this.applyHealth(health)
			for (const chat of this.chats.values()) {
				chat.registeredName = null
			}
			await this.syncChats()
			// Stopped while it waited: it reports nothing more. Its owner has already moved on, and a
			// late "connected" would be taken for the state of whatever link replaced it.
			if (this.stopped) {
				return this.currentStatus()
			}
			const standing = this.problemStanding()
			if (!standing) {
				this.selfCheckAsked = false
			}
			this.report({
				state: "connected",
				error: "",
				consecutiveFailures: 0,
				lastAttemptAt: Date.now(),
				...(standing ? {} : { checkFinding: "" }),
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

	/** Whether the relay's own check was already asked for the failure or problem now standing. */
	private selfCheckAsked = false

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
				this.report({ checkFinding: finding })
			}
		} catch (error) {
			Logger.warn(
				`Relay ${this.status.host}: its self-check could not be reached: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}

	private handleFailure(error: unknown): RelayLinkStatus {
		const message = error instanceof Error ? error.message : String(error)
		const failures = this.status.consecutiveFailures + 1
		const backoff = Math.min(this.pollIntervalMs * 2 ** (failures - 1), BACKOFF_CEILING_MS)
		Logger.warn(`Relay link failed (${this.status.host}): ${message}`)
		this.report({
			state: "failed",
			error: message,
			lastAttemptAt: Date.now(),
			consecutiveFailures: failures,
			nextPollInMs: backoff,
		})
		void this.askSelfCheck()
		if (!this.stopped && failures < FAILURE_CEILING) {
			this.scheduleNextPoll(backoff)
		} else if (this.timer) {
			clearTimeout(this.timer)
			this.timer = null
			this.report({
				error: `${RELAY_UNREACHABLE_PREFIX}gave up retrying ${this.status.host}, last attempt ${new Date(this.status.lastAttemptAt).toISOString()}`,
			})
		}
		return this.currentStatus()
	}

	/**
	 * Takes in what `health` says: the abilities, the chat display code, the page's headers, the
	 * server's details and the notice. Done on connecting, and again when a re-read finds the
	 * installed base changed while the link was up.
	 */
	private async applyHealth(health: RelayHealth): Promise<void> {
		this.healthVersion = health.version ?? ""
		this.healthReadAt = Date.now()
		this.abilities = abilitiesOf(health)
		await this.keepTable()
		await this.keepDisplayCurrent(health)
		await this.keepPageHeaders(health)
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
			const missing = Object.entries(RELAY_STORES).some(
				([name, store]) => JSON.stringify(stores[name]) !== JSON.stringify(store),
			)
			if (!missing) {
				return
			}
			await this.request("relay_table_write", this.route("table"), {
				method: "POST",
				headers: this.headers(),
				body: JSON.stringify({ settings, stores: { ...stores, ...RELAY_STORES } }),
			})
		} catch (error) {
			Logger.warn(`Relay could not take Cline Cubed's stores: ${error instanceof Error ? error.message : String(error)}`)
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
			Logger.info(`Relay ${this.status.host}: its index.php is now v${health.version ?? "unknown"}`)
			await this.applyHealth(health)
		}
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
				body: JSON.stringify({ headers: { ...headers, [PAGE_CACHE_HEADER]: PAGE_CACHE_VALUE } }),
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
			const elsewhere = this.chats.size === 0 ? new Set<string>() : await this.chatsOwnedElsewhere()
			await this.syncChats()
			const cursors: Record<string, number> = {}
			for (const [chatId, chat] of this.chats) {
				if (!elsewhere.has(chatId)) {
					cursors[chatId] = chat.cursor
				}
			}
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
				for (const chatId of body.missing ?? []) {
					// The relay forgot this chat (it expired, or the relay was reinstalled): register it again.
					const chat = this.chats.get(chatId)
					if (chat) {
						chat.registeredName = null
						chat.cursor = 0
					}
				}
				for (const [chatId, result] of Object.entries(body.sessions ?? {})) {
					// The relay could not empty this chat's queue; it handed out nothing and keeps the
					// events for the next poll. Reported, so the failure is not silent.
					if (result.error === "relay_save_failed") {
						cannotSave = true
					}
					const chat = this.chats.get(chatId)
					if (!chat) {
						continue
					}
					chat.cursor = result.cursor ?? chat.cursor
					if (result.dropped && result.dropped > 0) {
						this.onChatGap?.(chatId, result.dropped)
					}
					for (const event of result.events ?? []) {
						this.onChatEvent?.(chatId, event)
					}
				}
			}
			await this.rereadHealthIfNoticed()
			const standing = this.problemStanding(cannotSave)
			if (!standing) {
				// A problem that has cleared: the next one is checked afresh.
				this.selfCheckAsked = false
			}
			this.report({
				state: "connected",
				error: cannotSave ? RELAY_CANNOT_SAVE : "",
				consecutiveFailures: 0,
				lastAttemptAt: Date.now(),
				...(standing ? {} : { checkFinding: "" }),
			})
			if (cannotSave) {
				void this.askSelfCheck()
			}
			this.scheduleNextPoll(this.chats.size === 0 ? IDLE_POLL_MS : this.pollIntervalMs)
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

	stop(): void {
		this.stopped = true
		if (this.timer) {
			clearTimeout(this.timer)
			this.timer = null
		}
		this.report({ state: "idle", nextPollInMs: this.pollIntervalMs })
	}
}
