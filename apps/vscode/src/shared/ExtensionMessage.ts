// type that represents json data that is sent from extension to webview, called ExtensionMessage and has 'type' enum which can be 'plusButtonClicked' or 'settingsButtonClicked' or 'hello'

import type { GeneratedMedia } from "@cline/shared"
import { WorkspaceRoot } from "@shared/multi-root/types"
import { RemoteConfigFields } from "@shared/storage/state-keys"
import type { Environment } from "../config"
import { AutoApprovalSettings } from "./AutoApprovalSettings"
import { ApiConfiguration } from "./api"
import { BrowserSettings } from "./BrowserSettings"
import { ClineFeatureSetting } from "./ClineFeatureSetting"
import type { ChatModeState } from "./chat-modes"
import { BannerCardData } from "./cline/banner"
import { ClineRulesToggles } from "./cline-rules"
import { HistoryItem } from "./HistoryItem"
import { McpDisplayMode } from "./McpDisplayMode"
import { ClineMessageModelInfo } from "./messages"
import type { ChatProfileView } from "./model-profiles"
import { OnboardingModelGroup } from "./proto/cline/state"
import { Mode, NewChatLocation } from "./storage/types"
import { TelemetrySetting } from "./TelemetrySetting"
import { UserInfo } from "./UserInfo"
// webview will hold state
export interface ExtensionMessage {
	/**
	 * Discriminator. The gRPC bridge always uses "grpc_response". Cline Cubed adds TARGETED
	 * host→webview messages (posted to ONE webview only, never broadcast):
	 * - "showNewChatHome" — this webview's session was EVICTED (it moved to another surface):
	 *   return to the New Chat home. Sent only by the eviction notifier — no button sends it.
	 * - "showOnboarding" — this webview shows the Get Started screen. Targeted rather than
	 *   global state, because global state reaches every open chat by definition.
	 * - "bindTaskToSurface" — this webview adopts `sessionId`. Sent when a sidebar is opened to
	 *   show an existing chat picked from the chats list (the sidebar reveal path carries no task
	 *   id of its own, so the binding is delivered here).
	 * - "openChats" — the chats list's live picture of which chat is open in which surface.
	 */
	type: "grpc_response" | "showNewChatHome" | "showOnboarding" | "bindTaskToSurface" | "openChats" | "showListPanel"
	grpc_response?: GrpcResponse
	/** Session carried by "bindTaskToSurface". */
	sessionId?: string
	/** Open chats carried by "openChats": the session in each surface, with a human location. */
	openChats?: Array<{ sessionId: string; location: string }>
	/** Which view the chats panel should show over its list, from its own title buttons. */
	listPanel?: "marketplace" | "account" | "settings"
}

export type GrpcResponse = {
	message?: any // JSON serialized protobuf message
	request_id: string // Same ID as the request
	error?: string // Optional error message
	is_streaming?: boolean // Whether this is part of a streaming response
	sequence_number?: number // For ordering chunks in streaming responses
}

export type Platform = "aix" | "darwin" | "freebsd" | "linux" | "openbsd" | "sunos" | "win32" | "unknown"

export const DEFAULT_PLATFORM = "unknown"

export const COMMAND_CANCEL_TOKEN = "__cline_command_cancel__"
/** Cline Cubed: starts a relay error when the relay gave no answer at all (refused, no route, name not
 *  found); the system's own text follows it. The popover shows its own sentence for this case. */
export const RELAY_UNREACHABLE_PREFIX = "relay_unreachable: "
/** Cline Cubed: the remote-control mode as the host last confirmed it. Pushed with every state
 *  snapshot so a surface's badge is the host's truth rather than whatever that surface last asked
 *  for. `state` and `enabled` can legitimately differ: the mode can be on with the transport failed. */
