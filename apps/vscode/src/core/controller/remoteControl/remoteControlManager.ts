import { randomBytes } from "node:crypto"
import {
	readRelayPushKeysGlobally,
	readRelaySettingsGlobally,
	readRemoteControlEnabledGlobally,
	readRemoteSharedChatsGlobally,
	setRelayPushKeysGlobally,
	setRelaySettingsGlobally,
	setRemoteChatSharedGlobally,
	setRemoteControlEnabledGlobally,
} from "@cline/core"
import { splitConsentSuggestion } from "@shared/consentSuggestion"
import type { ClineMessage } from "@shared/ExtensionMessage"
import type { RemoteControlStatus } from "@shared/proto/cline/remote_control"
import { HostProvider } from "@/hosts/host-provider"
import { ExtensionRegistryInfo } from "@/registry"
import { ShowMessageType } from "@/shared/proto/host/window"
import { Logger } from "@/shared/services/Logger"
import { makeVapidKeys, type VapidKeys } from "../../notifications/webPush"
import { computerShown, detectedComputer } from "../../relay/computerIdentity"
import {
	NEW_CHAT_ID,
	type RelayDevice,
	type RelayEvent,
	RelayLink,
	type RelayLinkStatus,
	type RelayNoticeKind,
	type RelaySharedChat,
	relayRequestLimit,
	UPLOAD_ONCE as UPLOAD_NEW_BASE,
	validateRelayUrl,
	versionOf,
} from "../../relay/relayClient"
import type { RemoteChatMode } from "./remoteChatMode"

/** The choices offered when an older build has replaced this build's chat display code on the relay. */
const PUT_DISPLAY_BACK = "Put it back"
const LEAVE_DISPLAY = "Leave it"

/** What each relay notice is about, as its popup names it (after "Cline Cubed - Remote Control Relay - "). */
const RELAY_NOTICE_TITLES: Record<Exclude<RelayNoticeKind, "">, string> = {
	"update-needed": "One update needed",
	behind: "Behind, automatic updates off",
	"update-failed": "Automatic update failed",
	"newer-base": "New index.php available",
	"newer-display": "Newer display code on the relay",
}

/**
 * The key pair notices to paired phones are signed with: read from the settings file, or made the first time
 * one is needed and kept there, owner-only, beside the relay key. Undefined when it cannot be kept, so no
 * notice is pushed with a key that would change on the next start.
 */
function relayPushKeys(): VapidKeys | undefined {
	const held = readRelayPushKeysGlobally()
	if (held) {
		return held
	}
	try {
		const made = makeVapidKeys()
		setRelayPushKeysGlobally(made)
		Logger.record("Remote Control: made the key pair notices to paired phones are signed with")
		return readRelayPushKeysGlobally()
	} catch (error) {
		Logger.error(
			`Remote Control: could not keep a key pair for notices to phones: ${error instanceof Error ? error.message : String(error)}`,
		)
		return undefined
	}
}

/** The stored relay settings as one string, to tell when another window changed them. */
function relaySettingsKey(settings: ReturnType<typeof readRelaySettingsGlobally>): string {
	return JSON.stringify(settings)
}

/** The status of a link that could not be opened at all, with the reason. */
function failedRelayStatus(host: string, error: string, nextPollInMs = 0): RelayLinkStatus {
	return {
		state: "failed",
		host,
		error,
		lastAttemptAt: Date.now(),
		consecutiveFailures: 0,
		nextPollInMs,
		notice: "",
		noticeKind: "",
		installedVersion: "",
		displayVersion: "",
		displaySource: "",
		checkFinding: "",
		notes: "",
	}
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
		status.notes,
	])
}

export type RemoteControlState = "disconnected" | "connecting" | "connected" | "failed"

/** How often a shared chat's changes are gathered and sent: at most twice a second per chat. */
const CHAT_PUMP_INTERVAL_MS = 500
/** How often the shared chats' names are checked against the relay, for a chat renamed in VS Code. */
const CHAT_NAMES_INTERVAL_MS = 5_000

/**
 * How often a window reads the computer's stored Remote Control choice and relay settings, to follow a
 * change made in another window: Off there stops this window's link, On starts it, and changed relay
 * settings open the link again on the new values.
 */
const FOLLOW_STORED_MS = 5_000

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

/** What a new chat asked for from the page is called until its first message gives it a name. */
const NEW_CHAT_NAME = "New chat"

/**
 * How long a new chat's place on the relay is kept after its first message started the chat, so a page
 * still on it, or reloaded onto it, is told where the chat now is.
 */
const NEW_CHAT_KEEP_MS = 120_000
/**
 * How long a new chat's place on the relay waits for its first message. A chat asked for and never written
 * in gives up its place then; its tab in VS Code stays, as an empty "New chat" would.
 */
