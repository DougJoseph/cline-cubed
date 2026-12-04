import { randomBytes } from "node:crypto"
import {
	type HubServer,
	readRelaySettingsGlobally,
	readRemoteControlEnabledGlobally,
	readRemoteSharedChatsGlobally,
	setRelaySettingsGlobally,
	setRemoteChatSharedGlobally,
	setRemoteControlEnabledGlobally,
} from "@cline/core"
import { splitConsentSuggestion } from "@shared/consentSuggestion"
import type { ClineMessage } from "@shared/ExtensionMessage"
import type { RemoteControlStatus } from "@shared/proto/cline/remote_control"
import { ExtensionRegistryInfo } from "@/registry"
import { Logger } from "@/shared/services/Logger"
import {
	type RelayDevice,
	type RelayEvent,
	RelayLink,
	type RelayLinkStatus,
	type RelayNoticeKind,
	type RelaySharedChat,
	relayRequestLimit,
	UPLOAD_ONCE as UPLOAD_NEW_BASE,
	validateRelayUrl,
} from "../../relay/relayClient"

/** What each relay notice is about, as its popup names it (after "Cline Cubed - Remote Control Relay - "). */
const RELAY_NOTICE_TITLES: Record<Exclude<RelayNoticeKind, "">, string> = {
	"update-needed": "One update needed",
	behind: "Behind, automatic updates off",
	"update-failed": "Automatic update failed",
	"newer-base": "New index.php available",
}

/** The parts of the relay link's status the webview shows (see `status()`); never its poll timing. */
function shownRelayKey(status: RelayLinkStatus): string {
	return JSON.stringify([
		status.state,
		status.error,
		status.host,
		status.notice,
		status.noticeKind,
		status.installedVersion,
		status.displayVersion,
		status.displaySource,
		status.checkFinding,
	])
}

export type RemoteControlState = "disconnected" | "connecting" | "connected" | "failed"

/** Phase 1 keeps the hub on loopback. Nothing on this machine accepts an inbound connection. */
const REMOTE_CONTROL_HOST = "127.0.0.1"

/** How often a shared chat's changes are gathered and sent: at most twice a second per chat. */
const CHAT_PUMP_INTERVAL_MS = 500
/** How often the shared chats' names are checked against the relay, for a chat renamed in VS Code. */
const CHAT_NAMES_INTERVAL_MS = 5_000

/**
 * After an update is installed, remote control can start while another Hub still holds its lock,
 * which it keeps until its process exits. A start that finds the lock held waits this long for it,
 * trying again at this interval, before naming another window as the holder.
 */
const HUB_LOCK_WAIT_MS = 30_000
const HUB_LOCK_RETRY_MS = 2_000
const HUB_LOCK_WAITING = "Waiting for the previous session to close"
/** Shown when another window's newer build shut this window's Hub down. */
const HUB_CLOSED_ELSEWHERE = "Remote Control is running in another window."
const HUB_LOCK_ELSEWHERE = "Remote control is already running in another VS Code window. Turn it off there, then turn it on here."

/** The Hub's refusal to start beside a live Hub (`HubLockHeldError` in `@cline/core`). */
function isHubLockHeld(error: unknown): boolean {
	return error instanceof Error && error.name === "HubLockHeldError"
}

/**
 * How many of a chat's most recent messages are watched for changes, and what a page on older code (one
 * whose request for the chat whole names no request) is sent as the chat whole.
 */
const SNAPSHOT_MESSAGE_LIMIT = 300

/**
 * Cline Cubed: a page holds a chat in batches of this many messages: the latest batch when it opens the
 * chat, and the batch before when the reader nears the top. An update's `order` covers the latest batch;
 * the page keeps what it holds before the first message in it.
 */
const PAGE_BATCH = 30

/** A page's name for its own request, echoed on the answer so another page ignores it. */
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/

/** What a page asked for with its request for the chat whole; `requestId` empty for older page code. */
type WholeRequest = { want: "latest" | "all"; requestId: string; to: string }

/**
 * The most images one message from the page carries: the number VS Code's chat box allows
 * (`MAX_IMAGES_AND_FILES_PER_MESSAGE`, `webview-ui/src/components/chat/chat-view/constants.ts`). The chat
 * box checks that count itself, before sending, so a message from the page is checked here.
 */
const MAX_IMAGES_PER_MESSAGE = 20

/** The image types handed to the chat; the page sends JPEG. */
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"])

const IMAGE_ID = /^[a-f0-9]{32}$/

/** An image the page sent ahead of its message is kept this long for the message to name it: the hour the relay keeps events. */
const IMAGE_KEEP_MS = 3_600_000

/** What the extension gives this manager so a shared chat can be read and driven from a paired device. */
export type RemoteChatAccess = {
	/** The chat's messages as the chat panel holds them, whether the model is working, and its name. */
	view(chatId: string): Promise<
		| {
				messages: ClineMessage[]
				working: boolean
				title: string
				workspace: string
				contextUsed: number
				usage: { tokensIn: number; tokensOut: number; cacheWrites: number; cacheReads: number; cost: number }
				running: boolean
				isActive: boolean
		  }
		| undefined
	>
	/** The context window of the model in use, and the size at which automatic compaction fires. */
	contextLimits(): Promise<{ window: number; compactAt: number }>
	/** The total cost recorded across the chat history. */
	allChatsCost(): Promise<number>
	/** Compacts the chat, only when it is the chat active in VS Code; answers a notice when it cannot. */
	compact(chatId: string): Promise<string>
	/**
	 * A message from the page, delivered as the chat's own Send button delivers it, with any images as
	 * data URLs, the form a pasted image takes. `fromDevice` is the paired device's name, kept with the
	 * message so VS Code's chat can show which device sent it; absent when the relay did not say.
	 */
	send(chatId: string, text: string, images: string[], fromDevice?: string): Promise<void>
	/** Approve or deny the request with this timestamp, only while it is still the one waiting. */
	decide(chatId: string, ts: number, approve: boolean): Promise<void>
	/** Adds a quiet informational line to one chat, shown in VS Code and on the page, never sent to the model. */
	notice?(chatId: string, text: string): void
	/** A rename from the page, through the same path as VS Code's own rename. */
	rename(chatId: string, name: string): Promise<void>
	/** The auto-approve choices, which apply to every chat, as VS Code's own bar shows them. */
	getAutoApprove(): Promise<Record<string, boolean>>
	/** Turn one auto-approve choice on or off, through the same path VS Code's bar uses. */
	setAutoApprove(actionId: string, enabled: boolean): Promise<void>
	/** Whether Settings' suggested reply is on, which applies to every chat. */
	consentSuggestionEnabled(): Promise<boolean>
	/** The image limits in Settings, in bytes, which the page shrinks its images to fit. */
	imageLimits(): Promise<{ maxTotalBytes: number; maxImageEncodedBytes: number; maxImageDecodedBytes: number }>
}