export interface RemoteControlSnapshot {
	state: "disconnected" | "connecting" | "connected" | "failed"
	enabled: boolean
	url: string
	error: string
	relayState: string
	relayError: string
	relayHost: string
	/** Session ids of the chats shared with paired devices. */
	sharedChats: string[]
	/** The relay's own address, where a paired device uses its chats; empty with no relay. */
	relayPageUrl: string
	/** Where the relay keeps its data on the server; empty when the relay is not connected. */
	relayDataDir: string
	/** Something about the relay worth saying while it works, such as being out of date; empty for nothing. */
	relayNotice: string
	/** A relay notice waiting to be shown as a popup, titled "Cline Cubed - Remote Control Relay - …"; empty when none waits. */
	relayNoticePopupTitle: string
	/** update-needed | behind | update-failed | newer-base; empty with no notice. */
	relayNoticeKind: string
	/** The Cline Cubed version that wrote the relay's index.php; empty until known. */
	relayInstalledVersion: string
	/** The version of the chat display code the relay serves; empty until known. */
	relayDisplayVersion: string
	/** sent (auto-updated by Cline Cubed) | built-in (from the installed base); empty until known. */
	relayDisplaySource: string
	/** What the relay's own self-check found, in plain words; empty when there is nothing to say. */
	relayCheck: string
	/** Notes kept until the person clears them: a wrong pair code, a device removed because nobody paired it by hand; empty for none. */
	relayNotes: string
	/** Whether a paired device may start a new chat in this window; it lists itself on the relay only then. */
	newChatsAllowed: boolean
}

/** Cline Cubed: where the user installed their relay. The credential itself is never included — the
 *  webview gets a masked tail and a presence flag, and the value stays in the host's settings file. */
export interface RelaySettingsSnapshot {
	url: string
	hasKey: boolean
	keyMasked: string
	pollIntervalMs: number
	/** "Keep the relay up to date automatically". */
	autoUpdate: boolean
	/** "Name shown on Remote Control"; empty means the computer's own name. */
	computerName: string
	/** "auto", "laptop", "desktop" or "server". */
	computerIcon: string
	/** The computer's own name, shown greyed in the empty name box. */
	computerNameDetected: string
	/** What "auto" resolves to: laptop, desktop, server, vm or unknown. */
	computerKindDetected: string
	error: string
}