const NEW_CHAT_WAIT_MS = 3_600_000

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
	/**
	 * The chat's name and whether it is the chat open in this window's chat view, without its messages:
	 * the relay's list of shared chats needs only these, and reads them for every shared chat.
	 */
	name(chatId: string): Promise<{ title: string; isActive: boolean } | undefined>
	/**
	 * The context window of the model a mode uses, and the size at which automatic compaction fires.
	 * Cline Cubed: each chat has its own mode, so the chat's mode is named.
	 */
	contextLimits(mode?: "plan" | "act"): Promise<{ window: number; compactAt: number }>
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
	/**
	 * The chat's five auto-approve options, as its mode button's popup shows them. Cline Cubed: each
	 * chat has its own; with no chat (a new chat not started yet), the options a new chat starts with.
	 */
	getAutoApprove(chatId?: string): Promise<Record<string, boolean>>
	/** Turn one of the chat's auto-approve options on or off, through the path VS Code's popup uses. */
	setAutoApprove(chatId: string | undefined, actionId: string, enabled: boolean): Promise<void>
	/** The chat's mode as the page shows it: preset, Plan or Act, the five options, the effort and its levels. */
	chatMode?(chatId?: string): Promise<RemoteChatMode>
	/** A preset chosen on the page, through the path VS Code's mode popup uses. */
	setChatPreset?(chatId: string | undefined, preset: string): Promise<void>
	/** An effort level chosen on the page, written as the Settings page's selector writes it. */
	setChatEffort?(chatId: string | undefined, effort: string): Promise<void>
	/** Whether Settings' suggested reply is on, which applies to every chat. */
	consentSuggestionEnabled(): Promise<boolean>
	/** The image limits in Settings, in bytes, which the page shrinks its images to fit. */
	imageLimits(): Promise<{ maxTotalBytes: number; maxImageEncodedBytes: number; maxImageDecodedBytes: number }>
	/**
	 * Cline Cubed: for a chat on its own profile in the mode, that profile's model's context limits and
	 * its image limits, in place of the shared ones; undefined for a chat that follows the default.
	 */
	chatProfileFigures?(
		chatId: string,
		mode: "plan" | "act",
	): Promise<
		| {
				limits: { window: number; compactAt: number }
				images: { maxTotalBytes: number; maxImageEncodedBytes: number; maxImageDecodedBytes: number }
		  }
		| undefined
	>
	/** This window's workspace folder, which its record in the relay's `windows` store names. */
	folder?(): string
	/** Opens a new, empty chat tab in front, as any new chat, kept under the request's id. */
	openNewChat?(chatId: string): Promise<void>
	/**
	 * Starts the chat in that tab with its first message, as the tab's own Send button starts one, and
	 * answers the chat's session id; or why it could not, finishing "Your message was not sent: …".
	 */
	startNewChat?(chatId: string, text: string, images: string[]): Promise<{ sessionId?: string; refusal?: string }>
	/** The new chat's tab is no longer kept under the request's id. */
	forgetNewChat?(chatId: string): void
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
	/** Cline Cubed: the model's line for a tool call, shown on the step and on the approval sheet. */
	toolSummary?: string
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
		...(message.toolSummary ? { toolSummary: message.toolSummary } : {}),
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
	// Cline Cubed: the tool line is in it, so a line that arrives after the command is sent on.
	return `${message.type}|${message.ask ?? ""}|${message.say ?? ""}|${message.partial ? 1 : 0}|${message.toolSummary ?? ""}|${message.text}`
}

/**
 * The machine's remote-control mode: one machine-wide choice, and in each VS Code window its own link to
 * the relay. Every window with the mode on runs a link; a chat is answered by the one window that holds it
 * (`RelayLink.holds`). Nothing here starts the SDK's hub: the relay carries everything the mode does.
 *
 * `state` follows the relay link, so the composer indicator never reads as up while the link is still
 * being made or has failed. `enabled` is the stored choice and is reported separately, because a user can
 * have the mode on with the link down — those are two different facts and the popover has to show both.
 */
/**
 * What a device's event carries, for the debug log: the mode, effort or switch it sets, the decision, or
 * the size of a message or a name. No message text and no image data is logged.
 */
function inboundValue(event: RelayEvent): string {
	const payload = (event.payload ?? {}) as Record<string, unknown>
	const text = (value: unknown) => (typeof value === "string" ? value : "")
	switch (event.kind) {
		case "mode":
			return ` (preset ${text(payload.preset) || "none"})`
		case "effort":
			return ` (effort ${text(payload.effort) || "none"})`
		case "autoApprove":
			return ` (${text(payload.action) || "no action"} ${payload.enabled === true ? "on" : "off"})`
		case "decision":
			return ` (${payload.approve === true ? "Approve" : "Deny"}, message ${typeof payload.ts === "number" ? payload.ts : "none"})`
		case "message":
			return ` (${text(payload.text).length} characters, ${Array.isArray(payload.imageIds) ? payload.imageIds.length : 0} images)`
		case "rename":
			return ` (a name of ${text(payload.name).length} characters)`
		case "sync":
			return ` (${payload.want === "all" ? "all" : "latest"})`
		default:
			return ""
	}
}

export class RemoteControlManager {
	constructor(options: { followStoredMs?: number } = {}) {
		this.followStoredMs = options.followStoredMs ?? FOLLOW_STORED_MS
	}