/**
 * What a page is sent of one message. Images are never sent; the page shows "[image]" for one and
 * "[3 images]" for three. `hasImages` stays for a page from before `imageCount`. `createdAt` is when
 * the message was made (Unix ms), which the page shows as its time; a message loaded from an older
 * chat's history has none, and the page then shows no time for it, as VS Code does.
 */
type RemoteMessage = {
	ts: number
	createdAt?: number
	type: string
	ask?: string
	say?: string
	text: string
	partial: boolean
	hasImages: boolean
	imageCount: number
}

/**
 * A message that only grew since it was last sent: the page adds `append` to the text it holds for
 * that ts. `from` is the length of the text the page must hold for that to be right; a page whose
 * text is another length (an update it missed, or one the relay delivered twice) asks for the chat
 * whole instead of adding to the wrong text.
 */
type RemoteMessageGrowth = Omit<RemoteMessage, "text"> & { append: string; from: number }

function toRemoteMessage(message: ClineMessage): RemoteMessage {
	return {
		ts: message.ts,
		...(typeof message.createdAt === "number" ? { createdAt: message.createdAt } : {}),
		type: message.type,
		...(message.ask ? { ask: message.ask } : {}),
		...(message.say ? { say: message.say } : {}),
		text: message.text ?? "",
		partial: Boolean(message.partial),
		hasImages: Boolean(message.images?.length),
		imageCount: message.images?.length ?? 0,
	}
}

/**
 * Cline Cubed: what the chat display code (`relayChatPage.ts`) draws, so only that is sent. Kept
 * beside its renderer, `layout()` there: the say kinds and ask kinds it draws, and `APPROVAL_ASKS`,
 * the asks it shows as a request waiting on the person, which it does only for the chat's LAST
 * message. A kind added to that renderer is added here in the same change, or the page never gets it.
 */
const PAGE_SAY_KINDS = new Set([
	"user_feedback",
	"task",
	"text",
	"completion_result",
	"plan_completion_result",
	"error",
	"notice",
	"command",
	"command_output",
	"tool",
])
const PAGE_ASK_KINDS = new Set(["command", "tool", "followup", "plan_mode_respond", "api_req_failed"])
const PAGE_APPROVAL_ASKS = new Set(["tool", "command", "use_mcp_server", "browser_action_launch", "use_subagents"])
/** The tool names the page's `toolStep` shows as a read or a listing, which it draws from `path` and `regex` alone. */
const PAGE_READ_TOOLS = new Set(["readFile", "listFilesTopLevel", "listFilesRecursive", "listCodeDefinitionNames", "searchFiles"])
const PAGE_EDIT_TOOLS = new Set(["editedExistingFile", "newFileCreated", "fileDeleted"])

/**
 * A tool message's text cut to the JSON fields the page's `toolStep` reads (`tool`, `path`, `regex`,
 * `diff`, `content`), and of those only the ones it would use for that tool: a read file's content, and
 * an edit's content where a diff is given, are never drawn. Text that is not JSON gives the page nothing
 * to read either, so it goes as an empty string.
 */
function trimToolText(text: string): string {
	let parsed: unknown
	try {
		parsed = JSON.parse(text)
	} catch {
		return ""
	}
	if (!parsed || typeof parsed !== "object") {
		return ""
	}
	const fields = parsed as Record<string, unknown>
	const tool = String(fields.tool ?? "")
	const kept: Record<string, unknown> = { tool: fields.tool }
	if (fields.path) {
		kept.path = fields.path
	}
	if (PAGE_READ_TOOLS.has(tool)) {
		if (fields.regex) {
			kept.regex = fields.regex
		}
	} else if (PAGE_EDIT_TOOLS.has(tool)) {
		if (fields.diff) {
			kept.diff = fields.diff
		} else if (fields.content) {
			kept.content = fields.content
		}
	} else if (tool === "webFetch" || tool === "webSearch") {
		if (!fields.path && fields.content) {
			kept.content = fields.content
		}
	} else if (fields.content) {
		kept.content = fields.content
	}
	return JSON.stringify(kept)
}

/**
 * The messages the relay is sent of a chat: only those the page draws, tool messages cut to what the
 * page reads. The chat's LAST message always stays, as a stub with no text when the page draws nothing
 * for it, because the page reads the last message it holds to decide whether a request is waiting on
 * the person, and which request it is settling a tap against; without it an older request that was
 * already answered would be the last one the page holds, and would show as waiting.
 */
function messagesForPage(all: ClineMessage[]): ClineMessage[] {
	const kept: ClineMessage[] = []
	const lastIndex = all.length - 1
	all.forEach((message, index) => {
		const isLast = index === lastIndex
		const drawn =
			message.type === "say"
				? PAGE_SAY_KINDS.has(message.say ?? "")
				: message.type === "ask" &&
					(PAGE_ASK_KINDS.has(message.ask ?? "") || (isLast && PAGE_APPROVAL_ASKS.has(message.ask ?? "")))
		if (!drawn) {
			if (isLast) {
				kept.push({ ...message, text: "", images: undefined, files: undefined })
			}
			return
		}
		const isTool = (message.type === "say" && message.say === "tool") || (message.type === "ask" && message.ask === "tool")
		kept.push(isTool ? { ...message, text: trimToolText(message.text ?? "") } : message)
	})
	return kept
}

function signature(message: RemoteMessage): string {
	return `${message.type}|${message.ask ?? ""}|${message.say ?? ""}|${message.partial ? 1 : 0}|${message.text}`
}

/**
 * The machine's remote-control mode: one local hub, one machine-wide choice.
 *
 * `state` reports `connected` only after the hub has actually been started or reused, so the
 * composer indicator can never read as up while the transport is still being made or has failed.
 * `enabled` is the stored choice and is reported separately, because a user can have the mode on
 * with the transport down — those are two different facts and the popover has to show both.
 */
export class RemoteControlManager {
	constructor(options: { lockWaitMs?: number; lockRetryMs?: number } = {}) {
		this.lockWaitMs = options.lockWaitMs ?? HUB_LOCK_WAIT_MS
		this.lockRetryMs = options.lockRetryMs ?? HUB_LOCK_RETRY_MS
	}