export interface ExtensionState {
	isNewUser: boolean
	welcomeViewCompleted: boolean
	/** Cline Cubed: the "Cline Cubed: Get Started" re-view flag — shows the onboarding page
	 * WITHOUT lying about welcomeViewCompleted. Dismissed/completed clears it. */
	clineCubedShowOnboarding: boolean
	onboardingModels: OnboardingModelGroup | undefined
	apiConfiguration?: ApiConfiguration
	autoApprovalSettings: AutoApprovalSettings
	browserSettings: BrowserSettings
	remoteBrowserHost?: string
	preferredLanguage?: string
	/** Cline Cubed: where a new chat session opens ("secondarySidebar" | "editor"). */
	newChatLocation?: NewChatLocation
	/**
	 * Cline Cubed: Plan or Act for the chat this snapshot is for — each chat has its own, and so do
	 * its five auto-approve options in `autoApprovalSettings`. With no chat, the new-chat mode.
	 */
	mode: Mode
	/** Cline Cubed: the mode a new chat starts with — the one most recently chosen in any chat. */
	chatModeDefault?: ChatModeState
	/**
	 * Cline Cubed: the own profile of the chat this snapshot is for, in the chat's current mode: its
	 * name, model and effort. Absent for a chat that follows the default, and when there is no chat.
	 */
	chatProfile?: ChatProfileView
	clineMessages: ClineMessage[]
	/** Cline Cubed: set on a snapshot for a chat whose conversation is being LOADED (a restore
	 *  after reload, or a slow open from History). Such a snapshot OMITS the conversation
	 *  fields and carries the chat's identity, and the surface shows the chat's name with a
	 *  loading indication — never the Home screen. See shared/conversation-snapshot.ts. */
	conversationLoading?: boolean
	checkpointRestoreInput?: {
		text: string
		images?: string[]
		files?: string[]
		sessionId: string
	}
	/**
	 * The single authoritative UI mode for the current turn, owned by the extension. The webview
	 * renders the footer/buttons/thinking indicator from this, NOT from the tail of clineMessages.
	 * Optional for classic/legacy (absent => webview falls back to legacy tail heuristics).
	 */
	turnState?: TurnState
	/** Cline Cubed: the remote-control mode, present in every snapshot the extension posts. */
	remoteControl?: RemoteControlSnapshot
	/** Cline Cubed: the relay configuration, present in every snapshot the extension posts. */
	relaySettings?: RelaySettingsSnapshot
	/**
	 * Cline Cubed: the share of a model's context window at which automatic compaction fires, from
	 * the SDK's `resolveCompactionTriggerTokens` (0.81 today). The chat header's context meter marks
	 * it; the Remote Control page's `compactAt` comes from the same function.
	 */
	compactionTriggerRatio?: number
	/**
	 * Follow-up prompts submitted while the active agent turn is still running.
	 * These are owned by the SDK pending-prompt queue and are sent after the
	 * current turn reaches a safe continuation point.
	 */
	queuedPrompts?: QueuedPrompt[]
	/**
	 * Monotonic version of this state snapshot. The webview applies a snapshot only if its
	 * stateVersion is newer than the last applied, so stale/out-of-order state pushes are
	 * ignored. Stamped by the extension. Optional for classic/legacy.
	 */
	stateVersion?: number
	/**
	 * Conversation/replica fence for this snapshot (see ClineMessage.epoch). A snapshot with a
	 * newer epoch replaces the webview transcript; an older one is dropped; an equal one merges.
	 * Optional for classic/legacy.
	 */
	epoch?: number
	currentTaskItem?: HistoryItem
	/** Cline Cubed: the controller's LIVE task/session id when a task is active. Always
	 *  present in a broadcast for an active task (unlike `currentTaskItem`, which lags until
	 *  the task lands in the persisted taskHistory file). Undefined when no task is active. */
	activeTaskId?: string
	/** Cline Cubed: the active chat's own name, when it has been renamed. Undefined means the chat
	 *  has never been renamed and shows its first prompt instead. Broadcast alongside
	 *  `activeTaskId` for the same reason: `currentTaskItem` is undefined for a new/streaming task. */
	activeTaskTitle?: string
	mcpMarketplaceEnabled?: boolean
	mcpDisplayMode: McpDisplayMode
	planActSeparateModelsSetting: boolean
	enableCheckpointsSetting?: boolean
	/** Cline Cubed: gate the image-bridge debug log lines in the output channel. */
	debugLoggingEnabled?: boolean
	/** Cline Cubed: name a new chat from its first prompt. Default on; absent means on. */
	autoNameChats?: boolean
	/** Cline Cubed: suggest a one-line consent reply in the chat input, accepted with Tab. */
	consentSuggestionEnabled?: boolean
	/**
	 * Cline Cubed: image limits in megabytes, which model describes images first, and whether
	 * earlier images go as pictures or as descriptions.
	 */
	imagesTotalLimitMb?: number
	imagesPerImageLimitMb?: number
	imagesPerImageDecodedLimitMb?: number
	imageDescriber?: "imageModeFirst" | "mainModelFirst"
	earlierImages?: "pictures" | "descriptions"
	/** Cline Cubed: how a command row shows: Folded (the default), Preview or Full. */
	commandRows?: "folded" | "preview" | "full"
	/** Cline Cubed: the popup shown after posts are copied as text is turned off. */
	copiedAsTextToastHidden?: boolean
	/**
	 * Cline Cubed: the retained image-bridge interception runs, oldest first — each run's lines and
	 * when it started.
	 *
	 * Grouped BY RUN, not "the last few lines": a panel is attached to one message, and a message
	 * created BEFORE a run began cannot own that run's lines. That comparison is what lets a panel
	 * show one message's calls and no other's.
	 *
	 * SEVERAL runs rather than only the newest, because a run begins on every send: a message keeps
	 * its own calls available to it after later messages have been sent.
	 */
	imageBridgeDebug?: {
		submission: number
		sessionId?: string
		startedAt: number
		lines: { ts: number; line: string; failed: boolean }[]
		lastFailed: boolean
	}[]
	platform: Platform
	environment?: Environment
	shouldShowAnnouncement: boolean
	taskHistory: HistoryItem[]
	telemetrySetting: TelemetrySetting
	shellIntegrationTimeout: number
	terminalReuseEnabled?: boolean
	defaultTerminalProfile?: string
	vscodeTerminalExecutionMode: string
	backgroundCommandRunning?: boolean
	backgroundCommandTaskId?: string
	/**
	 * True while a foreground (VS Code terminal) command is awaited by a
	 * run_commands tool call. Drives the "Proceed While Running" button.
	 */
	foregroundCommandRunning?: boolean
	lastCompletedCommandTs?: number
	userInfo?: UserInfo
	version: string
	/**
	 * Which rollout bundle this build is ("legacy" or "next"). Only present for
	 * bundles built by the combined rollout workflow; undefined for ordinary builds.
	 */
	extensionVariant?: "legacy" | "next"
	distinctId: string
	globalClineRulesToggles: ClineRulesToggles
	localClineRulesToggles: ClineRulesToggles
	localWorkflowToggles: ClineRulesToggles
	globalWorkflowToggles: ClineRulesToggles
	localCursorRulesToggles: ClineRulesToggles
	localWindsurfRulesToggles: ClineRulesToggles
	remoteRulesToggles?: ClineRulesToggles
	remoteWorkflowToggles?: ClineRulesToggles
	localAgentsRulesToggles: ClineRulesToggles
	mcpResponsesCollapsed?: boolean
	useAutoCondense?: boolean
	compactionStrategy?: string
	webSearchEnabled?: boolean
	subagentsEnabled?: boolean
	worktreesEnabled?: ClineFeatureSetting
	favoritedModelIds: string[]
	// NEW: Add workspace information
	workspaceRoots: WorkspaceRoot[]
	primaryRootIndex: number
	isMultiRootWorkspace: boolean
	multiRootSetting: ClineFeatureSetting
	lastDismissedInfoBannerVersion: number
	lastDismissedModelBannerVersion: number
	lastDismissedCliBannerVersion: number
	dismissedBanners?: Array<{ bannerId: string; dismissedAt: number }>
	hooksEnabled?: boolean
	remoteConfigSettings?: Partial<RemoteConfigFields>
	remoteConfigRevision?: number
	globalSkillsToggles?: Record<string, boolean>
	localSkillsToggles?: Record<string, boolean>
	backgroundEditEnabled?: boolean
	optOutOfRemoteConfig?: boolean
	remoteConfigAvailable?: boolean
	showFeatureTips?: boolean
	banners?: BannerCardData[]
	welcomeBanners?: BannerCardData[]
	/**
	 * Cline Cubed: the What's New notes for the running version — the fork's CHANGELOG entry,
	 * shipped in the package as `whats-new.md` by `scripts/changelog-into-package.mjs`. Markdown.
	 * Empty when the file is absent (a development host that was never packaged).
	 */
	whatsNewNotes?: string
	openAiCodexIsAuthenticated?: boolean
}