	private enabled = false
	/** Set while a start is opening the link, before the link has a state of its own to show. */
	private starting = false
	private inFlight?: Promise<RemoteControlStatus>
	private restored = false
	private readonly followStoredMs: number
	private followTimer?: NodeJS.Timeout
	/** The relay settings the current link was opened on, to tell when another window changed them. */
	private linkSettings = ""
	/** Chats opened in this window while it had no link; each is claimed once when a link starts. */
	private openedBeforeLink = new Set<string>()
	private relay?: RelayLink
	/** Whether to put this build's chat display code back over an older build's; asks in VS Code unless set. */
	private askToPutDisplayBack: (message: string) => Promise<boolean> = async (message) => {
		const { selectedOption } = await HostProvider.window.showMessage({
			type: ShowMessageType.WARNING,
			message,
			options: { items: [PUT_DISPLAY_BACK, LEAVE_DISPLAY] },
		})
		return selectedOption === PUT_DISPLAY_BACK
	}
	/** The older display labels the person chose to leave on the relay; not asked about again. */
	private displaysLeft = new Set<string>()
	private askingAboutDisplay = false
	/**
	 * Counts each start and stop of the relay link. Opening a link waits for the computer's detection, so a
	 * start that a later start or stop overtook while it waited opens nothing.
	 */
	private relayGeneration = 0
	private relayStatus?: RelayLinkStatus
	private statusListener?: () => void
	private chatAccess?: RemoteChatAccess
	private windowId?: string
	/** This window's stored choice to let a paired device start new chats in it; allowed when nothing is stored. */
	private newChatsAllowedStore?: { get: () => boolean | undefined; set: (allowed: boolean) => void }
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

	/**
	 * Cline Cubed: the mode last read for each chat ("" for a new chat not started yet). A page tells a copy
	 * of a chat from this build by the mode in it, so nothing goes without one: when a read of the mode
	 * fails, the last one read goes, and when none was ever read, what was to be sent is held.
	 */
	private lastChatModes = new Map<string, RemoteChatMode>()
	/** The mode, preset and effort last sent with each chat's copy, so a change is logged once. */
	private modesSent = new Map<string, string>()
	/** Chats whose whole was held for want of a mode, with the page's request; sent at the next check. */
	private heldWholes = new Map<string, WholeRequest | undefined>()
	/** The same for a new chat not started yet: the page's request for it, handled again at the next check. */
	private heldNewChatSyncs = new Map<string, RelayEvent>()

	/** The last failure logged for each kind of read, and when, so a read that keeps failing is not logged on every poll. */
	private readFailures = new Map<string, { message: string; at: number }>()

	/**
	 * A catch for a read that is allowed to fail: it logs the error, and the read answers nothing. The
	 * same failure of the same read is logged again only after a minute.
	 */
	private readFailed(what: string): (error: unknown) => undefined {
		return (error) => {
			const message = error instanceof Error ? error.message : String(error)
			const last = this.readFailures.get(what)
			if (!last || last.message !== message || Date.now() - last.at >= 60_000) {
				this.readFailures.set(what, { message, at: Date.now() })
				Logger.warn(`Remote control could not read ${what}: ${message}`)
			}
			return undefined
		}
	}

	/**
	 * Model limits and the all-chats cost change rarely; they are read at most every 30 seconds. The
	 * limits are kept for each mode, since each chat has its own mode and each mode its own model.
	 */
	private shared: {
		at: number
		limits: Partial<Record<"plan" | "act", { window: number; compactAt: number }>>
		allCost?: number
	} = { at: 0, limits: {} }

	private async sharedFigures(
		mode: "plan" | "act" | undefined,
	): Promise<{ limits?: { window: number; compactAt: number }; allCost?: number }> {
		const key = mode ?? "act"
		if (this.chatAccess && (Date.now() - this.shared.at > 30_000 || !(key in this.shared.limits))) {
			const fresh = Date.now() - this.shared.at > 30_000
			const [limits, allCost] = await Promise.all([
				this.chatAccess.contextLimits(mode).catch(this.readFailed("the model limits")),
				fresh
					? this.chatAccess.allChatsCost().catch(this.readFailed("the all-chats cost"))
					: Promise.resolve(this.shared.allCost),
			])
			this.shared = {
				at: fresh ? Date.now() : this.shared.at,
				limits: { ...(fresh ? {} : this.shared.limits), ...(limits ? { [key]: limits } : {}) },
				allCost,
			}
		}
		return { limits: this.shared.limits[key], allCost: this.shared.allCost }
	}

	/**
	 * What the page shows about a chat beyond its messages: context, usage, running commands, and the
	 * chat's mode. `chatId` is absent for a new chat not started yet, which has the new-chat mode.
	 */
	/**
	 * The chat's mode to send: the one just read, or the last one read when the read fails. `held` when the
	 * read failed and none was ever read, so the caller sends nothing yet. A chat access with no mode at all
	 * sends none and holds nothing.
	 */
	private async readChatMode(chatId?: string): Promise<{ chatMode?: RemoteChatMode; held: boolean }> {
		const access = this.chatAccess
		if (!access?.chatMode) {
			return { held: false }
		}
		const key = chatId ?? ""
		const read = await access.chatMode(chatId).catch(this.readFailed("the chat's mode"))
		if (read) {
			this.lastChatModes.set(key, read)
			return { chatMode: read, held: false }
		}
		const last = this.lastChatModes.get(key)
		return last ? { chatMode: last, held: false } : { held: true }
	}