	private state: RemoteControlState = "disconnected"
	private enabled = false
	private server?: HubServer
	private error = ""
	private inFlight?: Promise<RemoteControlStatus>
	private restored = false
	/** Set while a start waits for another Hub's lock; Off or dispose clears it to end the wait. */
	private waitingForLock = false
	private readonly lockWaitMs: number
	private readonly lockRetryMs: number
	private relay?: RelayLink
	private relayStatus?: RelayLinkStatus
	private statusListener?: () => void
	private chatAccess?: RemoteChatAccess
	private windowId?: string
	/** Where the relay keeps its data on the server, read once the link connects. */
	private relayDataDir = ""
	/**
	 * The relay notice already raised as a popup, so it is raised once: not again on a reconnect, only
	 * when the notice changes, or comes back after the relay connected with none.
	 */
	private shownRelayNotice = ""
	/** The popup's title while a relay notice waits to be seen; "" once closed or acted on. */
	private relayNoticePopupTitle = ""
	private pumpTimer?: NodeJS.Timeout
	/** Per shared chat: what was last sent, so only changes go out. */
	private sent = new Map<
		string,
		{
			signatures: Map<number, string>
			/** The text last sent for each ts, so a message that only grew goes as the added text. */
			texts: Map<number, string>
			working: boolean
			title: string
			orderKey: string
			autoKey: string
			metaKey: string
		}
	>()

	/**
	 * Cline Cubed: per chat, and per device that asked for the chat whole (`sync`), the page code label
	 * that request reported. A `sync` with no device is kept as one entry of its own. Added text goes to a
	 * chat only when every recorded device is on the current label; a page on older code does not know
	 * added text and would show the message blank.
	 */
	private syncLabels = new Map<string, Map<string, string>>()

	/** Model limits and the all-chats cost change rarely; they are read at most every 30 seconds. */
	private shared: { at: number; limits?: { window: number; compactAt: number }; allCost?: number } = { at: 0 }

	private async sharedFigures(): Promise<{ limits?: { window: number; compactAt: number }; allCost?: number }> {
		if (this.chatAccess && Date.now() - this.shared.at > 30_000) {
			const [limits, allCost] = await Promise.all([
				this.chatAccess.contextLimits().catch(() => undefined),
				this.chatAccess.allChatsCost().catch(() => undefined),
			])
			this.shared = { at: Date.now(), limits, allCost }
		}
		return this.shared
	}

	/** What the page shows about a chat beyond its messages: context, usage and running commands. */
	private async meta(view: NonNullable<Awaited<ReturnType<RemoteChatAccess["view"]>>>, suggestion: string) {
		const figures = await this.sharedFigures()
		const images = await this.chatAccess?.imageLimits().catch(() => undefined)
		// The most the relay's server takes in one request, where the relay can report its server.
		const relayRequestBytes = relayRequestLimit(this.relay?.server() ?? null)
		return {
			suggestion,
			// The chat's image limits, so the page shrinks an image to what the chat will take as a picture,
			// and to what the relay's server takes in one request.
			...(images
				? {
						images: {
							...images,
							maxPerMessage: MAX_IMAGES_PER_MESSAGE,
							...(relayRequestBytes ? { relayRequestBytes } : {}),
						},
					}
				: {}),
			context: { used: view.contextUsed, window: figures.limits?.window ?? 0, compactAt: figures.limits?.compactAt ?? 0 },
			usage: view.usage,
			allChatsCost: figures.allCost ?? 0,
			running: view.running,
			isActive: view.isActive,
		}
	}

	/**
	 * A chat as a page is shown it: the messages without the hidden suggested reply, and the reply
	 * that still counts, decided by the same rule VS Code's chat box uses; none while Settings has it
	 * off.
	 */
	private async forPage(messages: ClineMessage[]): Promise<{ messages: ClineMessage[]; suggestion: string }> {
		const split = splitConsentSuggestion(messages)
		const enabled = await this.chatAccess?.consentSuggestionEnabled().catch(() => false)
		return { messages: split.messages, suggestion: enabled ? (split.consentSuggestion ?? "") : "" }
	}

	/** The extension hands over the window's stored ID before Remote Control is restored. Without one the
	 *  link claims no chats, so every window polls every shared chat, as before ownership. */
	setWindowId(id: string | undefined): void {
		this.windowId = id
	}

	/** The extension wires this once the controller exists. */
	setChatAccess(access: RemoteChatAccess): void {
		this.chatAccess = access
	}

	/** The extension wires this to its state broadcast, so a relay that drops mid-session is reported
	 *  rather than left for the next surface to discover. */
	setStatusListener(listener: () => void): void {
		this.statusListener = listener
	}

	private emit(): void {
		this.statusListener?.()
	}

	status(): RemoteControlStatus {
		return {
			state: this.state,
			enabled: this.enabled,
			url: this.server?.url ?? "",
			error: this.error,
			relayState: this.relayStatus?.state ?? "",
			relayError: this.relayStatus?.error ?? "",
			relayHost: this.relayStatus?.host ?? "",
			sharedChats: readRemoteSharedChatsGlobally(),
			relayPageUrl: this.relay?.pageUrl() ?? "",
			relayDataDir: this.relayStatus?.state === "connected" ? this.relayDataDir : "",
			relayNotice: this.relayStatus?.notice ?? "",
			relayNoticePopupTitle: this.relayNoticePopupTitle,
			relayNoticeKind: this.relayStatus?.noticeKind ?? "",
			relayInstalledVersion: this.relayStatus?.installedVersion ?? "",
			relayDisplayVersion: this.relayStatus?.displayVersion ?? "",
			relayDisplaySource: this.relayStatus?.displaySource ?? "",
			relayCheck: this.relayStatus?.checkFinding ?? "",
		}
	}

	/** Loads the stored choice and brings the hub up when the mode was left on. Runs once per process. */
	async ensureRestored(): Promise<RemoteControlStatus> {
		if (this.restored) {
			return this.status()
		}
		this.restored = true
		// Held as the request in flight, so a toggle during a restore that is waiting for the Hub's
		// lock joins it or ends it, rather than starting a second Hub beside it.
		this.inFlight = this.restore().finally(() => {
			this.inFlight = undefined
		})
		return this.inFlight
	}

	async restore(): Promise<RemoteControlStatus> {
		this.enabled = readRemoteControlEnabledGlobally()
		if (!this.enabled) {
			this.state = "disconnected"
			this.error = ""
			return this.status()
		}
		return this.start()
	}

	async toggle(): Promise<RemoteControlStatus> {
		return this.setEnabled(!this.enabled)
	}

	async setEnabled(enabled: boolean): Promise<RemoteControlStatus> {
		// Off while a start waits for the Hub's lock ends the wait: the start sees the choice is off
		// and settles as Off.
		if (this.inFlight && this.waitingForLock && !enabled) {
			this.enabled = false
			setRemoteControlEnabledGlobally(false)
			this.waitingForLock = false
			return this.inFlight
		}
		// A toggle whose result has not landed is not issued twice: concurrent callers join the
		// request already in flight rather than racing a start against a stop.
		if (this.inFlight) {
			return this.inFlight
		}
		this.enabled = enabled
		setRemoteControlEnabledGlobally(enabled)
		this.inFlight = (enabled ? this.start() : this.stop()).finally(() => {
			this.inFlight = undefined
		})
		return this.inFlight
	}