/**
 * The authoritative UI mode for the current agent turn, owned by the extension. The webview reads
 * this instead of inferring mode from the tail of clineMessages.
 */
export type TurnPhase =
	| "idle" // no active turn; input enabled, no buttons
	| "streaming" // model producing content / tool running; Thinking + Cancel
	| "awaiting_approval" // a tool/command/mcp/subagent approval is pending
	| "awaiting_followup" // ask_question / plan_mode_respond / done-without-completion
	| "completed" // attempt_completion done; Start New Task
	| "error" // api_req_failed / fatal; Retry / recovery
	| "resumable" // task cancelled / interrupted; Resume Task

export interface TurnState {
	phase: TurnPhase
	/** ts of the ClineMessage this phase is "about" (e.g. the pending approval/ask). */
	anchorTs?: number
	/** Monotonic; the webview keeps the highest-seq TurnState and ignores older ones. */
	seq: number
}

export interface QueuedPrompt {
	id: string
	prompt: string
	delivery: "queue" | "steer"
	attachmentCount: number
}

export interface ClineMessage {
	ts: number
	type: "ask" | "say"
	ask?: ClineAsk
	say?: ClineSay
	text?: string
	reasoning?: string
	images?: string[]
	media?: GeneratedMedia[]
	files?: string[]
	partial?: boolean
	/**
	 * Freshness counter for convergent-replica merging on the webview side. Monotonically
	 * increasing per process; a higher `seq` means a newer copy of the SAME `ts` (identity).
	 * Stamped by the extension as the message flows to the webview. Optional for classic/legacy.
	 */
	seq?: number
	/**
	 * Conversation/replica fence. Messages from an older epoch (a previous task or a previous
	 * render of the same task) are dropped by the webview. Stamped by the extension. Optional
	 * for classic/legacy.
	 */
	epoch?: number
	commandCompleted?: boolean
	lastCheckpointHash?: string
	isCheckpointCheckedOut?: boolean
	isOperationOutsideWorkspace?: boolean
	/**
	 * Real wall-clock creation time (Unix ms), stamped ONCE when the message is
	 * born. Deliberately separate from `ts`, which is the monotonic identity/
	 * merge key (see message-id-minter.ts) and is NOT a clock. Undefined when
	 * unstamped (classic/legacy or history-loaded messages).
	 */
	createdAt?: number
	/**
	 * Cline Cubed: the paired device a Remote Control message was sent from, by the name the device
	 * gave when it paired; absent for a message typed in VS Code. Saved with the chat, as `createdAt` is.
	 */
	sentFrom?: string
	/**
	 * Cline Cubed: the model's plain-language line for a tool call, from the call's `description`
	 * (`call_summary` on an MCP call), shown in place of the row's fixed header. Absent when the
	 * model gave none.
	 */
	toolSummary?: string
	conversationHistoryIndex?: number
	conversationHistoryDeletedRange?: [number, number] // for when conversation history is truncated for API requests
	modelInfo?: ClineMessageModelInfo
}