	/** What goes beside a chat's messages; nothing while the chat's mode is held (see `readChatMode`). */
	private async meta(view: NonNullable<Awaited<ReturnType<RemoteChatAccess["view"]>>>, suggestion: string, chatId?: string) {
		const { chatMode, held } = await this.readChatMode(chatId)
		if (held) {
			return undefined
		}
		if (chatMode) {
			// Logged when the mode, preset or effort sent with this chat's copy is not the one sent last.
			const key = chatId ?? ""
			const sent = `${chatMode.mode}, preset ${chatMode.preset}, effort ${chatMode.effort ?? "none"}`
			const before = this.modesSent.get(key)
			if (before !== sent) {
				this.modesSent.set(key, sent)
				Logger.debug(
					`Remote control is sending ${chatId ? `chat ${chatId}` : "a new chat"} with mode ${sent}${before ? ` (was ${before})` : ""}`,
				)
			}
		}
		const figures = await this.sharedFigures(chatMode?.mode)
		// A chat on its own profile has its own model's window and its own profile's image limits.
		const own =
			chatId && chatMode && this.chatAccess?.chatProfileFigures
				? await this.chatAccess
						.chatProfileFigures(chatId, chatMode.mode)
						.catch(this.readFailed("the chat's profile figures"))
				: undefined
		const images = own?.images ?? (await this.chatAccess?.imageLimits().catch(this.readFailed("the image limits")))
		const limits = own?.limits ?? figures.limits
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
			context: { used: view.contextUsed, window: limits?.window ?? 0, compactAt: limits?.compactAt ?? 0 },
			usage: view.usage,
			allChatsCost: figures.allCost ?? 0,
			running: view.running,
			isActive: view.isActive,
			...(chatMode ? { chatMode } : {}),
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

	/** The extension hands over where this window keeps "Let your phone start new chats here". */
	setNewChatsAllowedStore(store: { get: () => boolean | undefined; set: (allowed: boolean) => void }): void {
		this.newChatsAllowedStore = store
	}

	/** Whether a paired device may start a new chat in this window: true unless the window's choice says not. */
	private newChatsAllowed(): boolean {
		return this.newChatsAllowedStore?.get() !== false
	}

	/**
	 * Lets a paired device start new chats in this window, or stops it. Stopping removes the window from the
	 * relay's list at once; a request already made for it is ignored.
	 */
	async setNewChatsAllowed(allowed: boolean): Promise<RemoteControlStatus> {
		this.newChatsAllowedStore?.set(allowed)
		this.relay?.setNewChatsAllowed(allowed)
		this.emit()
		return this.status()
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
		const state = this.state()
		return {
			state,
			enabled: this.enabled,
			// The hub's address, from when Remote Control started one; it starts none now.
			url: "",
			error: state === "failed" ? (this.relayStatus?.error ?? "") : "",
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
			relayNotes: this.relayStatus?.notes ?? "",
			newChatsAllowed: this.newChatsAllowed(),
		}
	}

	/**
	 * What the mode shows: off; on with no relay set up (not connected: there is nothing to connect to);
	 * or the relay link's own state.
	 */
	private state(): RemoteControlState {
		if (!this.enabled) {
			return "disconnected"
		}
		// A link that has reported connected is shown connected, even while its start is still finishing.
		if (this.starting && this.relayStatus?.state !== "connected") {
			return "connecting"
		}
		switch (this.relayStatus?.state) {
			case "connected":
				return "connected"
			case "failed":
				return "failed"
			case "connecting":
			case "idle":
				return "connecting"
			default:
				return "disconnected"
		}
	}

	/** Loads the stored choice and opens the relay link when the mode was left on. Runs once per process. */
	async ensureRestored(): Promise<RemoteControlStatus> {
		if (this.restored) {
			return this.status()
		}
		this.restored = true
		// Held as the request in flight, so a toggle during a restore joins it rather than racing it.
		this.inFlight = this.restore().finally(() => {
			this.inFlight = undefined
		})
		this.followTimer = setInterval(() => void this.followStored(), this.followStoredMs)
		this.followTimer.unref?.()
		return this.inFlight
	}

	async restore(): Promise<RemoteControlStatus> {
		this.enabled = readRemoteControlEnabledGlobally()
		if (!this.enabled) {
			return this.status()
		}
		return this.start()
	}

	async toggle(): Promise<RemoteControlStatus> {
		return this.setEnabled(!this.enabled)
	}

	async setEnabled(enabled: boolean): Promise<RemoteControlStatus> {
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

	/**
	 * The choice and the relay settings are stored once for the computer, and every window runs its own
	 * link. A window reads them here to follow a change made in another window.
	 */
	private async followStored(): Promise<void> {
		if (this.inFlight) {
			return
		}
		try {
			const enabled = readRemoteControlEnabledGlobally()
			if (enabled !== this.enabled) {
				Logger.info(`Remote Control was turned ${enabled ? "on" : "off"} in another window; this window follows`)
				this.enabled = enabled
				this.inFlight = (enabled ? this.start() : this.stop()).finally(() => {
					this.inFlight = undefined
				})
				await this.inFlight
				this.emit()
				return
			}
			if (enabled && relaySettingsKey(readRelaySettingsGlobally()) !== this.linkSettings) {
				Logger.info("The relay settings were changed in another window; this window opens its link again on them")
				await this.applyRelaySettings()
				this.emit()
			}
		} catch (error) {
			Logger.error(
				`Remote Control could not follow the stored settings: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}

	private async start(): Promise<RemoteControlStatus> {
		this.starting = true
		this.emit()
		try {
			await this.startRelay()
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error)
			Logger.error(`Remote Control could not open its relay link: ${reason}`)
			this.relay?.stop()
			this.relay = undefined
			this.relayStatus = failedRelayStatus(readRelaySettingsGlobally().url, reason)
		} finally {
			this.starting = false
		}
		return this.status()
	}

	private async stop(): Promise<RemoteControlStatus> {
		this.stopRelay()
		return this.status()
	}

	/**
	 * One of a chat's events, for paired devices: added to the relay's notices list when the chat is
	 * shared and this window answers for it, so a page open on any chat can alert for it. The event and
	 * the chat's name only, never its content.
	 */
	async postNotice(chatId: string, event: string, name: string): Promise<void> {
		if (!this.relay?.holds(chatId)) {
			return
		}
		await this.relay.postNotice(chatId, name, event)
	}

	/**
	 * A chat was opened or resumed in this window: this window answers for it from now on. Claimed once,
	 * at that moment, not for as long as the chat stays open, so two windows showing the same chat do not
	 * take it from each other on every poll. With no link yet, it is claimed when one starts.
	 */
	async chatOpened(chatId: string): Promise<void> {
		if (!this.relay) {
			this.openedBeforeLink.add(chatId)
			return
		}
		await this.relay.claimChat(chatId).catch(this.readFailed("a chat's place on the relay"))
	}

	/**
	 * Open the outbound link to the relay the user configured. Absent settings mean no link at all: the
	 * mode is on with nothing to connect to, and the popover asks for the relay to be set up.
	 */
	private async startRelay(): Promise<void> {
		const settings = readRelaySettingsGlobally()
		this.linkSettings = relaySettingsKey(settings)
		if (!settings.url || !settings.key) {
			this.relay = undefined
			this.relayStatus = undefined
			return
		}
		const { error } = validateRelayUrl(settings.url)
		if (error) {
			Logger.error(`Remote Control did not open its relay link: ${error}`)
			this.relayStatus = failedRelayStatus(settings.url, error, settings.pollIntervalMs)
			this.emit()
			return
		}
		// The name and icon this computer is shown under on the Remote Control page: the ones set in the
		// relay settings, or else what the computer reports about itself (detected once, then kept).
		const generation = ++this.relayGeneration
		const computer = computerShown(settings, await detectedComputer())
		if (generation !== this.relayGeneration) {
			return
		}
		const link = new RelayLink({
			url: settings.url,
			key: settings.key,
			extensionVersion: ExtensionRegistryInfo.version,
			autoUpdate: settings.autoUpdate,
			pollIntervalMs: settings.pollIntervalMs,
			windowId: this.windowId,
			computer,
			folder: this.chatAccess?.folder?.() ?? "",
			pushKeys: () => relayPushKeys(),
			newChatsAllowed: this.newChatsAllowed(),
			onNewChatRequest: (requestId, from) => this.queueNewChat(requestId, from),
			onChatEvent: (chatId, event, queue) => this.queueInbound(chatId, event, queue),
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
		// A start that was stopped while it waited (a dispose, new relay settings, a new key) goes no
		// further: a newer start, or none, owns the link and what the panel shows.
		const stopped = () => generation !== this.relayGeneration
		// The chats opened in this window while it had no link are this window's: claimed once, here.
		for (const chatId of this.openedBeforeLink) {
			await link.claimChat(chatId)
		}
		if (stopped()) {
			return
		}
		this.openedBeforeLink.clear()
		await link.setSharedChats(await this.sharedChatList())
		if (stopped()) {
			return
		}
		await link.start()
		if (stopped()) {
			return
		}
		this.startPump()
		const dataDir = await link.dataLocation().catch(() => "")
		if (stopped()) {
			return
		}
		this.relayDataDir = dataDir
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

	/** The person cleared the popover's notes (a wrong pair code, a removed device); they go until something new happens. */
	clearRelayNotes(): RemoteControlStatus {
		this.relay?.clearNotes()
		this.emit()
		return this.status()
	}

	/** The popup was closed or acted on: it does not open again on this connection. */
	dismissRelayNotice(): RemoteControlStatus {
		this.relayNoticePopupTitle = ""
		this.emit()
		return this.status()
	}

	private stopRelay(): void {
		this.relayGeneration++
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
			// The name alone: reading every shared chat's messages here took about 100 ms a chat, and this
			// runs on every share, unshare and rename, and every 5 seconds.
			// A chat is claimed when it is shared from this window or opened in it (`chatOpened`), never here:
			// this runs every 5 seconds, and a claim repeated for as long as a chat stays open would have two
			// windows showing the same chat take it from each other on every poll.
			const named = await this.chatAccess?.name(chatId).catch(this.readFailed("a chat's name"))
			list.push({ id: chatId, name: named?.title || "Untitled chat" })
		}
		// The new chats asked for from the page, under their requests' ids, until their places are dropped.
		for (const chatId of this.newChats.keys()) {
			await this.relay?.claimChat(chatId)
			list.push({ id: chatId, name: NEW_CHAT_NAME })
		}
		return list
	}

	/**
	 * New chats asked for from the page, by request id: kept from the moment the window opens the chat's
	 * empty tab, through its first message (`startedAs`, the session that message started), until its
	 * place on the relay is dropped.
	 */
	private newChats = new Map<string, { startedAs?: string; dropTimer?: NodeJS.Timeout }>()

	private queueNewChat(requestId: string, from: string): void {
		if (from && this.relay?.deviceHeld(from)) {
			Logger.warn(`Remote control left the new chat request ${requestId} untaken: device ${from} has not shown its key`)
			return
		}
		this.inbound = this.inbound
			.then(() => this.openNewChat(requestId, from))
			.catch((error) => {
				Logger.error(`Remote control could not open the new chat asked for (${requestId}): ${String(error)}`)
			})
	}

	/**
	 * A new chat asked for from the page: an empty tab opened in front in this window, and a
	 * place on the relay under the request's id, marked as waiting for its first message, which the page
	 * opens. A request already taken, or of the wrong form, is ignored.
	 */
	private async openNewChat(requestId: string, from: string): Promise<void> {
		if (
			!this.newChatsAllowed() ||
			!NEW_CHAT_ID.test(requestId) ||
			this.newChats.has(requestId) ||
			!this.chatAccess?.openNewChat ||
			!this.relay
		) {
			return
		}
		Logger.record(`Remote control: new chat ${requestId} asked for by ${await this.senderLabel(from)}`)
		await this.chatAccess.openNewChat(requestId)
		const dropTimer = setTimeout(() => void this.dropNewChat(requestId), NEW_CHAT_WAIT_MS)
		dropTimer.unref?.()
		this.newChats.set(requestId, { dropTimer })
		await this.relay.setChatPending(requestId, true)
		await this.relay.setSharedChats(await this.sharedChatList())
	}

	/** Drops a new chat's place on the relay and the tab kept for it; the tab itself stays as it is. */
	private async dropNewChat(chatId: string): Promise<void> {
		const entry = this.newChats.get(chatId)
		if (!entry) {
			return
		}
		if (entry.dropTimer) {
			clearTimeout(entry.dropTimer)
		}
		this.newChats.delete(chatId)
		this.chatAccess?.forgetNewChat?.(chatId)
		this.images.forEach((kept, imageId) => {
			if (kept.chatId === chatId) {
				this.images.delete(imageId)
			}
		})
		await this.relay?.setSharedChats(await this.sharedChatList())
	}

	/**
	 * What a page sends a new chat before its first message. Asked for whole, it is sent an empty chat with
	 * the composer's limits; its images are kept; its first message starts the chat in the tab, shares that
	 * chat, and tells the page to move to it. Once started, anything the page sends here is answered with
	 * where the chat now is. A choice of auto-approve applies to every chat, as from any chat.
	 */
	private async handleNewChatEvent(chatId: string, event: RelayEvent): Promise<void> {
		const entry = this.newChats.get(chatId)
		const relay = this.relay
		if (!entry || !relay || !this.chatAccess) {
			return
		}
		const payload = (event.payload ?? {}) as {
			text?: unknown
			imageIds?: unknown
			imageId?: unknown
			mime?: unknown
			data?: unknown
			requestId?: unknown
			action?: unknown
			enabled?: unknown
			preset?: unknown
			effort?: unknown
		}
		const moved = (to: string) => relay.post(chatId, [{ kind: "moved", payload: { to }, sentAt: Date.now() }])
		if (event.kind === "image") {
			this.keepImage(chatId, payload.imageId, payload.mime, payload.data)
			return
		}
		if (entry.startedAs) {
			await moved(entry.startedAs)
			return
		}
		if (event.kind === "sync") {
			const requestId = typeof payload.requestId === "string" && REQUEST_ID.test(payload.requestId) ? payload.requestId : ""
			const to = typeof event.from === "string" && event.from && requestId ? { to: event.from } : {}
			const autoApprove = await this.chatAccess.getAutoApprove().catch(this.readFailed("the auto-approve settings"))
			const meta = await this.meta(
				{
					messages: [],
					working: false,
					title: NEW_CHAT_NAME,
					workspace: this.chatAccess.folder?.() ?? "",
					contextUsed: 0,
					usage: { tokensIn: 0, tokensOut: 0, cacheWrites: 0, cacheReads: 0, cost: 0 },
					running: false,
					isActive: false,
				},
				"",
			)
			if (!meta) {
				// The mode a new chat starts with could not be read and never was: answered at the next check.
				this.heldNewChatSyncs.set(chatId, event)
				return
			}
			await relay.post(chatId, [
				{
					kind: "snapshot",
					payload: {
						messages: [],
						working: false,
						autoApprove,
						title: NEW_CHAT_NAME,
						workspace: this.chatAccess.folder?.() ?? "",
						meta,
						stamp: this.stampFor(chatId),
						label: relay.currentDisplayLabel,
						...(requestId ? { more: false, for: requestId } : {}),
					},
					sentAt: Date.now(),
					...to,
				},
			])
			return
		}
		// Cline Cubed: a chat not started yet has no mode of its own; these set the mode it will start with.
		if (event.kind === "autoApprove" && typeof payload.action === "string" && typeof payload.enabled === "boolean") {
			await this.chatAccess.setAutoApprove(undefined, payload.action, payload.enabled)
			return
		}
		if (event.kind === "mode" && typeof payload.preset === "string") {
			await this.chatAccess.setChatPreset?.(undefined, payload.preset)
			return
		}
		if (event.kind === "effort" && typeof payload.effort === "string") {
			await this.chatAccess.setChatEffort?.(undefined, payload.effort)
			return
		}
		if (event.kind === "stopSharing") {
			await this.dropNewChat(chatId)
			return
		}
		if (event.kind !== "message" || !this.chatAccess.startNewChat) {
			return
		}
		const text = typeof payload.text === "string" ? payload.text : ""
		const imageIds = Array.isArray(payload.imageIds) ? payload.imageIds : []
		if (!text.trim() && imageIds.length === 0) {
			return
		}
		Logger.record(`Remote control: the first message of new chat ${chatId} from ${await this.senderLabel(event.from)}`)
		const images = await this.takeImages(chatId, imageIds)
		if (!images) {
			return
		}
		const started = await this.chatAccess.startNewChat(chatId, text, images)
		if (!started.sessionId) {
			const reason = started.refusal || "VS Code could not start the chat."
			Logger.warn(`Remote control did not start the new chat ${chatId}: ${reason}`)
			await relay.post(chatId, [
				{ kind: "notice", payload: { text: `Your message was not sent: ${reason}` }, sentAt: Date.now() },
			])
			return
		}
		entry.startedAs = started.sessionId
		if (entry.dropTimer) {
			clearTimeout(entry.dropTimer)
		}
		await relay.setChatPending(chatId, false)
		await this.setChatShared(started.sessionId, true)
		await moved(started.sessionId)
		entry.dropTimer = setTimeout(() => void this.dropNewChat(chatId), NEW_CHAT_KEEP_MS)
		entry.dropTimer.unref?.()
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
		this.heldWholes.delete(chatId)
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

	/** How the log names the device an event came from. */
	private async senderLabel(deviceId: unknown): Promise<string> {
		const name = typeof deviceId === "string" && deviceId ? await this.deviceName(deviceId) : ""
		return name ? `the device "${name}"` : "a device with no name"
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
			Logger.record("Relay key replaced; the earlier key no longer works")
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
	/** How many renames have come from the page; a names check that read across one drops what it read. */
	private renamesFromPage = 0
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
				// A rename from the page that lands while the names are read would be overwritten by the old
				// name read before it, so what was read is dropped and read again at the next check.
				const renames = this.renamesFromPage
				const names = await this.sharedChatList()
				if (renames === this.renamesFromPage) {
					await relay.setSharedChats(names)
				} else {
					this.namesCheckedAt = 0
				}
			}
			// A chat whose stamp is new (this link just started, or the chat was just shared) has it posted
			// to its queue once, with nothing of the chat beside it. A page still open on the chat reads
			// it, sees a stamp other than its own, and asks for the chat whole. A post the relay does not
			// take (the chat is not registered there yet) is tried again on the next check.
			for (const chatId of readRemoteSharedChatsGlobally()) {
				// Only the window that answers for a chat tells its queue a stamp.
				if (!relay.holds(chatId)) {
					continue
				}
				const stamp = this.stampFor(chatId)
				if (this.stampsPosted.get(chatId) !== stamp) {
					// The chat's mode goes with it, so a page takes it as this build's (see `readChatMode`).
					const { chatMode, held } = await this.readChatMode(chatId)
					if (held) {
						continue
					}
					const payload = { stamp, ...(chatMode ? { chatMode } : {}) }
					if (await relay.post(chatId, [{ kind: "stamp", payload, sentAt: Date.now() }])) {
						this.stampsPosted.set(chatId, stamp)
					}
				}
			}
			// What was held for want of a mode is tried again.
			for (const [chatId, request] of [...this.heldWholes]) {
				await this.sendSnapshot(chatId, request)
			}
			for (const [chatId, event] of [...this.heldNewChatSyncs]) {
				this.heldNewChatSyncs.delete(chatId)
				await this.handleNewChatEvent(chatId, event)
			}
			for (const [chatId, last] of this.sent) {
				// A window sends a chat only while it answers it. One it no longer holds (another window took
				// it) is forgotten, and the chat's queue is told once, so a page that was taking this window's
				// copies asks for the chat whole from whichever window answers it now.
				if (!relay.holds(chatId)) {
					const told = await relay.post(chatId, [{ kind: "letGo", payload: {}, sentAt: Date.now() }])
					if (told || !readRemoteSharedChatsGlobally().includes(chatId)) {
						this.forgetSent(chatId)
					}
					continue
				}
				// Cline Cubed: each chat has its own auto-approve options.
				const autoApprove = await this.chatAccess
					.getAutoApprove(chatId)
					.catch(this.readFailed("the auto-approve settings"))
				const autoKey = JSON.stringify(autoApprove ?? {})
				const stamp = this.stampFor(chatId)
				const view = await this.chatAccess.view(chatId).catch(this.readFailed("a chat's messages"))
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
				const meta = await this.meta(view, page.suggestion, chatId)
				if (!meta) {
					continue
				}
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
						payload: {
							title: view.title,
							workspace: view.workspace,
							stamp,
							...(meta.chatMode ? { chatMode: meta.chatMode } : {}),
						},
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
		// A whole chat goes only from the window that answers the chat.
		if (!this.relay?.holds(chatId)) {
			this.heldWholes.delete(chatId)
			return
		}
		const view = await this.chatAccess?.view(chatId).catch(this.readFailed("a chat's messages"))
		if (!view || !this.relay) {
			return
		}
		const page = await this.forPage(view.messages)
		const all = messagesForPage(page.messages).map(toRemoteMessage)
		const tracked = all.slice(-SNAPSHOT_MESSAGE_LIMIT)
		const autoApprove = await this.chatAccess?.getAutoApprove(chatId).catch(this.readFailed("the auto-approve settings"))
		const meta = await this.meta(view, page.suggestion, chatId)
		if (!meta) {
			// The chat's mode could not be read and never was: the chat whole goes at the next check.
			this.heldWholes.set(chatId, request)
			return
		}
		this.heldWholes.delete(chatId)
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
		const view = await this.chatAccess?.view(chatId).catch(this.readFailed("a chat's messages"))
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

	/** Sets how the manager asks whether to put this build's chat display code back (tests). */
	setDisplayDowngradeAsker(ask: (message: string) => Promise<boolean>): void {
		this.askToPutDisplayBack = ask
	}

	/**
	 * A page reported the label of the code it runs. When the relay holds code older than this build's,
	 * which a computer on a build from before the relay kept the newest code can send, the person is asked
	 * once whether to put this build's code back.
	 */
	private async noticeDisplayDowngrade(event: RelayEvent): Promise<void> {
		const payload = event.payload as { label?: unknown } | undefined
		const relay = this.relay
		if (!relay || typeof payload?.label !== "string" || this.askingAboutDisplay) {
			return
		}
		this.askingAboutDisplay = true
		try {
			const held = await relay.olderDisplayOnRelay(payload.label)
			if (!held || this.displaysLeft.has(held)) {
				return
			}
			const put = await this.askToPutDisplayBack(
				`An older Cline Cubed (v${versionOf(held)}) on another computer replaced the relay's chat display code. Put this computer's newer code back?`,
			)
			if (put) {
				await relay.putDisplayBack()
			} else {
				this.displaysLeft.add(held)
			}
		} catch (error) {
			Logger.warn(`Remote control could not check the relay's chat display code: ${String(error)}`)
		} finally {
			this.askingAboutDisplay = false
		}
	}

	private queueInbound(chatId: string, event: RelayEvent, queue: "own" | "second" = "own"): void {
		Logger.debug(
			`Remote control received a ${event.kind} event for chat ${chatId}${inboundValue(event)}, from the chat's ${queue === "second" ? "second" : "own"} queue`,
		)
		// A device that paired itself and has not yet shown its key: nothing it sends is applied.
		if (typeof event.from === "string" && event.from && this.relay?.deviceHeld(event.from)) {
			Logger.warn(
				`Remote control left a ${event.kind} event for chat ${chatId} unapplied: device ${event.from} has not shown its key`,
			)
			return
		}
		if (event.kind === "sync") {
			void this.noticeDisplayDowngrade(event)
		}
		this.inbound = this.inbound
			.then(() => this.handleInbound(chatId, event))
			.catch((error) => {
				Logger.error(`Remote control could not apply a ${event.kind} event to chat ${chatId}: ${String(error)}`)
			})
	}

	private async handleInbound(chatId: string, event: RelayEvent): Promise<void> {
		if (this.newChats.has(chatId)) {
			await this.handleNewChatEvent(chatId, event)
			return
		}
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
			preset?: unknown
			effort?: unknown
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
				// The request reached this window, so this window answers the chat: its record is written
				// again naming it, which puts right a record that drifted to another window.
				await this.relay?.renewClaim(chatId)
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
					Logger.record(`Remote control: a message for chat ${chatId} from ${await this.senderLabel(event.from)}`)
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
				Logger.record(
					`Remote control: ${payload.approve === true ? "an Approve" : "a Deny"} for chat ${chatId} from ${await this.senderLabel(event.from)}`,
				)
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
				await this.chatAccess.setAutoApprove(chatId, payload.action, payload.enabled)
			} else if (event.kind === "mode" && typeof payload.preset === "string") {
				await this.chatAccess.setChatPreset?.(chatId, payload.preset)
			} else if (event.kind === "effort" && typeof payload.effort === "string") {
				await this.chatAccess.setChatEffort?.(chatId, payload.effort)
			} else if (event.kind === "compact") {
				const notice = await this.chatAccess.compact(chatId)
				if (notice) {
					await this.relay?.post(chatId, [{ kind: "notice", payload: { text: notice }, sentAt: Date.now() }])
				}
			} else if (event.kind === "stopSharing") {
				await this.setChatShared(chatId, false)
				return
			} else if (event.kind === "rename" && typeof payload.name === "string") {
				this.renamesFromPage++
				await this.chatAccess.rename(chatId, payload.name)
				// Counted again once applied: a names check that started while the rename was being applied
				// noted the count already raised and read the old name, so it is dropped as well.
				this.renamesFromPage++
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

	/** Re-open the link after the relay settings change. */
	async applyRelaySettings(): Promise<RemoteControlStatus> {
		this.stopRelay()
		if (this.enabled) {
			return this.start()
		}
		return this.status()
	}

	/**
	 * Stops this process's transport without touching the stored choice. The mode comes back on the next
	 * activation because the choice persists and the process does not — that is what surviving a window
	 * reload means.
	 */
	async dispose(): Promise<void> {
		if (this.followTimer) {
			clearInterval(this.followTimer)
			this.followTimer = undefined
		}
		await this.stop()
	}
}

export const remoteControlManager = new RemoteControlManager()