	private async start(): Promise<RemoteControlStatus> {
		if (this.server) {
			this.state = "connected"
			this.error = ""
			return this.status()
		}
		this.state = "connecting"
		try {
			// Dynamic import is intentional: `@cline/core/hub` pulls in the hub's prebuilt bundle, and
			// loading it here keeps that work — and the transport it sets up — confined to the moment
			// remote control is actually wanted, the same way the optional Claude Code provider is
			// lazy-loaded (see `sdk/packages/llms/src/providers/vendors/community.ts`).
			const { createLocalHubScheduleRuntimeHandlers, ensureHubServer } = await import("@cline/core")
			const ensure = () =>
				ensureHubServer({
					host: REMOTE_CONTROL_HOST,
					runtimeHandlers: createLocalHubScheduleRuntimeHandlers(),
					onShutdownRequested: () => this.hubClosedFromOutside(),
				})
			const ensured = await this.waitForHubLock(ensure)
			if (!ensured) {
				// Turned off, or disposed, while waiting.
				this.state = "disconnected"
				this.error = ""
				return this.status()
			}
			if (!this.enabled && ensured.server) {
				// Turned off as the lock came free: the Hub just started is closed again.
				await ensured.server.close().catch(() => {})
				this.state = "disconnected"
				this.error = ""
				return this.status()
			}
			this.server = ensured.server
			if (ensured.server) {
				this.state = "connected"
				this.error = ""
			} else {
				this.state = "failed"
				this.error = "The hub reported no running server."
			}
		} catch (error) {
			this.server = undefined
			this.state = "failed"
			this.error = error instanceof Error ? error.message : String(error)
			Logger.error(`Remote control hub failed to start: ${this.error}`)
		}
		if (this.state === "connected") {
			await this.startRelay()
		}
		return this.status()
	}

	/**
	 * Starts the Hub, waiting while another Hub still holds its lock, as it can after an update is
	 * installed; that Hub lets go when its process exits. Shows Connecting with a waiting
	 * line meanwhile. Past the wait the holder is named as another window. Answers undefined when the
	 * wait was ended by Off or dispose. Any other failure is thrown at once.
	 */
	private async waitForHubLock<T>(ensure: () => Promise<T>): Promise<T | undefined> {
		const deadline = Date.now() + this.lockWaitMs
		this.waitingForLock = true
		try {
			for (;;) {
				try {
					return await ensure()
				} catch (error) {
					if (!isHubLockHeld(error)) {
						throw error
					}
					if (Date.now() >= deadline) {
						Logger.error(
							`Remote control could not start its Hub: ${error instanceof Error ? error.message : String(error)}`,
						)
						throw new Error(HUB_LOCK_ELSEWHERE)
					}
					if (this.error !== HUB_LOCK_WAITING) {
						Logger.warn(`Remote control is waiting for another Hub to release its lock: ${(error as Error).message}`)
						this.state = "connecting"
						this.error = HUB_LOCK_WAITING
						this.emit()
					}
				}
				await new Promise((resolve) => setTimeout(resolve, this.lockRetryMs))
				if (!this.waitingForLock || !this.enabled) {
					return undefined
				}
			}
		} finally {
			this.waitingForLock = false
		}
	}

	/**
	 * The Hub this window holds was asked to shut down by another process, as a newer build in another
	 * window does when it takes over. The Hub offers no close event, only this request notice (the
	 * `onShutdownRequested` option). A close this window asked for (`stop`, Off, dispose) goes through
	 * `server.close()`, never through that request, and clears `this.server` first, so it never lands
	 * here. The stored on/off choice is left alone.
	 */
	private hubClosedFromOutside(): void {
		if (!this.server) {
			return
		}
		this.server = undefined
		this.stopRelay()
		this.state = "failed"
		this.error = HUB_CLOSED_ELSEWHERE
		Logger.warn("Remote control hub was closed by another window; this window's relay link was stopped")
		this.emit()
	}

	private async stop(): Promise<RemoteControlStatus> {
		const server = this.server
		this.server = undefined
		if (server) {
			try {
				await server.close()
			} catch (error) {
				Logger.error(`Remote control hub failed to close: ${String(error)}`)
			}
		}
		this.stopRelay()
		this.state = "disconnected"
		this.error = ""
		return this.status()
	}

	/**
	 * Open the outbound link to the relay the user configured. Absent settings mean no link at all —
	 * the mode still runs its local hub, and the popover says nothing about a relay rather than
	 * implying one that is missing.
	 */
	private async startRelay(): Promise<void> {
		const settings = readRelaySettingsGlobally()
		if (!settings.url || !settings.key) {
			this.relay = undefined
			this.relayStatus = undefined
			return
		}
		const { error } = validateRelayUrl(settings.url)
		if (error) {
			this.relayStatus = {
				state: "failed",
				host: settings.url,
				error,
				lastAttemptAt: Date.now(),
				consecutiveFailures: 0,
				nextPollInMs: settings.pollIntervalMs,
				notice: "",
				noticeKind: "",
				installedVersion: "",
				displayVersion: "",
				displaySource: "",
				checkFinding: "",
			}
			this.emit()
			return
		}
		const link = new RelayLink({
			url: settings.url,
			key: settings.key,
			extensionVersion: ExtensionRegistryInfo.version,
			autoUpdate: settings.autoUpdate,
			pollIntervalMs: settings.pollIntervalMs,
			windowId: this.windowId,
			onChatEvent: (chatId, event) => this.queueInbound(chatId, event),
			onChatGap: (chatId) => this.forgetSent(chatId),
			onStatus: (status) => {
				// A link this manager has moved off, answering late, says nothing about the current one.
				if (this.relay !== link) {
					return
				}
				this.relayStatus = status
				// The link reports on every poll (its timing), and each emit sends the whole state, images
				// and all, to the webview. Only a change to what the webview shows about the relay is sent.
				const shown = shownRelayKey(status)
				if (shown !== this.shownRelay) {
					this.shownRelay = shown
					this.emit()
				}
				this.notifyRelayNotice(status)
			},
		})
		this.relay = link
		await link.setSharedChats(await this.sharedChatList())
		await link.start()
		this.startPump()
		this.relayDataDir = await link.dataLocation().catch(() => "")
		this.emit()
	}