export type ClineAsk =
	| "followup"
	| "plan_mode_respond"
	| "act_mode_respond"
	| "command"
	| "command_output"
	| "completion_result"
	| "tool"
	| "api_req_failed"
	| "resume_task"
	| "resume_completed_task"
	| "mistake_limit_reached"
	| "browser_action_launch"
	| "use_mcp_server"
	| "new_task"
	| "condense"
	| "summarize_task"
	| "report_bug"
	| "use_subagents"

export type ClineSay =
	| "task"
	| "error"
	| "api_req_started"
	| "api_req_finished"
	| "text"
	| "reasoning"
	| "completion_result"
	| "plan_completion_result" // turn-final plan-mode response inferred at turn end (SDK path)
	| "user_feedback"
	| "user_feedback_diff"
	| "command"
	| "command_output"
	| "tool"
	| "shell_integration_warning"
	| "shell_integration_warning_with_suggestion"
	| "browser_action_launch"
	| "browser_action"
	| "browser_action_result"
	| "mcp_server_request_started"
	| "mcp_server_response"
	| "mcp_notification"
	| "use_mcp_server"
	| "diff_error"
	| "deleted_api_reqs"
	| "clineignore_error"
	| "command_permission_denied"
	| "checkpoint_created"
	| "load_mcp_documentation"
	| "info" // Added for general informational messages like retry status
	| "task_progress"
	| "hook_status"
	| "hook_output_stream"
	| "subagent"
	| "use_subagents"
	| "subagent_usage"
	| "conditional_rules_applied"
	| "compaction" // context compaction progress/result divider
	| "consent_suggestion" // Cline Cubed: a suggested consent reply for the chat input; never shown as a row
	| "notice" // Cline Cubed: a quiet informational line, drawn in faint gray; never an alarm

export interface ClineSayTool {
	tool:
		| "editedExistingFile"
		| "newFileCreated"
		| "fileDeleted"
		| "readFile"
		| "listFilesTopLevel"
		| "listFilesRecursive"
		| "listCodeDefinitionNames"
		| "searchFiles"
		| "webFetch"
		| "webSearch"
		| "summarizeTask"
		| "useSkill"
	path?: string
	diff?: string
	content?: string
	regex?: string
	filePattern?: string
	operationIsLocatedInWorkspace?: boolean
	/** Starting line numbers in the original file where each SEARCH block matched */
	startLineNumbers?: number[]
	/** One-based inclusive line range requested by read_file; readLineEnd omitted = open-ended read (for UI summaries). */
	readLineStart?: number
	readLineEnd?: number
}

// must keep in sync with system prompt
const browserActions = ["launch", "click", "type", "scroll_down", "scroll_up", "close"] as const
export type BrowserAction = (typeof browserActions)[number]

export interface ClineSayBrowserAction {
	action: BrowserAction
	coordinate?: string
	text?: string
}

export type SubagentExecutionStatus = "pending" | "running" | "completed" | "failed"

export interface SubagentStatusItem {
	index: number
	prompt: string
	status: SubagentExecutionStatus
	toolCalls: number
	inputTokens: number
	outputTokens: number
	totalCost: number
	contextTokens: number
	contextWindow: number
	contextUsagePercentage: number
	latestToolCall?: string
	result?: string
	error?: string
}

export interface ClineSaySubagentStatus {
	status: "running" | "completed" | "failed"
	total: number
	completed: number
	successes: number
	failures: number
	toolCalls: number
	inputTokens: number
	outputTokens: number
	contextWindow: number
	maxContextTokens: number
	maxContextUsagePercentage: number
	items: SubagentStatusItem[]
}

export type BrowserActionResult = {
	screenshot?: string
	logs?: string
	currentUrl?: string
	currentMousePosition?: string
}

export interface ClineAskUseMcpServer {
	serverName: string
	type: "use_mcp_tool" | "access_mcp_resource"
	toolName?: string
	arguments?: string
	uri?: string
}

export interface ClineAskUseSubagents {
	prompts: string[]
}

export interface ClinePlanModeResponse {
	response: string
	options?: string[]
	selected?: string
}

export interface ClineAskQuestion {
	question: string
	options?: string[]
	selected?: string
}

export interface ClineApiReqInfo {
	request?: string
	tokensIn?: number
	tokensOut?: number
	cacheWrites?: number
	cacheReads?: number
	cost?: number
	cancelReason?: ClineApiReqCancelReason
	streamingFailedMessage?: string
}

/**
 * JSON payload of a say:"compaction" message. Mirrors the CLI's compaction
 * divider (apps/cli/src/tui/utils/compaction-status.ts): a "started" row shows
 * a spinner and is later updated in place (same ts) to its terminal status.
 */
export interface ClineCompactionInfo {
	status: "started" | "completed" | "skipped" | "failed" | "cancelled"
	mode: "auto" | "manual"
	tokensBefore?: number
	tokensAfter?: number
	messagesBefore?: number
	messagesAfter?: number
}

export interface ClineSubagentUsageInfo {
	source: "subagents"
	tokensIn: number
	tokensOut: number
	cacheWrites: number
	cacheReads: number
	cost: number
}

type ClineApiReqCancelReason = "streaming_failed" | "user_cancelled" | "retries_exhausted"

export const COMPLETION_RESULT_CHANGES_FLAG = "HAS_CHANGES"