	/**
	 * A relay notice that needs the person's action opens as a popup in Cline Cubed's window the moment
	 * it is found, titled "Cline Cubed - Remote Control Relay - …". It stays until closed or acted on
	 * (`dismissRelayNotice`). A reconnect does not raise the same notice again, so a person who closed
	 * it is not shown it once more after, for example, a new relay key; a changed notice, or one that
	 * returns after the relay connected without it, is raised. The popover keeps its line.
	 */
	private notifyRelayNotice(status: RelayLinkStatus): void {
		if (!status.notice || !status.noticeKind) {
			if (status.state === "connected") {
				this.shownRelayNotice = ""
			}
			return
		}
		const key = `${status.noticeKind}:${status.notice}`
		if (key === this.shownRelayNotice) {
			return
		}
		this.shownRelayNotice = key
		this.relayNoticePopupTitle = `Cline Cubed - Remote Control Relay - ${RELAY_NOTICE_TITLES[status.noticeKind]}`
		this.emit()
	}

	/** The popup was closed or acted on: it does not open again on this connection. */
	dismissRelayNotice(): RemoteControlStatus {
		this.relayNoticePopupTitle = ""
		this.emit()
		return this.status()
	}

	private stopRelay(): void {
		this.stopPump()
		// The record of what was sent goes with the link, and each chat's stamp with it: the next link
		// tells every shared chat's queue a new one.
		this.stamps.clear()
		this.stampsPosted.clear()
		this.relay?.stop()
		this.relay = undefined
		this.relayStatus = undefined
		this.relayNoticePopupTitle = ""
	}

	/** The shared chats with their current names, for the relay's list. */
	private async sharedChatList(): Promise<RelaySharedChat[]> {
		const list: RelaySharedChat[] = []
		for (const chatId of readRemoteSharedChatsGlobally()) {
			const view = await this.chatAccess?.view(chatId).catch(() => undefined)
			// A chat open in this window's chat view belongs to this window: only this window's link polls it.
			if (view?.isActive) {
				await this.relay?.claimChat(chatId)
			}
			list.push({ id: chatId, name: view?.title || "Untitled chat" })
		}
		return list
	}

	/**
	 * A chat's stamp: a random value that stays the same for as long as this manager holds its record
	 * of what it has sent for the chat (`sent`), and is dropped wherever that record is. It travels
	 * inside the chat's events, and the relay knows nothing of it: a page that meets a stamp other than
	 * the one it holds asks for the chat whole again, because what it has no longer follows from what
	 * this manager will send.
	 */
	private stamps = new Map<string, string>()
	/** The stamp each shared chat's queue was last told, so a new one is posted once. */
	private stampsPosted = new Map<string, string>()

	private stampFor(chatId: string): string {
		let stamp = this.stamps.get(chatId)
		if (!stamp) {
			stamp = randomBytes(16).toString("hex")
			this.stamps.set(chatId, stamp)
		}
		return stamp
	}

	/** Cline Cubed: true when at least one device is recorded for the chat and every one reported this label. */
	private allDevicesOnLabel(chatId: string, label: string): boolean {
		const labels = this.syncLabels.get(chatId)
		if (!labels || labels.size === 0) {
			return false
		}
		for (const reported of labels.values()) {
			if (reported !== label) {
				return false
			}
		}
		return true
	}

	/** Drops the record of what was sent for one chat, and its stamp with it. */
	private forgetSent(chatId: string): void {
		this.sent.delete(chatId)
		this.stamps.delete(chatId)
		this.syncLabels.delete(chatId)
	}

	/**
	 * `/remote-control` typed in a chat, as in Claude: shares the chat, or stops sharing it if it already
	 * is. Sharing turns Remote Control on when it is off; stopping never turns it off. With no relay set
	 * up nothing changes, and the caller opens the popover's Relay settings instead.
	 */
	async toggleChatSharing(chatId: string): Promise<{ shared: boolean; needsSetup: boolean }> {
		const settings = readRelaySettingsGlobally()
		if (!chatId || !settings.url || !settings.key) {
			return { shared: false, needsSetup: true }
		}
		const shared = !readRemoteSharedChatsGlobally().includes(chatId)
		if (shared && !this.enabled) {
			await this.setEnabled(true)
		}
		await this.setChatShared(chatId, shared)
		this.chatAccess?.notice?.(chatId, shared ? "This chat is shared with your devices." : "This chat is no longer shared.")
		return { shared, needsSetup: false }
	}

	/** Share one chat with paired devices, or stop sharing it. Stored machine-wide. */
	async setChatShared(chatId: string, shared: boolean): Promise<RemoteControlStatus> {
		setRemoteChatSharedGlobally(chatId, shared)
		if (!shared) {
			this.forgetSent(chatId)
		} else {
			// Shared from this window: its record names this window before the chat is first registered.
			await this.relay?.claimChat(chatId)
		}
		await this.relay?.setSharedChats(await this.sharedChatList())
		this.emit()
		return this.status()
	}

	private requireRelay(): RelayLink {
		if (!this.relay || this.relayStatus?.state !== "connected") {
			throw new Error("The relay is not connected. Turn remote control on, and check the relay settings.")
		}
		return this.relay
	}

	async createPairingCode(): Promise<{ code: string; expiresInSeconds: number; pageUrl: string }> {
		const relay = this.requireRelay()
		const created = await relay.createPairingCode()
		return { ...created, pageUrl: relay.pageUrl() }
	}

	async listDevices(): Promise<RelayDevice[]> {
		return this.requireRelay().listDevices()
	}

	/** Paired devices' names by id, as last listed; refreshed when a device not in it sends something. */
	private readonly deviceNames = new Map<string, string>()

	/**
	 * The name a paired device gave when it paired, looked up by the id the relay marked its event
	 * with; "" when the relay cannot list it.
	 */
	private async deviceName(deviceId: string): Promise<string> {
		if (!this.deviceNames.has(deviceId) && this.relay) {
			try {
				for (const device of await this.relay.listDevices()) {
					this.deviceNames.set(device.id, device.name)
				}
			} catch (error) {
				Logger.warn(
					`Remote control could not list the paired devices to name a message's sender: ${error instanceof Error ? error.message : String(error)}`,
				)
			}
		}
		return this.deviceNames.get(deviceId) ?? ""
	}

	async removeDevice(deviceId: string): Promise<RelayDevice[]> {
		const relay = this.requireRelay()
		await relay.removeDevice(deviceId)
		return relay.listDevices()
	}

	async removeAllDevices(): Promise<RelayDevice[]> {
		const relay = this.requireRelay()
		if (!relay.can("devices")) {
			throw new Error(
				`relay_cannot_unpair_all: this relay's index.php predates unpairing every device at once. ${UPLOAD_NEW_BASE}`,
			)
		}
		await relay.removeAllDevices()
		return relay.listDevices()
	}

	/**
	 * Gives the relay a new key in its two steps, the new key stored in Settings before it is put in
	 * force (`RelayLink.replaceKey`). The link then reconnects with whichever key is stored.
	 */
	async replaceRelayKey(): Promise<void> {
		const relay = this.requireRelay()
		if (!relay.can("key")) {
			throw new Error(`relay_cannot_replace_key: this relay's index.php predates replacing its key. ${UPLOAD_NEW_BASE}`)
		}
		try {
			await relay.replaceKey((key) => {
				setRelaySettingsGlobally({ key })
			})
			Logger.info("Relay key replaced; the earlier key no longer works")
		} finally {
			await this.applyRelaySettings()
		}
	}

	private startPump(): void {
		this.stopPump()
		this.pumpTimer = setInterval(() => void this.pump(), CHAT_PUMP_INTERVAL_MS)
		this.pumpTimer.unref?.()
	}

	private stopPump(): void {
		if (this.pumpTimer) {
			clearInterval(this.pumpTimer)
			this.pumpTimer = undefined
		}
		this.sent.clear()
	}

	private pumping = false
	/** What the webview was last sent about the relay, so a poll that changes none of it sends nothing. */
	private shownRelay = ""
	/** When the shared chats' names were last checked against the relay. */
	private namesCheckedAt = 0
	/**
	 * A page's events, handled one at a time in the order they arrived. Handled side by side, rapid
	 * Auto-approve flips each wrote back settings read before the others landed and undid them, and
	 * two messages could reach the chat in either order. Nothing queued waits on a model's turn: a
	 * message is handed to the chat without awaiting the reply.
	 */
	private inbound: Promise<void> = Promise.resolve()

	/**
	 * Images the page sent as their own events, by id, each kept for its chat until a message names it.
	 * They travel through the chat's inbound queue like any event, so every installed relay carries them.
	 */
	private images = new Map<string, { chatId: string; dataUrl: string; keptUntil: number }>()

	/**
	 * Sends each shared chat's new or changed messages, and any change in whether the model is working
	 * or in the chat's name. A chat nobody has opened on a page yet sends nothing until a page asks.
	 */
	private async pump(): Promise<void> {
		const relay = this.relay
		if (this.pumping || !relay || this.relayStatus?.state !== "connected" || !this.chatAccess) {
			return
		}
		this.pumping = true
		try {
			// A chat renamed in VS Code while no device has it open gets no title event, so its name on
			// the relay, and in the phone's list, is checked here; a chat is registered again only when
			// its name changed.
			if (Date.now() - this.namesCheckedAt >= CHAT_NAMES_INTERVAL_MS) {
				this.namesCheckedAt = Date.now()
				await relay.setSharedChats(await this.sharedChatList())
			}
			// A chat whose stamp is new (this link just started, or the chat was just shared) has it posted
			// to its queue once, with nothing of the chat beside it. A page still open on the chat reads
			// it, sees a stamp other than its own, and asks for the chat whole. A post the relay does not
			// take (the chat is not registered there yet) is tried again on the next check.
			for (const chatId of readRemoteSharedChatsGlobally()) {
				const stamp = this.stampFor(chatId)
				if (this.stampsPosted.get(chatId) !== stamp) {
					if (await relay.post(chatId, [{ kind: "stamp", payload: { stamp }, sentAt: Date.now() }])) {
						this.stampsPosted.set(chatId, stamp)
					}
				}
			}
			const autoApprove = this.sent.size ? await this.chatAccess.getAutoApprove().catch(() => undefined) : undefined
			const autoKey = JSON.stringify(autoApprove ?? {})
			for (const [chatId, last] of this.sent) {
				const stamp = this.stampFor(chatId)
				const view = await this.chatAccess.view(chatId).catch(() => undefined)
				if (!view) {
					continue
				}
				const events: RelayEvent[] = []
				const label = relay.currentDisplayLabel
				const page = await this.forPage(view.messages)
				const remote = messagesForPage(page.messages).map(toRemoteMessage).slice(-SNAPSHOT_MESSAGE_LIMIT)
				const changed: Array<RemoteMessage | RemoteMessageGrowth> = []
				const nextSignatures = new Map<number, string>()
				const nextTexts = new Map<number, string>()
				for (const message of remote) {
					const sig = signature(message)
					nextSignatures.set(message.ts, sig)
					nextTexts.set(message.ts, message.text)
					if (last.signatures.get(message.ts) !== sig) {
						// Cline Cubed: a message that only grew since it was sent goes as the added text, which
						// the page adds to the text it holds for that ts. A message not sent before, or whose
						// text was rewritten, goes whole.
						// Cline Cubed: only when every device that asked for this chat whole reported the current
						// code label; if any device is on another label, or none is recorded, the message goes
						// whole, because that device's page may not know added text.
						const sentText = last.texts.get(message.ts)
						if (
							sentText !== undefined &&
							message.text.startsWith(sentText) &&
							label !== undefined &&
							this.allDevicesOnLabel(chatId, label)
						) {
							const { text: _whole, ...rest } = message
							changed.push({ ...rest, append: message.text.slice(sentText.length), from: sentText.length })
						} else {
							changed.push(message)
						}
					}
				}
				// A message's ts is an id that is minted again when a chat's history is rendered again, so
				// the page orders by this list and drops anything not in it, rather than merging by ts.
				const order = remote.slice(-PAGE_BATCH).map((message) => message.ts)
				const orderKey = order.join(",")
				const meta = await this.meta(view, page.suggestion)
				const metaKey = JSON.stringify(meta)
				const updateDue =
					changed.length > 0 ||
					view.working !== last.working ||
					orderKey !== last.orderKey ||
					autoKey !== last.autoKey ||
					metaKey !== last.metaKey
				if (updateDue) {
					// Cline Cubed: the order goes only when it changed. A page uses it only when an update
					// carries it, and otherwise keeps its messages where they are.
					const orderChanged = orderKey !== last.orderKey
					events.push({
						kind: "update",
						// Cline Cubed: the label lets a page on other code reload itself (see relayChatPage.ts).
						payload: {
							messages: changed,
							...(orderChanged ? { order } : {}),
							working: view.working,
							autoApprove,
							meta,
							stamp,
							label,
						},
						sentAt: Date.now(),
					})
				}
				const titleDue = view.title !== last.title
				if (titleDue) {
					events.push({
						kind: "title",
						payload: { title: view.title, workspace: view.workspace, stamp },
						sentAt: Date.now(),
					})
				}
				if (events.length === 0) {
					continue
				}
				// Recorded as sent only once the relay has accepted it: a failed post leaves everything
				// pending, and the next check sends it again.
				if (await relay.post(chatId, events)) {
					// What the page now holds: the messages in the list sent, no others (it drops the rest).
					last.signatures = nextSignatures
					last.texts = nextTexts
					last.working = view.working
					last.orderKey = orderKey
					last.autoKey = autoKey
					last.metaKey = metaKey
					last.title = view.title
				}
			}
		} finally {
			this.pumping = false
		}
	}

	/**
	 * A page opened the chat: send it whole, then only changes from here. A page naming its request gets
	 * the latest batch, or every message when it asked for all, with `more` saying whether earlier messages
	 * exist and `for` naming its request; it ignores a chat whole it did not ask for, since the relay may
	 * give it to every device. A whole chat larger than one relay request goes in parts that fit, and if a
	 * part cannot be posted the latest batch goes instead, so the page is never left waiting. A page on
	 * older code names no request and gets the latest 300, as before.
	 */
	private async sendSnapshot(chatId: string, request?: WholeRequest): Promise<void> {
		const view = await this.chatAccess?.view(chatId).catch(() => undefined)
		if (!view || !this.relay) {
			return
		}
		const page = await this.forPage(view.messages)
		const all = messagesForPage(page.messages).map(toRemoteMessage)
		const tracked = all.slice(-SNAPSHOT_MESSAGE_LIMIT)
		const autoApprove = await this.chatAccess?.getAutoApprove().catch(() => undefined)
		const meta = await this.meta(view, page.suggestion)
		this.sent.set(chatId, {
			signatures: new Map(tracked.map((message) => [message.ts, signature(message)])),
			texts: new Map(tracked.map((message) => [message.ts, message.text])),
			working: view.working,
			title: view.title,
			orderKey: tracked
				.slice(-PAGE_BATCH)
				.map((message) => message.ts)
				.join(","),
			autoKey: JSON.stringify(autoApprove ?? {}),
			metaKey: JSON.stringify(meta),
		})
		const named = Boolean(request?.requestId)
		const messages = !named ? tracked : request?.want === "all" ? all : all.slice(-PAGE_BATCH)
		const base = {
			working: view.working,
			autoApprove,
			title: view.title,
			workspace: view.workspace,
			meta,
			stamp: this.stampFor(chatId),
			// Cline Cubed: lets a page on other code reload itself (see relayChatPage.ts).
			label: this.relay.currentDisplayLabel,
			...(named ? { more: messages.length < all.length, for: request?.requestId } : {}),
		}
		const to = named && request?.to ? { to: request.to } : {}
		const parts = named && request?.want === "all" ? this.partsThatFit(messages, base) : [messages]
		if (parts.length <= 1) {
			await this.relay.post(chatId, [{ kind: "snapshot", payload: { ...base, messages }, sentAt: Date.now(), ...to }])
			return
		}
		for (let part = 0; part < parts.length; part++) {
			const posted = await this.relay.post(chatId, [
				{
					kind: "snapshot",
					payload: { ...base, messages: parts[part], part, parts: parts.length },
					sentAt: Date.now(),
					...to,
				},
			])
			if (!posted) {
				const latest = all.slice(-PAGE_BATCH)
				await this.relay.post(chatId, [
					{
						kind: "snapshot",
						payload: { ...base, messages: latest, more: latest.length < all.length },
						sentAt: Date.now(),
						...to,
					},
				])
				return
			}
		}
	}

	/**
	 * Messages split, in order, into runs that each go in one request the relay takes: under its limit
	 * (`relayRequestLimit`) with the rest of a chat whole beside them. One run when the limit is not
	 * known. A single message larger than the limit goes alone.
	 */
	private partsThatFit(messages: RemoteMessage[], base: object): RemoteMessage[][] {
		const limit = relayRequestLimit(this.relay?.server() ?? null)
		if (!limit) {
			return [messages]
		}
		// The event around the messages: its kind, the rest of the payload, part numbers and the request body.
		const around =
			JSON.stringify({ events: [{ kind: "snapshot", payload: { ...base, messages: [], part: 0, parts: 0 } }] }).length + 64
		const parts: RemoteMessage[][] = []
		let current: RemoteMessage[] = []
		let size = around
		for (const message of messages) {
			const bytes = Buffer.byteLength(JSON.stringify(message)) + 1
			if (current.length > 0 && size + bytes > limit) {
				parts.push(current)
				current = []
				size = around
			}
			current.push(message)
			size += bytes
		}
		if (current.length > 0) {
			parts.push(current)
		}
		return parts
	}

	/**
	 * A page asked for the batch before the oldest message it holds. The answer names its request and goes
	 * to that device; `missing` when the chat no longer has that message (its history was drawn again),
	 * and the page then asks for the chat whole.
	 */
	private async sendEarlier(chatId: string, before: number, requestId: string, to: string): Promise<void> {
		const view = await this.chatAccess?.view(chatId).catch(() => undefined)
		if (!view || !this.relay) {
			return
		}
		const page = await this.forPage(view.messages)
		const all = messagesForPage(page.messages).map(toRemoteMessage)
		const at = all.findIndex((message) => message.ts === before)
		const start = Math.max(0, at - PAGE_BATCH)
		const payload =
			at === -1
				? { for: requestId, missing: true }
				: { for: requestId, before, messages: all.slice(start, at), more: start > 0 }
		await this.relay.post(chatId, [{ kind: "earlier", payload, sentAt: Date.now(), ...(to ? { to } : {}) }])
	}

	private queueInbound(chatId: string, event: RelayEvent): void {
		this.inbound = this.inbound
			.then(() => this.handleInbound(chatId, event))
			.catch((error) => {
				Logger.error(`Remote control could not apply a ${event.kind} event to chat ${chatId}: ${String(error)}`)
			})
	}

	private async handleInbound(chatId: string, event: RelayEvent): Promise<void> {
		if (!readRemoteSharedChatsGlobally().includes(chatId) || !this.chatAccess) {
			return
		}
		const payload = (event.payload ?? {}) as {
			text?: unknown
			ts?: unknown
			approve?: unknown
			name?: unknown
			action?: unknown
			enabled?: unknown
			imageIds?: unknown
			imageId?: unknown
			mime?: unknown
			data?: unknown
			label?: unknown
			want?: unknown
			requestId?: unknown
			before?: unknown
		}
		try {
			if (event.kind === "image") {
				// Kept until its message arrives; the page's answer is that message, so nothing is sent back.
				this.keepImage(chatId, payload.imageId, payload.mime, payload.data)
				return
			}
			if (event.kind === "sync") {
				// Cline Cubed: the code label the page reports with its request for the chat whole, recorded
				// against the device the request came from (a request with no device is one entry of its
				// own); a page that reports none (older code) is recorded as none.
				const reported = payload.label
				const device = typeof event.from === "string" ? event.from : ""
				const labels = this.syncLabels.get(chatId) ?? new Map<string, string>()
				labels.set(device, typeof reported === "string" ? reported : "")
				this.syncLabels.set(chatId, labels)
				const requestId =
					typeof payload.requestId === "string" && REQUEST_ID.test(payload.requestId) ? payload.requestId : ""
				await this.sendSnapshot(chatId, { want: payload.want === "all" ? "all" : "latest", requestId, to: device })
			} else if (
				event.kind === "earlier" &&
				typeof payload.before === "number" &&
				typeof payload.requestId === "string" &&
				REQUEST_ID.test(payload.requestId)
			) {
				await this.sendEarlier(
					chatId,
					payload.before,
					payload.requestId,
					typeof event.from === "string" ? event.from : "",
				)
			} else if (event.kind === "message") {
				const text = typeof payload.text === "string" ? payload.text : ""
				const imageIds = Array.isArray(payload.imageIds) ? payload.imageIds : []
				if (text.trim() || imageIds.length > 0) {
					// Sent whole or not at all: a message missing one of its images is not sent half-done.
					const images = await this.takeImages(chatId, imageIds)
					if (images) {
						const fromDevice = typeof event.from === "string" && event.from ? await this.deviceName(event.from) : ""
						await this.chatAccess.send(chatId, text, images, fromDevice || undefined)
					}
				}
			} else if (event.kind === "decision" && typeof payload.ts === "number") {
				// Applied only while that exact request is still the one waiting, so a late tap on a page
				// cannot approve the request that came after it.
				Logger.debug(
					`Remote control received a ${payload.approve === true ? "Approve" : "Deny"} for chat ${chatId}, message ${payload.ts}`,
				)
				// The hidden suggested reply is not a message the page shows, so it is not the one waiting.
				const view = await this.chatAccess.view(chatId)
				const last = view ? splitConsentSuggestion(view.messages).messages.at(-1) : undefined
				if (last && last.ts === payload.ts && last.type === "ask" && !last.partial) {
					Logger.debug(`Remote control is applying the decision to chat ${chatId}, message ${payload.ts} (${last.ask})`)
					await this.chatAccess.decide(chatId, payload.ts, payload.approve === true)
				} else {
					const waiting = last
						? `message ${last.ts} (${last.type}${last.ask ? ` ${last.ask}` : ""}${last.say ? ` ${last.say}` : ""}${last.partial ? ", partial" : ""})`
						: "no message"
					Logger.warn(
						`Remote control refused a ${payload.approve === true ? "Approve" : "Deny"} for chat ${chatId}: the page sent message ${payload.ts}, and the chat's last is ${waiting}`,
					)
				}
			} else if (
				event.kind === "autoApprove" &&
				typeof payload.action === "string" &&
				typeof payload.enabled === "boolean"
			) {
				await this.chatAccess.setAutoApprove(payload.action, payload.enabled)
			} else if (event.kind === "compact") {
				const notice = await this.chatAccess.compact(chatId)
				if (notice) {
					await this.relay?.post(chatId, [{ kind: "notice", payload: { text: notice }, sentAt: Date.now() }])
				}
			} else if (event.kind === "stopSharing") {
				await this.setChatShared(chatId, false)
				return
			} else if (event.kind === "rename" && typeof payload.name === "string") {
				await this.chatAccess.rename(chatId, payload.name)
				await this.relay?.setSharedChats(await this.sharedChatList())
			}
			// The page is waiting on this: its answer goes out now rather than on the next half-second check.
			if (event.kind !== "sync") {
				await this.pump()
			}
		} catch (error) {
			Logger.error(`Remote control could not apply a ${event.kind} event to chat ${chatId}: ${String(error)}`)
		}
	}

	/** Keeps an image the page sent for this chat, as a data URL, until a message names it or its hour passes. */
	private keepImage(chatId: string, imageId: unknown, mime: unknown, data: unknown): void {
		const now = Date.now()
		for (const [id, kept] of this.images) {
			if (kept.keptUntil < now) {
				this.images.delete(id)
			}
		}
		if (typeof imageId !== "string" || !IMAGE_ID.test(imageId) || typeof mime !== "string" || !IMAGE_TYPES.has(mime)) {
			Logger.warn(`Remote control ignored an image for chat ${chatId}: no valid id, or a type the chat does not take`)
			return
		}
		if (typeof data !== "string" || !data) {
			Logger.warn(`Remote control ignored image ${imageId} for chat ${chatId}: it carried no data`)
			return
		}
		this.images.set(imageId, { chatId, dataUrl: `data:${mime};base64,${data}`, keptUntil: now + IMAGE_KEEP_MS })
	}

	/**
	 * A message's images, as data URLs, taken from those the page sent for this chat. When one is missing,
	 * or the message carries more than a message takes, nothing is sent: the page is told why, and the
	 * answer is undefined.
	 */
	private async takeImages(chatId: string, imageIds: unknown[]): Promise<string[] | undefined> {
		if (imageIds.length === 0) {
			return []
		}
		const refuse = async (reason: string) => {
			Logger.warn(`Remote control did not send a message to chat ${chatId}: ${reason}`)
			await this.relay?.post(chatId, [
				{ kind: "notice", payload: { text: `Your message was not sent: ${reason} Send it again.` }, sentAt: Date.now() },
			])
			return undefined
		}
		if (imageIds.length > MAX_IMAGES_PER_MESSAGE) {
			return refuse(`it has ${imageIds.length} images, and a message takes at most ${MAX_IMAGES_PER_MESSAGE}.`)
		}
		const images: string[] = []
		for (const imageId of imageIds) {
			const kept = typeof imageId === "string" ? this.images.get(imageId) : undefined
			if (!kept || kept.chatId !== chatId || kept.keptUntil < Date.now()) {
				return refuse("one of its images did not arrive.")
			}
			images.push(kept.dataUrl)
		}
		for (const imageId of imageIds) {
			this.images.delete(imageId as string)
		}
		return images
	}

	/** Re-open the link after the relay settings change, without disturbing the local hub. */
	async applyRelaySettings(): Promise<RemoteControlStatus> {
		this.stopRelay()
		if (this.enabled && this.state === "connected") {
			await this.startRelay()
		}
		return this.status()
	}

	/**
	 * Stops this process's transport without touching the stored choice. The mode comes back on the next
	 * activation because the choice persists and the process does not — that is what surviving a window
	 * reload means.
	 */
	async dispose(): Promise<void> {
		this.waitingForLock = false
		await this.stop()
	}
}

export const remoteControlManager = new RemoteControlManager()
