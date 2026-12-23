// Replaces classic src/core/controller/index.ts (see origin/main)
//
// The SDK-backed Controller. It provides the same interface as the classic
// Controller but delegates session lifecycle (initTask, askResponse,
// cancelTask, …) to the Cline SDK (@cline/core) and bridges SDK events to
// the webview's gRPC streams.
import * as fs from "node:fs/promises"
import * as path from "node:path"
import {
	type CompareCheckpointResult,
	createRestoredCheckpointMetadata,
	createUserInstructionConfigService,
	ensureChatWorkspace,
	findCheckpointForRun,
	getProviderAuthStorageId,
	type PreparedRemoteConfigCoreIntegration,
	readSessionCheckpointHistory,
	resolveCompactionTriggerTokens,
	resolveDefaultMcpSettingsPath,
	type SessionHistoryRecord,
	setTelemetryOptOutGlobally,
	type UserInstructionConfigService,
} from "@cline/core"
import { formatDisplayUserInput, type RemoteConfig, type RemoteConfigBundle, stripModeNotices } from "@cline/shared"
import {
	bindChatSurfaceToSession,
	chatSurfaceForSession,
	evictSessionFromItsSurface,
	isSessionRestoring,
	notifyChatTitleChanged,
} from "@core/controller/chat-surfaces"
import type { AutoApprovalSettings } from "@shared/AutoApprovalSettings"
import type { ApiConfiguration } from "@shared/api"
import type { ChatContent } from "@shared/ChatContent"
import { CLINE_ACCOUNT_AUTH_ERROR_MESSAGE } from "@shared/ClineAccount"
import { type ChatModeState, modeActionsFrom } from "@shared/chat-modes"
import { mentionRegexGlobal } from "@shared/context-mentions"
import { applyConversationResidency } from "@shared/conversation-snapshot"
import type { ClineApiReqInfo, ClineMessage, ExtensionState, TurnPhase } from "@shared/ExtensionMessage"
import { getApiMetrics, getLastApiReqTotalTokens } from "@shared/getApiMetrics"
import { chatDisplayTitle, type HistoryItem } from "@shared/HistoryItem"
import type { ChatProfileView, ModelProfile } from "@shared/model-profiles"
import { DeleteAllTaskHistoryCount, type GetTaskHistoryRequest, TaskHistoryArray, TaskResponse } from "@shared/proto/cline/task"
import type { Settings } from "@shared/storage/state-keys"
import type { Mode } from "@shared/storage/types"
import type { TelemetrySetting } from "@shared/TelemetrySetting"
import type { ClineCheckpointRestore } from "@shared/WebviewMessage"
import { parseMentions } from "@/core/mentions"
import { ensureMcpServersDirectoryExists } from "@/core/storage/disk"
import { clearSdkRemoteConfig, refreshSdkRemoteConfig } from "@/core/storage/remote-config/sdk-refresh"
import { StateManager } from "@/core/storage/StateManager"
import { WorkspaceRootManager } from "@/core/workspace/WorkspaceRootManager"
import { HostProvider } from "@/hosts/host-provider"
import { VscodeTerminalManager } from "@/hosts/vscode/terminal/VscodeTerminalManager"
import { ExtensionRegistryInfo } from "@/registry"
import { OcaAuthService } from "@/services/auth/oca/OcaAuthService"
import { UrlContentFetcher } from "@/services/browser/UrlContentFetcher"
import { ClineError } from "@/services/error/ClineError"
import { McpHub } from "@/services/mcp/McpHub"
import { telemetryService } from "@/services/telemetry"
import type { ClineExtensionContext } from "@/shared/cline"
import { toLegacyApiProvider } from "@/shared/model-catalog/provider-helpers"
import { ShowMessageRequest, ShowMessageType } from "@/shared/proto/host/window"
import { Logger } from "@/shared/services/Logger"
import { isClineManagedProvider } from "@/shared/utils/cline"
import { arePathsEqual, getDesktopDir } from "@/utils/path"
import { ClineAccountService } from "./account-service"
import { AuthService, LogoutReason } from "./auth-service"
import { BUILTIN_SLASH_COMMANDS } from "./builtin-slash-commands"
import { ChatModeStore } from "./chat-mode-store"
import type { ChatProfileNames } from "./chat-profile-record"
import { type ChatProfileMode, ChatProfileStore, resolveChatProfile } from "./chat-profile-store"
import { buildStartSessionInput, createHistoryItemFromSession } from "./cline-session-factory"
import { nameFromFirstMessage, nextForkName } from "./fork-chat-name"
import { describesInReplyNow } from "./image-descriptions-extension"
import { MessageTranslatorState, reshapeErrorForWebview } from "./message-translator"
import { createProviderCatalog } from "./model-catalog/catalog"
import type {
	Disposable,
	ModelSelectionOverrides,
	ProviderCatalog,
	ProviderConfigChange,
	ProviderConfigStore,
} from "./model-catalog/contracts"
import { parseProviderId } from "./model-catalog/provider-id"
import { createProviderConfigStore } from "./model-catalog/store"
import { MissingModelError } from "./model-catalog/stored-mode-model"
import { applyProviderConnectionChange, type ProviderConnectionChanges } from "./provider-connection-update"
import {
	PROVIDER_FAILURE_ERROR_TYPE,
	PROVIDER_FAILURE_PHASE,
	type ProviderFailureTelemetry,
	ProviderFailureTelemetryTurnGate,
} from "./provider-failure-telemetry"
import { RemoteConfigRefreshCoordinator } from "./remote-config-refresh-coordinator"
import {
	findVisibleCheckpointUserMessageByRun,
	getCheckpointRunCountForMessage,
	isVisibleCheckpointUserMessage,
} from "./sdk-checkpoints"
import { SdkCompactionCoordinator } from "./sdk-compaction-coordinator"
import { SdkDiffEditCoordinator } from "./sdk-diff-edit-coordinator"
import { SdkFollowupCoordinator } from "./sdk-followup-coordinator"
import { SdkForegroundCommandCoordinator } from "./sdk-foreground-command-coordinator"
import { SdkInteractionCoordinator } from "./sdk-interaction-coordinator"
import { SdkMcpCoordinator } from "./sdk-mcp-coordinator"
import { SdkMessageCoordinator, type SessionEventListener } from "./sdk-message-coordinator"
import { SdkModeCoordinator } from "./sdk-mode-coordinator"
import { SdkProviderChangeCoordinator } from "./sdk-provider-change-coordinator"
import { SdkSessionConfigBuilder } from "./sdk-session-config-builder"
import { SdkSessionEventCoordinator } from "./sdk-session-event-coordinator"
import { SdkSessionHistoryLoader } from "./sdk-session-history-loader"
import { SdkSessionLifecycle } from "./sdk-session-lifecycle"
import { SdkSessionRebuildScheduler } from "./sdk-session-rebuild-scheduler"
import { SdkTaskControlCoordinator } from "./sdk-task-control-coordinator"
import { SdkTaskHistory, sessionHistoryRecordToHistoryItem } from "./sdk-task-history"
import { SdkTaskStartCoordinator } from "./sdk-task-start-coordinator"
import { createVscodeSdkTelemetryHandle, type VscodeSdkTelemetryHandle } from "./sdk-telemetry"
import { SdkTerminalExecutionModeCoordinator } from "./sdk-terminal-execution-mode-coordinator"
import { isToolAutoApproved } from "./sdk-tool-policies"
import {
	extractSdkUserText,
	findSdkUserMessageIndexByOrdinal,
	getSdkCheckpointRunCountForMessageIndex,
	isSyntheticSdkUserMessage,
	type SdkUserMessage,
} from "./sdk-user-message-mapping"
import { buildDisabledWorkflowNames, expandSlashCommands } from "./slash-command-expansion"
import { StatePostDebouncer } from "./state-post-debouncer"
import { createTaskProxy, type TaskProxy } from "./task-proxy"
import { syncTelemetrySettingFromSharedGlobalSettings } from "./telemetry-settings-sync"
import { TurnStateTracker } from "./turn-state-tracker"
import { createWorkspaceFileReadExecutor } from "./vscode-file-read-executor"
import { VscodeSessionHost } from "./vscode-session-host"
import type { VscodeTerminalExecutionMode } from "./vscode-terminal-execution-mode"
import { WebviewGrpcBridge } from "./webview-grpc-bridge"
import { resolveWorkspaceManagerPaths, resolveWorkspaceRootPath } from "./workspace-root"

/**
 * Log a stub warning and return undefined.
 */
function stubWarn(name: string): void {
	Logger.warn(`[SdkController] STUB: ${name} not yet implemented`)
}

/**
 * Cline Cubed: the model settings stored with a selection, as a key that is the same for the same
 * settings whatever order their fields were written in. No settings and empty settings give one key.
 */
export function modelSettingsKey(overrides: ModelSelectionOverrides | undefined): string {
	const entries = Object.entries(overrides ?? {})
		.filter(([, value]) => value !== undefined)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
	return JSON.stringify(entries)
}

function metadataNumber(metadata: SessionHistoryRecord["metadata"] | undefined, key: string): number | undefined {
	const value = metadata?.[key]
	return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function usesClineAccountAuth(providerId: string): boolean {
	return getProviderAuthStorageId(providerId) === "cline"
}

/** Cline Cubed: where the sign-in retry is kept for a chat whose first message never started it. */
const NO_CHAT_RETRY_KEY = ""

function metadataBoolean(metadata: SessionHistoryRecord["metadata"] | undefined, key: string): boolean | undefined {
	const value = metadata?.[key]
	return typeof value === "boolean" ? value : undefined
}

function metadataString(metadata: SessionHistoryRecord["metadata"] | undefined, key: string): string | undefined {
	const value = metadata?.[key]
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined
}

function dateStringToTimestamp(value: string | null | undefined): number {
	if (!value) {
		return 0
	}
	const timestamp = Date.parse(value)
	return Number.isFinite(timestamp) ? timestamp : 0
}

function historyItemToTaskResponse(item: HistoryItem): TaskResponse {
	return TaskResponse.create({
		id: item.id,
		task: formatDisplayUserInput(item.task),
		ts: item.ts,
		isFavorited: item.isFavorited ?? false,
		size: item.size ?? 0,
		totalCost: item.totalCost ?? 0,
		tokensIn: item.tokensIn ?? 0,
		tokensOut: item.tokensOut ?? 0,
		cacheWrites: item.cacheWrites ?? 0,
		cacheReads: item.cacheReads ?? 0,
		isLegacy: item.isLegacy ?? false,
		title: item.title ?? "",
	})
}

/** Cline Cubed: how long a chat loaded nowhere is shown to Remote Control from one read of its stored messages. */
const STORED_CHAT_VIEW_MS = 30_000
/** Cline Cubed: how many such chats' stored messages are kept between reads. */
const STORED_CHAT_VIEWS_KEPT = 4

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export class Controller {
	// SDK session state and the coordinators that drive it.
	/**
	 * Cline Cubed: the ACTIVE chat's own name, when it has one.
	 *
	 * Held in memory because the state broadcast has to be synchronous and frequent, and because
	 * `currentTaskItem` cannot answer this — it is derived from the persisted taskHistory file and
	 * is undefined for a new or streaming task (same reason `activeTaskId` exists). Set when a chat
	 * is opened from history, cleared when a new chat starts, and updated by a rename.
	 */
	private activeTaskCustomTitle?: string
	private messageTranslatorState: MessageTranslatorState
	/**
	 * Cline Cubed: one translator per session. The translator holds single-stream bookkeeping
	 * (current streaming text/reasoning/tool row), so chats running side by side each need their
	 * own — otherwise two live streams would overwrite each other's in-flight rows. They share
	 * the process-wide id minter, which keeps message ids globally unique.
	 */
	private readonly translatorStates = new Map<string, MessageTranslatorState>()
	private turnStateTracker!: TurnStateTracker
	/** Cline Cubed: per-session turn-phase trackers for concurrent chats. */
	private readonly turnStateTrackers = new Map<string, TurnStateTracker>()
	/** Cline Cubed: per-session task proxies — every live session has its own proxy so
	 *  each chat's messages/turn state are read and written independently of the focused chat. */
	private readonly taskProxies = new Map<string, TaskProxy>()
	private messages: SdkMessageCoordinator
	/** Cline Cubed: stored messages of chats loaded nowhere, read for Remote Control (`storedMessagesForRemote`). */
	private storedChatViews = new Map<string, { messages: ClineMessage[]; readAt: number }>()
	private sessions: SdkSessionLifecycle
	private sessionRebuilds: SdkSessionRebuildScheduler
	private interactions: SdkInteractionCoordinator
	private diffEdits: SdkDiffEditCoordinator
	private sessionConfigBuilder: SdkSessionConfigBuilder
	private taskHistory: SdkTaskHistory
	private mode: SdkModeCoordinator
	/** Cline Cubed: each chat's own mode — Plan or Act, and its five auto-approve options. */
	private chatModes: ChatModeStore
	/** Cline Cubed: each chat's own Plan and Act profile, by name. */
	private chatProfiles: ChatProfileStore
	/** Chats whose session is to be rebuilt from its profile once the chat is idle. */
	private readonly pendingProfileRebuilds = new Set<string>()
	private mcpTools: SdkMcpCoordinator
	private terminalExecutionMode: SdkTerminalExecutionModeCoordinator
	private providerChanges: SdkProviderChangeCoordinator
	private followups: SdkFollowupCoordinator
	private taskControl: SdkTaskControlCoordinator
	private taskStart: SdkTaskStartCoordinator
	private compaction: SdkCompactionCoordinator
	private sessionEvents: SdkSessionEventCoordinator
	private sessionHistory: SdkSessionHistoryLoader
	private readonly sdkTelemetry: VscodeSdkTelemetryHandle
	private readonly providerFailureTelemetryTurnGate = new ProviderFailureTelemetryTurnGate()
	private readonly providerConfigStore: ProviderConfigStore
	private readonly providerCatalog: ProviderCatalog
	private readonly providerConfigStoreSubscription: Disposable
	private providerConfigStatePostScheduled = false

	// Debounces/coalesces postStateToWebview() calls — see StatePostDebouncer.
	private static readonly STATE_POST_DEBOUNCE_MS = 50
	private readonly statePostDebouncer: StatePostDebouncer

	// Bridges SDK events to the webview's gRPC streams.
	private grpcBridge: WebviewGrpcBridge

	// Presents the Task interface that gRPC handlers expect, delegating to the
	// active SDK session.
	task?: TaskProxy

	mcpHub: McpHub
	accountService: ClineAccountService
	authService: AuthService
	ocaAuthService: OcaAuthService
	readonly stateManager: StateManager

	// Lazy terminal manager for foreground (VS Code terminal) command execution.
	// Created on first use; shared across all sessions in this Controller's lifetime.
	// Only used in the `vscodeTerminal` execution mode — `backgroundExec` and the
	// standalone (JetBrains/CLI) host run commands through the SDK's built-in tool.
	private _terminalManager?: VscodeTerminalManager

	// Registry of in-flight foreground (VS Code terminal) command executions.
	// Owned here — not by the session — so it survives session rebuilds, which
	// recreate the tool set. Drives the "Proceed While Running" button.
	private readonly foregroundCommands = new SdkForegroundCommandCoordinator({
		onRunningChanged: () => {
			void this.postStateToWebview()
		},
	})

	// Private state kept for stub compatibility
	private backgroundCommandRunning = false
	private backgroundCommandTaskId?: string
	/**
	 * Cline Cubed: the prompt a "Sign in to Cline" row retries once the person has signed in, per chat.
	 * Keyed by the chat the row is in; a new chat's first message, which gets VS Code's own sign-in
	 * message instead of rows, is kept under NO_CHAT_RETRY_KEY. Stock Cline kept one prompt for its one
	 * chat.
	 */
	private readonly pendingClineAuthRetryPrompts = new Map<string, string>()
	checkpointRestoreInput?: ExtensionState["checkpointRestoreInput"]

	// Timer for periodic remote config fetching (enterprise policy enforcement)
	private remoteConfigTimer?: NodeJS.Timeout
	private remoteConfigCoreIntegration?: PreparedRemoteConfigCoreIntegration
	private remoteConfigRevision = 0
	private remoteConfigAvailable = false
	private readonly remoteConfigRefreshCoordinator = new RemoteConfigRefreshCoordinator<boolean>((isCurrent) =>
		this.performRemoteConfigRefresh(isCurrent),
	)
	private resolveInitialRemoteConfigReady!: () => void
	private readonly initialRemoteConfigReady = new Promise<void>((resolve) => {
		this.resolveInitialRemoteConfigReady = resolve
	})

	// Watches user-instruction files (workflows/skills/rules), including those
	// materialized by remote config under `.cline/remote-config/`. Used to expand
	// `/workflow` and `/skill` slash commands into their instruction bodies before
	// the prompt reaches the model — the same mechanism the CLI uses in
	// `buildUserInputMessage`. The agent loop never auto-expands commands, so this
	// host-side expansion is required. Created lazily (memoized as a promise to be
	// race-free under concurrent first sends) and rebuilt if the workspace root
	// changes.
	private userInstructionService?: Promise<UserInstructionConfigService>
	private userInstructionServiceRoot?: string
	private isDisposed = false

	// Synchronous snapshot of getWorkspaceRoot()'s latest result, for the message
	// translator (which runs synchronously and relativizes the tool paths shown in
	// the chat view). Warmed in the constructor and refreshed on every call.
	private lastKnownWorkspaceRoot?: string

	get remoteConfig(): RemoteConfig | undefined {
		return this.remoteConfigCoreIntegration?.prepared.bundle?.remoteConfig
	}

	get remoteConfigBundle(): RemoteConfigBundle | undefined {
		return this.remoteConfigCoreIntegration?.prepared.bundle
	}

	get isRemoteConfigAvailable(): boolean {
		return this.remoteConfigAvailable
	}

	get currentRemoteConfigRevision(): number {
		return this.remoteConfigRevision
	}

	constructor(readonly context: ClineExtensionContext) {
		// StateManager must be initialized before creating the Controller
		this.stateManager = StateManager.get()
		syncTelemetrySettingFromSharedGlobalSettings(this.stateManager)
		this.sdkTelemetry = createVscodeSdkTelemetryHandle()
		this.statePostDebouncer = new StatePostDebouncer({
			debounceMs: Controller.STATE_POST_DEBOUNCE_MS,
			flush: (sessionId) => this.flushStateToWebview(sessionId),
		})
		this.providerConfigStore = createProviderConfigStore()
		this.providerCatalog = createProviderCatalog(this.providerConfigStore)
		this.providerConfigStoreSubscription = this.providerConfigStore.subscribe((event) => {
			this.handleProviderConfigChange(event)
		})

		// IMPORTANT: Use ~/.cline/data/settings/ for the settings directory,
		// NOT ensureSettingsDirectoryExists() which returns the VSCode extension
		// storage path (HostProvider.globalStorageFsPath/settings/). The MCP
		// settings file lives at ~/.cline/data/settings/cline_mcp_settings.json
		// (shared across VSCode, CLI, and JetBrains clients).
		this.mcpHub = new McpHub(
			() => ensureMcpServersDirectoryExists(),
			async () => {
				const settingsDir = path.dirname(resolveDefaultMcpSettingsPath())
				await fs.mkdir(settingsDir, { recursive: true })
				return settingsDir
			},
			ExtensionRegistryInfo.version,
			telemetryService,
		)

		// Initialize SDK-backed auth and account services.
		this.authService = AuthService.getInstance(this, this.sdkTelemetry.telemetry)
		this.ocaAuthService = OcaAuthService.initialize(this)
		this.accountService = ClineAccountService.getInstance()

		// Initialize message translator state. The mode getter styles the inferred turn-final
		// completion row (plan → yellow plan box, act → green completion box).
		this.messageTranslatorState = new MessageTranslatorState(
			undefined,
			() => this.getActiveProviderId(),
			() => this.focusedChatMode(),
			() => this.lastKnownWorkspaceRoot,
			// Model backing the active turn — lets error reshaping recognize
			// retired cline-free/ models (the error payload itself never names one).
			// The task shim is preferred over session-start metadata: a mid-task
			// model-only switch updates the running session's model in place
			// (updateActiveSessionModel) and refreshes the shim, but never touches
			// startConfig/manifest, which would otherwise report the stale model.
			// The shim starts as "unknown" (filtered out by getTaskModelId), so
			// fresh sessions still resolve through their start metadata.
			() => this.getTaskModelId() ?? this.getSessionModelId(),
		)
		// Warm the synchronous workspace-root snapshot used for display-path
		// relativization (getWorkspaceRoot never rejects — it falls back internally).
		void this.getWorkspaceRoot()
		// Authoritative UI-mode tracker, sharing the one id/seq/epoch authority.
		this.turnStateTracker = new TurnStateTracker(this.messageTranslatorState.getMinter())
		// Cline Cubed: the SDK's dead-process cleanup calls this when it marks a session failed
		// (LOCAL PATCH 2026-11-30 in persistence-service.ts), for the debug log (plan 11.27, item 4).
		;(
			globalThis as {
				__clineCubedSessionMarkedFailed?: (info: {
					sessionId: string
					pid: number
					previousStatus: string
					at: string
				}) => void
			}
		).__clineCubedSessionMarkedFailed = (info) => {
			const alive = info.pid === process.pid ? " (this process, which is running)" : ""
			Logger.debug(
				`[cleanup] ${info.sessionId} marked failed at ${info.at}: it was ${info.previousStatus}, and its recorded process ${info.pid}${alive} was not found running`,
			)
		}
		this.messages = new SdkMessageCoordinator({
			// Messages belong to the session that produced them. STRICT: a named session with no
			// resident proxy gets NO task (appendMessages is null-safe and drops the write) —
			// never the focused one, which would splice another chat's events into this one.
			getTask: (sessionId) => (sessionId ? this.taskProxies.get(sessionId) : this.task),
			// Stamp seq/epoch on every message flowing to the webview from the shared authority.
			getMinter: () => this.messageTranslatorState.getMinter(),
		})
		this.sessionHistory = new SdkSessionHistoryLoader()
		this.sessionConfigBuilder = new SdkSessionConfigBuilder({
			stateManager: this.stateManager,
			emitHookMessage: (msg) => this.messages.emitHookMessage(msg),
			emitSessionMessage: (msg, sessionId) => this.messages.emitHookMessage(msg, sessionId),
			onConsecutiveMistakeLimitReached: (context) => this.interactions.handleConsecutiveMistakeLimitReached(context),
			providerConfigStore: this.providerConfigStore,
			// The store is made later in this constructor; the closure only runs when a session is built.
			getChatProfile: async (sessionId, mode) => {
				if (!sessionId || !this.chatProfiles) {
					return undefined
				}
				await this.chatProfiles.load(sessionId)
				return this.chatProfiles.profileFor(sessionId, mode)
			},
		})
		this.diffEdits = new SdkDiffEditCoordinator({
			getCwd: () => this.getWorkspaceRoot(),
			isBackgroundEditEnabled: () => !!this.stateManager.getGlobalSettingsKey("backgroundEditEnabled"),
		})
		this.interactions = new SdkInteractionCoordinator({
			messages: this.messages,
			getSessionId: () => this.sessions.getActiveSession()?.sessionId ?? "",
			// Validate an ask's claimed identity against the live-session map before keying a
			// pending under it. `this.sessions` is assigned later in this constructor; the
			// closure only runs at ask time, long after construction completes.
			isLiveSession: (sessionId) => !!this.sessions.getLiveSession(sessionId),
			postStateToWebview: (sessionId) => this.postStateToWebview(sessionId),
			// Share the single id/seq/epoch authority so interaction-minted ids (tool-approval
			// asks, ask_question, user_feedback) never collide with translator-minted ids.
			getMinter: () => this.messageTranslatorState.getMinter(),
			setTurnPhase: (phase, anchorTs, sessionId) => this.setPhaseForSession(phase, anchorTs, sessionId),
			// Open the diff editor preview before the approval buttons render.
			onToolApprovalAsk: (request) => this.diffEdits.openForApproval(request.toolCallId, request.toolName, request.input),
			recordApprovedToolMessage: (toolCallId, messageTs) =>
				this.messageTranslatorState.recordApprovedToolMessageTs(toolCallId, messageTs),
			recordDeniedToolApproval: (toolCallId, toolName, reason) => {
				this.messageTranslatorState.recordDeniedToolApproval(toolCallId, toolName, reason)
				// A denied edit's executor never runs, so close its diff preview here. Covers
				// manual Reject and clearPending (task cancel/abort) in one place.
				void this.diffEdits.discardPreview(toolCallId)
			},
			// Cline Cubed: the asking chat's OWN options decide — each chat has its own mode.
			shouldAutoApproveTool: (request, sessionId) =>
				isToolAutoApproved(request.toolName, this.chatModes.autoApprovalFor(sessionId)),
			getCwd: () => this.lastKnownWorkspaceRoot,
		})
		this.sessions = new SdkSessionLifecycle({
			getChatMode: (sessionId) => this.chatModes.getMode(sessionId),
			mcpHub: this.mcpHub,
			telemetry: this.sdkTelemetry.telemetry,
			requestToolApproval: (request) => this.interactions.handleRequestToolApproval(request),
			askQuestion: (question, options, context) => this.interactions.handleAskQuestion(question, options, context),
			editorExecutor: (input, cwd, context) => this.diffEdits.executeEditorTool(input, cwd, context),
			applyPatchExecutor: (input, cwd, context) => this.diffEdits.executeApplyPatchTool(input, cwd, context),
			// The SDK's built-in reader resolves relative paths against the extension
			// host's process.cwd() (usually "/"); resolve them against the workspace instead.
			readFileExecutor: createWorkspaceFileReadExecutor(() => this.getWorkspaceRoot()),
			onSessionEvent: (event) => {
				this.sessionEvents.handleSessionEvent(event).catch((err) => {
					Logger.error("[SdkController] Failed to handle session event:", err)
				})
			},
			onDidBecomeIdle: () => this.handleSessionBecameIdle(),
			readModelSettings: () => this.readFocusedModelSettings(),
			// Drop per-session bookkeeping when a session ends.
			// Refresh every surface once a session's stop has LANDED — the post that carries the
			// final row, where a post fired beside the write would race it.
			onSessionStopped: () => {
				this.postStateToWebview().catch(() => {})
			},
			onSessionEnded: (sessionId) => {
				this.taskProxies.delete(sessionId)
				this.turnStateTrackers.delete(sessionId)
				this.disposeTranslatorFor(sessionId)
				this.pendingClineAuthRetryPrompts.delete(sessionId)
			},
			beforeStartSession: () => this.ensureRemoteConfigForSessionStart(),
			getRemoteConfigIntegration: () => this.remoteConfigCoreIntegration,
			foregroundCommands: this.foregroundCommands,
			getTerminalManager: () => {
				// Guarded by getEffectiveTerminalExecutionMode() at the read sites
				// (vscode-session-host.ts, sdk-terminal-execution-mode-coordinator.ts):
				// this factory itself is only invoked when a caller has already
				// resolved to "vscodeTerminal" mode on a real VS Code host, but
				// VscodeTerminalManager's constructor still assumes
				// vscode.window.onDidStartTerminalShellExecution exists, which the
				// standalone (JetBrains/CLI) stub does not provide.
				if (!this._terminalManager) {
					this._terminalManager = new VscodeTerminalManager()
					this.applyTerminalSettings(this._terminalManager)
					Logger.log("[SdkController] Created VscodeTerminalManager for foreground terminal execution")
				}
				return this._terminalManager
			},
			onSendStart: () => {
				this.beginProviderFailureTelemetryTurn()
			},
			// this.mode is assigned later in this constructor; the closure only
			// runs at send time, long after construction completes.
			consumeModeSwitchNotice: (sessionId) => this.mode.consumeModeSwitchNotice(sessionId),
			// Cline Cubed: the same switch as the suggested consent reply itself.
			consentReminderEnabled: () => this.stateManager.getGlobalSettingsKey("consentSuggestionEnabled") !== false,
			// Cline Cubed: the same test the image descriptions extension uses for its instruction.
			imageDescriptionReminderEnabled: (sessionId) =>
				describesInReplyNow(this.stateManager, this.providerConfigStore, this.chatModes.getMode(sessionId)),
			onSendComplete: async () => {
				// Normal flows close their diff sessions inline; anything left here is orphaned.
				void this.diffEdits.discardAllPreviews("turn complete")

				this.postStateToWebview().catch((err) => {
					Logger.error("[SdkController] Failed to post state after turn:", err)
				})
			},
			onSendError: async (error, sessionId) => {
				// A turn failed — the UI shows error recovery (Retry / Sign In / Add Credits).
				void this.diffEdits.discardAllPreviews("turn error")
				// The FAILING session's phase — a background chat's turn failure must not mark
				// the focused chat "error". The Cline sign-in and credits rows set it themselves, tied
				// to their failed row; set here too, "Notify me" would announce the error twice.
				if (error instanceof MissingModelError) {
					this.setPhaseForSession("error", undefined, sessionId)
					// A settings state, not a provider failure: show it in this chat only.
					this.messages.emitHookMessage(
						{ ts: Date.now(), type: "say", say: "error", text: error.message, partial: false },
						sessionId,
					)
					this.postStateToWebview().catch(() => {})
					return
				}
				const errorMessage = error instanceof Error ? error.message : String(error)
				// Cline Cubed: the failing chat's own provider (not the manifest's first one, not the
				// chat in front's).
				const providerId = this.chatProviderId(sessionId)
				const isClineAuthError =
					isClineManagedProvider(providerId) &&
					(errorMessage.includes(CLINE_ACCOUNT_AUTH_ERROR_MESSAGE) ||
						errorMessage.toLowerCase().includes("missing api key") ||
						errorMessage.toLowerCase().includes("unauthorized"))

				if (isClineAuthError) {
					this.captureProviderFailure({
						sessionId,
						error,
						providerId,
						errorType: PROVIDER_FAILURE_ERROR_TYPE.AUTH,
						failurePhase: PROVIDER_FAILURE_PHASE.PREFLIGHT,
					})
					this.emitClineAuthError(undefined, sessionId)
				} else if (isClineManagedProvider(providerId) && this.isClineBalanceError(errorMessage)) {
					this.captureProviderFailure({
						sessionId,
						error,
						providerId,
						errorType: PROVIDER_FAILURE_ERROR_TYPE.BALANCE,
						failurePhase: PROVIDER_FAILURE_PHASE.PREFLIGHT,
					})
					this.emitClineBalanceError(errorMessage, sessionId)
				} else {
					this.setPhaseForSession("error", undefined, sessionId)
					this.captureProviderFailure({
						sessionId,
						error,
						providerId,
						errorType: PROVIDER_FAILURE_ERROR_TYPE.SEND_ERROR,
						failurePhase: PROVIDER_FAILURE_PHASE.STREAMING,
					})
					this.messages.emitSessionEvents(
						[
							{
								ts: Date.now(),
								type: "say",
								say: "error",
								text: `Agent error: ${errorMessage}`,
								partial: false,
							},
						],
						{ type: "status", payload: { sessionId, status: "error" } },
					)
				}
				this.postStateToWebview().catch(() => {})
			},
		})
		this.sessionRebuilds = new SdkSessionRebuildScheduler({ sessions: this.sessions })
		this.taskHistory = new SdkTaskHistory({
			mcpHub: this.mcpHub,
			sessions: this.sessions,
			legacyExtensionStorageDir: this.context.globalStorageUri.fsPath,
			telemetry: telemetryService,
			// History rendering mints ids from the shared authority so regenerated history ids
			// never overlap live-session ids.
			getMinter: () => this.messageTranslatorState.getMinter(),
		})
		this.chatModes = new ChatModeStore({
			settings: this.stateManager,
			readStored: (sessionId) => this.taskHistory.readChatMode(sessionId),
			writeStored: (sessionId, state) => this.taskHistory.rememberChatMode(sessionId, state),
		})
		this.chatProfiles = new ChatProfileStore({
			readProfiles: () => {
				const stored = this.stateManager.getGlobalStateKey("modelProfiles")
				return Array.isArray(stored) ? stored : []
			},
			readStored: (sessionId) => this.taskHistory.readChatProfiles(sessionId),
			writeStored: (sessionId, names) => this.taskHistory.rememberChatProfiles(sessionId, names),
			onProfileGone: (sessionId, mode, name) => this.noteChatProfileGone(sessionId, mode, name),
		})
		this.mode = new SdkModeCoordinator({
			stateManager: this.stateManager,
			sessions: this.sessions,
			interactions: this.interactions,
			messages: this.messages,
			sessionConfigBuilder: this.sessionConfigBuilder,
			// Cline Cubed: a Plan/Act switch acts on the chat it names, by id, and never moves the
			// focus. Each hook below takes that id: the chat's own proxy, translator, state post and
			// turn tracker. With no id it is the focused chat, as before.
			getTask: (sessionId) => this.taskForSessionOrFocused(sessionId),
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			loadInitialMessages: async (sdkHost, sessionId) =>
				(await this.sessionHistory.loadInitialMessages(sdkHost, sessionId)) ?? [],
			buildStartSessionInput,
			emitClineAuthError: (sessionId) => this.emitClineAuthErrorWithTelemetry(undefined, sessionId),
			resetMessageTranslator: (sessionId) => {
				if (sessionId && this.task?.taskId === sessionId) {
					this.messageTranslatorState.reset()
				}
				this.resetMessageTranslatorAndFence(sessionId)
			},
			postStateToWebview: (sessionId) => this.postStateToWebview(sessionId),
			getTurnPhase: (sessionId) => this.getTurnStateTrackerFor(sessionId).currentPhase,
			setTurnPhase: (phase, anchorTs, sessionId) => this.setPhaseForSession(phase, anchorTs, sessionId),
			resolveContextMentions: (text) => this.resolveContextMentions(text),
			rebuilds: this.sessionRebuilds,
			onAutoContinueStarting: (sessionId) => {
				this.setPhaseForSession("streaming", undefined, sessionId)
				this.getTranslatorFor(sessionId).clearTurnOutcome()
				if (sessionId && this.task?.taskId === sessionId) {
					this.messageTranslatorState.clearTurnOutcome()
				}
			},
			onAutoContinueFailed: (sessionId) => {
				this.setPhaseForSession("error", undefined, sessionId)
			},
			getChatMode: (sessionId) => this.chatModes.getMode(sessionId),
			setChatMode: (sessionId, mode) =>
				this.chatModes.set(sessionId, { ...this.chatModes.get(sessionId), mode: mode === "plan" ? "plan" : "act" }),
		})
		this.mcpTools = new SdkMcpCoordinator({
			getChatMode: (sessionId) => this.chatModes.getMode(sessionId),
			stateManager: this.stateManager,
			sessions: this.sessions,
			messages: this.messages,
			sessionConfigBuilder: this.sessionConfigBuilder,
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			loadInitialMessages: async (sdkHost, sessionId) =>
				(await this.sessionHistory.loadInitialMessages(sdkHost, sessionId)) ?? [],
			buildStartSessionInput,
			postStateToWebview: () => this.postStateToWebview(),
			rebuilds: this.sessionRebuilds,
		})
		this.terminalExecutionMode = new SdkTerminalExecutionModeCoordinator({
			getChatMode: (sessionId) => this.chatModes.getMode(sessionId),
			stateManager: this.stateManager,
			sessions: this.sessions,
			messages: this.messages,
			sessionConfigBuilder: this.sessionConfigBuilder,
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			loadInitialMessages: async (sdkHost, sessionId) =>
				(await this.sessionHistory.loadInitialMessages(sdkHost, sessionId)) ?? [],
			buildStartSessionInput,
			postStateToWebview: () => this.postStateToWebview(),
			rebuilds: this.sessionRebuilds,
		})
		this.providerChanges = new SdkProviderChangeCoordinator({
			getChatMode: (sessionId) => this.chatModes.getMode(sessionId),
			stateManager: this.stateManager,
			sessions: this.sessions,
			messages: this.messages,
			sessionConfigBuilder: this.sessionConfigBuilder,
			getTask: () => this.task,
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			loadInitialMessages: async (sdkHost, sessionId) =>
				(await this.sessionHistory.loadInitialMessages(sdkHost, sessionId)) ?? [],
			buildStartSessionInput,
			postStateToWebview: () => this.postStateToWebview(),
			rebuilds: this.sessionRebuilds,
		})
		this.followups = new SdkFollowupCoordinator({
			loadChatMode: async (sessionId) => (await this.chatModes.load(sessionId)).mode,
			stateManager: this.stateManager,
			interactions: this.interactions,
			sessions: this.sessions,
			messages: this.messages,
			taskHistory: this.taskHistory,
			sessionConfigBuilder: this.sessionConfigBuilder,
			waitForPendingRebuilds: async () => {
				await this.mode.waitForPendingRebuild()
				await this.sessionRebuilds.waitUntilSettled()
			},
			runExclusive: (operation) => this.sessionRebuilds.runExclusive(operation),
			// `sessionId` selects that session's OWN proxy. A zero-arg wiring here silently
			// discards the parameter, which turns every "per-session" lookup in the follow-up
			// coordinator into a read of the focused task.
			getTask: (sessionId) => (sessionId ? this.taskProxies.get(sessionId) : this.task),
			createTempSessionHost: () => this.createRemoteConfigAwareSessionHost(),
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			loadInitialMessages: (sessionHost, taskId) => this.sessionHistory.loadInitialMessages(sessionHost, taskId),
			buildStartSessionInput,
			resolveContextMentions: (text) => this.resolveContextMentions(text),
			isClineManagedProviderForChat: (sessionId) => this.isClineManagedProviderForChat(sessionId),
			emitClineAuthError: (sessionId) => this.emitClineAuthErrorWithTelemetry(undefined, sessionId),
			resetMessageTranslator: (sessionId) => this.resetMessageTranslatorAndFence(sessionId),
			postStateToWebview: (sessionId) => this.postStateToWebview(sessionId),
			onResumeFailed: (sessionId) => {
				this.setPhaseForSession("error", undefined, sessionId)
			},
			onFollowUpAbandoned: (sessionId) => {
				// Settle the streaming phase askResponse pre-set, unless a turn
				// (for example on the newly displayed task) has actually started.
				const tracker = this.getTurnStateTrackerFor(sessionId)
				const stillRunning = sessionId
					? !!this.sessions.getLiveSession(sessionId)?.isRunning
					: !!this.sessions.getActiveSession()?.isRunning
				if (tracker.currentPhase === "streaming" && !stillRunning) {
					this.setPhaseForSession("idle", undefined, sessionId)
				}
			},
			onSessionIdChanged: (previousSessionId, newSessionId, task) =>
				this.handleSessionIdChanged(previousSessionId, newSessionId, task),
		})
		this.taskControl = new SdkTaskControlCoordinator({
			sessions: this.sessions,
			interactions: this.interactions,
			messages: this.messages,
			taskHistory: this.taskHistory,
			getTask: () => this.task,
			setTask: (task) => {
				this.task = task
				// V7: every session gets its own proxy so concurrent chats read/write their own
				// message state and history independently of the focused chat.
				if (task) {
					this.taskProxies.set(task.taskId, task)
					this.chatOpenedListener?.(task.taskId)
				}
			},
			onAskResponse: (
				text: string | undefined,
				images: string[] | undefined,
				files: string[] | undefined,
				sessionId?: string,
			) => this.askResponse(text, images, files, sessionId),
			resetMessageTranslator: () => this.resetMessageTranslatorAndFence(),
			// Bump the epoch synchronously before abort so straggler events from the cancelled
			// turn carry the old epoch and are dropped by the webview. The resumable phase is set
			// in SdkController.cancelTask before this runs.
			raiseCancelFence: (sessionId) => {
				// The CANCELLED session's own translator state; the epoch fence stays global.
				this.getTranslatorFor(sessionId).clearApprovedToolMessageTs()
				this.messageTranslatorState.getMinter().bumpEpoch()
			},
			setTurnPhase: (phase, anchorTs) => this.turnStateTracker.set(phase, anchorTs),
			postStateToWebview: () => this.postStateToWebview(),
			clearTaskSettings: () => this.stateManager.clearTaskSettings(),
		})
		this.taskStart = new SdkTaskStartCoordinator({
			stateManager: this.stateManager,
			sessions: this.sessions,
			messages: this.messages,
			taskHistory: this.taskHistory,
			sessionConfigBuilder: this.sessionConfigBuilder,
			buildStartSessionInput,
			createHistoryItemFromSession,
			clearTask: async (options) => {
				this.forgetClineAuthRetryPrompts(options?.endSessionId)
				await this.taskControl.clearTask(options)
			},
			setTask: (task) => {
				this.task = task
				// V7: every session gets its own proxy so concurrent chats read/write their own
				// message state and history independently of the focused chat.
				if (task) {
					this.taskProxies.set(task.taskId, task)
					this.chatOpenedListener?.(task.taskId)
				}
			},
			getTaskForSession: (sessionId) => this.taskProxies.get(sessionId),
			onAskResponse: (
				text: string | undefined,
				images: string[] | undefined,
				files: string[] | undefined,
				sessionId?: string,
			) => this.askResponse(text, images, files, sessionId),
			onCancelTask: (sessionId) => this.cancelTask(sessionId),
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			createTempSessionHost: () => this.createRemoteConfigAwareSessionHost(),
			loadInitialMessages: (reader, taskId) => this.sessionHistory.loadInitialMessages(reader, taskId),
			resolveContextMentions: (text) => this.resolveContextMentions(text),
			isClineManagedProviderForChat: (sessionId) => this.isClineManagedProviderForChat(sessionId),
			emitClineAuthError: (task, sessionId) => this.emitClineAuthErrorWithTelemetry(task, sessionId),
			captureProviderApiError: (event) => this.captureProviderFailure(event),
			postStateToWebview: () => this.postStateToWebview(),
			setTurnPhase: (phase, anchorTs, sessionId) => this.setPhaseForSession(phase, anchorTs, sessionId),
			onSessionIdChanged: (previousSessionId, newSessionId, task) =>
				this.handleSessionIdChanged(previousSessionId, newSessionId, task),
			applyGeneratedChatName: (sessionId, name) => this.applyGeneratedChatName(sessionId, name),
			newChatModeState: (taskSettings) => this.newChatModeState(taskSettings),
			holdChatMode: (sessionId, state) => this.chatModes.hold(sessionId, state),
			persistChatMode: (sessionId) => this.chatModes.persist(sessionId),
			startChatProfiles: (mode, chosen) => this.startChatProfiles(mode, chosen),
			holdChatProfiles: (sessionId, names) => this.chatProfiles.hold(sessionId, names),
			persistChatProfiles: (sessionId) => this.chatProfiles.persist(sessionId),
			loadChatMode: async (sessionId) => (await this.chatModes.load(sessionId)).mode,
		})
		this.compaction = new SdkCompactionCoordinator({
			loadChatMode: async (sessionId) => (await this.chatModes.load(sessionId)).mode,
			getChatMode: (sessionId) => this.chatModes.getMode(sessionId),
			stateManager: this.stateManager,
			sessions: this.sessions,
			rebuilds: this.sessionRebuilds,
			messages: this.messages,
			taskHistory: this.taskHistory,
			sessionConfigBuilder: this.sessionConfigBuilder,
			getDisplayedTaskId: () => this.task?.taskId,
			createTempSessionHost: () => this.createRemoteConfigAwareSessionHost(),
			loadInitialMessages: (reader, taskId) => this.sessionHistory.loadInitialMessages(reader, taskId),
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			postStateToWebview: () => this.postStateToWebview(),
		})
		this.sessionEvents = new SdkSessionEventCoordinator({
			getChatMode: (sessionId) => this.chatModes.getMode(sessionId),
			getTranslatorFor: (sessionId) => this.getTranslatorFor(sessionId),
			sessions: this.sessions,
			messages: this.messages,
			taskHistory: this.taskHistory,
			stateManager: this.stateManager,
			getTask: () => this.task,
			postStateToWebview: (sessionId) => this.postStateToWebview(sessionId),
			// Writes the chat's own tracker only, as before; the listener hears it too, or "Notify me"
			// never learns a turn ended.
			setTurnPhase: (phase, anchorTs, sessionId) => {
				this.getTurnStateTrackerFor(sessionId).set(phase, anchorTs)
				this.tellTurnPhaseListener(phase, anchorTs, sessionId)
			},
			getTurnPhase: (sessionId) => this.getTurnStateTrackerFor(sessionId).currentPhase,
			captureProviderApiError: (event) => this.captureProviderFailure(event),
			beginProviderFailureTelemetryTurn: () => this.beginProviderFailureTelemetryTurn(),
		})
		// Subscribe to MCP tool list changes so we can restart the SDK session
		// when servers are added/removed/reconnected. The SDK's DefaultSessionBuilder
		// does not support dynamic MCP tools, so we must restart the session.
		this.mcpHub.setToolListChangeCallback(() => this.mcpTools.handleToolListChanged())

		// Initialize gRPC bridge
		this.grpcBridge = new WebviewGrpcBridge(this.messageTranslatorState)

		// Wire the bridge to the controller's coalescing postStateToWebview() so state updates
		// include messages, currentTaskItem, and task history, and share the 50 ms debouncer
		this.grpcBridge.setPostStateFn((sessionId?: string) => this.postStateToWebview(sessionId))

		// Register the bridge as a session event listener
		this.onSessionEvent(this.grpcBridge.createListener())

		// Restore auth state from secrets on startup, then start the remote
		// config polling timer (enterprise policy enforcement). The timer must
		// start after auth is restored so remote config can identify the user's
		// organization and apply org-level policies.
		this.authService
			.restoreRefreshTokenAndRetrieveAuthInfo()
			.then(async () => {
				try {
					await this.refreshRemoteConfig()
				} catch (err) {
					Logger.error("[SdkController] Initial remote config refresh failed:", err)
				}
				this.startRemoteConfigTimer()
			})
			.catch((err) => {
				Logger.error("[SdkController] Failed to restore auth state:", err)
			})
			.finally(() => {
				this.resolveInitialRemoteConfigReady()
			})

		Logger.log("[SdkController] Initialized with SDK adapter layer + gRPC bridge + auth services")
	}

	getProviderConfigStore(): ProviderConfigStore {
		return this.providerConfigStore
	}

	getProviderCatalog(): ProviderCatalog {
		return this.providerCatalog
	}

	invalidateProviderListings(): void {
		this.providerCatalog.invalidateProviderListings()
	}

	private handleProviderConfigChange(event: ProviderConfigChange): void {
		this.scheduleProviderConfigStatePost()

		// Cline Cubed: a chat on its own profile does not follow a change to the shared setup.
		if (this.focusedChatHasOwnProfile()) {
			return
		}

		if (event.kind === "selection" && this.isSelectionForActiveModeProvider(event)) {
			// Cline Cubed: a swap in place changes only the model id. When the temperature, max output,
			// context window or another setting stored with the selection differs from what the focused
			// chat was built with, its session is rebuilt, keeping the conversation, once it is idle.
			const focused = this.sessions?.getActiveSession()
			if (
				focused?.builtModelSettings !== undefined &&
				modelSettingsKey(event.selection.overrides) !== focused.builtModelSettings
			) {
				Logger.log("[SdkController] Model settings changed for the focused chat; rebuilding its session")
				this.rebuildActiveSessionFromSettings()
				return
			}
			this.sessions
				?.updateActiveSessionModel(event.selection.modelId)
				.catch((error) => Logger.error("[SdkController] Failed to update active session model:", error))
		}
	}

	/** Cline Cubed: the current mode's stored model settings, as `modelSettingsKey` gives them. */
	private readFocusedModelSettings(): string | undefined {
		try {
			const mode = this.focusedChatMode()
			const apiConfig = this.stateManager.getApiConfiguration()
			const provider = mode === "plan" ? apiConfig.planModeApiProvider : apiConfig.actModeApiProvider
			if (!provider) {
				return undefined
			}
			return modelSettingsKey(this.providerConfigStore.readSelection(parseProviderId(provider), mode)?.overrides)
		} catch (error) {
			Logger.warn("[SdkController] Could not read the model settings a session starts with:", error)
			return undefined
		}
	}

	handleApiConfigurationChanged(previous: ApiConfiguration, next: ApiConfiguration): void {
		// Cline Cubed: a chat on its own profile does not follow a change to the shared setup.
		if (this.focusedChatHasOwnProfile()) {
			return
		}
		this.providerChanges.handleApiConfigurationChanged(previous, next)
	}

	/** Cline Cubed: whether the focused chat runs on a profile of its own in its current mode. */
	private focusedChatHasOwnProfile(): boolean {
		const focused = this.sessions?.getActiveSession()
		return !!focused && !!this.chatProfiles?.profileFor(focused.sessionId, this.chatModes.getMode(focused.sessionId))
	}

	/** Cline Cubed: the named chat's own profile for a mode, or undefined when it follows the default. */
	getChatProfile(sessionId: string | undefined, mode: Mode): ModelProfile | undefined {
		return this.chatProfiles.profileFor(sessionId, mode === "plan" ? "plan" : "act")
	}

	/**
	 * Cline Cubed: the profiles a new chat starts with. The profile its tab chose covers the chat's
	 * mode, and both modes when Plan and Act share one model, with the effort chosen there. With none
	 * chosen, each mode takes the default's profile when the default's setup matches a saved profile;
	 * a mode whose default matches none follows the shared setup, as before.
	 */
	async startChatProfiles(
		mode: Mode,
		chosen: { name: string; effort?: string } | undefined,
	): Promise<{ names: ChatProfileNames; profile?: ModelProfile }> {
		const stored = this.stateManager.getGlobalStateKey("modelProfiles")
		const profiles: ModelProfile[] = Array.isArray(stored) ? stored : []
		const chatMode: ChatProfileMode = mode === "plan" ? "plan" : "act"
		const names: ChatProfileNames = {}
		const chosenName = chosen?.name.trim()
		if (chosenName && profiles.some((profile) => profile.name === chosenName)) {
			const modes: ChatProfileMode[] = this.stateManager.getGlobalSettingsKey("planActSeparateModelsSetting")
				? [chatMode]
				: ["plan", "act"]
			for (const m of modes) {
				names[m] = chosenName
				if (chosen?.effort) {
					names[m === "plan" ? "planEffort" : "actEffort"] = chosen.effort
				}
			}
		}
		try {
			const { listModelProfiles } = await import("@core/profiles/modelProfiles")
			for (const m of ["plan", "act"] as const) {
				if (names[m]) {
					continue
				}
				const view = listModelProfiles(this, m)
				if (view.activeName && !view.activeEdited) {
					names[m] = view.activeName
				}
			}
		} catch (error) {
			Logger.warn("[SdkController] Could not read the default profile for a new chat:", error)
		}
		return { names, profile: resolveChatProfile(profiles, names, chatMode).profile }
	}

	/**
	 * Cline Cubed: a chat's own profile as its panel and the Remote Control page show it, for a mode,
	 * or undefined when the chat follows the default.
	 */
	async chatProfileView(sessionId: string, mode: Mode): Promise<ChatProfileView | undefined> {
		await this.chatProfiles.load(sessionId)
		const chatMode: ChatProfileMode = mode === "plan" ? "plan" : "act"
		const own = this.chatProfiles.profileFor(sessionId, chatMode)
		if (!own) {
			return undefined
		}
		const active = this.stateManager.getGlobalStateKey("modelProfileActive")
		const defaultName = (active && typeof active === "object" ? active[chatMode] : undefined) ?? ""
		const { chatProfileView } = await import("@core/profiles/chatProfileView")
		return chatProfileView(own, defaultName)
	}

	/**
	 * Cline Cubed: sets the effort of one chat that runs on its own profile, for the chat's mode (both
	 * modes when Plan and Act share one model), and rebuilds that chat alone. Answers false, changing
	 * nothing, for a chat that follows the default or a level its model does not take.
	 */
	async setChatProfileEffort(sessionId: string, mode: Mode, effort: string): Promise<boolean> {
		const view = await this.chatProfileView(sessionId, mode)
		if (!view?.effortLevels?.some((level) => level === effort)) {
			return false
		}
		const chatMode: ChatProfileMode = mode === "plan" ? "plan" : "act"
		const modes: ChatProfileMode[] = this.stateManager.getGlobalSettingsKey("planActSeparateModelsSetting")
			? [chatMode]
			: ["plan", "act"]
		this.chatProfiles.setEffort(sessionId, modes, effort)
		await this.postStateToWebview(sessionId)
		this.requestChatProfileRebuild(sessionId)
		return true
	}

	/** Cline Cubed: the named chat's own profile names, read from its record when not held yet. */
	async loadChatProfileNames(sessionId: string): Promise<ChatProfileNames> {
		return this.chatProfiles.load(sessionId)
	}

	/**
	 * Cline Cubed: sets one chat's own profile for the modes and rebuilds that chat alone, by its id,
	 * once it is idle. Nothing shared is written, and no other chat changes.
	 */
	async setChatProfile(sessionId: string, modes: ChatProfileMode[], name: string): Promise<void> {
		await this.chatProfiles.load(sessionId)
		this.chatProfiles.set(sessionId, modes, name)
		await this.postStateToWebview(sessionId)
		this.requestChatProfileRebuild(sessionId)
	}

	/**
	 * Cline Cubed: a saved profile was saved again, renamed or deleted. Each loaded chat on it is read
	 * again (a rename is followed, a deleted profile falls back to the default with a note), shown, and
	 * rebuilt so it runs on what the profile holds now.
	 */
	handleModelProfileChanged(name: string): void {
		for (const sessionId of this.chatProfiles.chatsOn(name)) {
			this.chatProfiles.profileFor(sessionId, "plan")
			this.chatProfiles.profileFor(sessionId, "act")
			void this.postStateToWebview(sessionId).catch((error) =>
				Logger.error(`[SdkController] Could not show ${sessionId} its changed profile:`, error),
			)
			this.requestChatProfileRebuild(sessionId)
		}
	}

	/** Cline Cubed: tells a chat, once, that its profile was deleted and it now follows the default. */
	private noteChatProfileGone(sessionId: string, mode: ChatProfileMode, name: string): void {
		const active = this.stateManager.getGlobalStateKey("modelProfileActive")
		const defaultName = active && typeof active === "object" ? active[mode] : undefined
		this.messages.emitHookMessage(
			{
				ts: Date.now(),
				type: "say",
				say: "notice",
				text: defaultName
					? `The profile "${name}" was deleted. This chat now uses "${defaultName}", the profile new chats start on.`
					: `The profile "${name}" was deleted. This chat now uses the settings in Settings → API Configuration.`,
				partial: false,
			},
			sessionId,
		)
	}

	/** Cline Cubed: asks for one chat's session to be rebuilt from its profile; done once the chat is idle. */
	private requestChatProfileRebuild(sessionId: string): void {
		this.pendingProfileRebuilds.add(sessionId)
		void this.drainChatProfileRebuilds()
	}

	private async drainChatProfileRebuilds(): Promise<void> {
		for (const sessionId of [...this.pendingProfileRebuilds]) {
			const session = this.sessions.getLiveSession(sessionId)
			if (!session) {
				// Not open: its next session is built from its profile anyway.
				this.pendingProfileRebuilds.delete(sessionId)
				continue
			}
			if (session.isRunning) {
				continue
			}
			this.pendingProfileRebuilds.delete(sessionId)
			try {
				await this.sessionRebuilds.runExclusive(() => this.rebuildChatSessionFromItsProfile(sessionId))
			} catch (error) {
				Logger.error(`[SdkController] Failed to rebuild ${sessionId} for its profile:`, error)
			}
		}
	}

	/**
	 * Cline Cubed: rebuilds one chat's session, by id, from its own profile (or the default, when it
	 * has none), keeping its conversation and leaving the focus and every other chat alone. The same
	 * steps a Plan/Act switch takes for the chat it names (`sdk-mode-coordinator.ts`).
	 */
	private async rebuildChatSessionFromItsProfile(sessionId: string): Promise<void> {
		const session = this.sessions.getLiveSession(sessionId)
		if (!session || session.isRunning) {
			return
		}
		const cwd = await this.getWorkspaceRoot()
		const mode = this.chatModes.getMode(sessionId)
		try {
			const initialMessages = await this.sessionHistory.loadInitialMessages(session.sdkHost, sessionId)
			const config = await this.sessionConfigBuilder.build({ cwd, mode, sessionId })
			config.sessionId = sessionId
			Logger.log(
				`[SdkController] Rebuilding session ${sessionId} for its profile: provider=${config.providerId}, model=${config.modelId}`,
			)
			const result = await this.sessions.replaceActiveSession({
				expectedSession: session,
				startInput: buildStartSessionInput(config, { cwd, mode }),
				...(initialMessages ? { initialMessages } : {}),
				disposeReason: "profileChange",
				keepFocusElsewhere: true,
			})
			if (!result) {
				// The chat started running in the meantime: try again when it is idle.
				this.pendingProfileRebuilds.add(sessionId)
				return
			}
			const task = this.taskForSessionOrFocused(sessionId)
			if (task && task.taskId !== result.startResult.sessionId) {
				task.taskId = result.startResult.sessionId
			}
			if (this.task?.taskId === result.startResult.sessionId) {
				this.messageTranslatorState.reset()
			}
			this.resetMessageTranslatorAndFence(result.startResult.sessionId)
			await this.postStateToWebview(result.startResult.sessionId)
		} catch (error) {
			Logger.error(`[SdkController] Failed to rebuild ${sessionId} for its profile:`, error)
			this.messages.emitHookMessage(
				{
					ts: Date.now(),
					type: "say",
					say: "error",
					text: `This chat's profile could not be applied: ${error instanceof Error ? error.message : String(error)}. It may still use its previous setup.`,
					partial: false,
				},
				sessionId,
			)
		}
	}

	/**
	 * Cline Cubed: rebuilds the focused chat's session from the stored setup, as a provider change
	 * does, keeping its conversation and waiting until it is idle. A model change on the same
	 * provider only swaps the open chat's model in place; its temperature, reasoning, max output and
	 * context window are set when its session is built. A model profile switch calls this so all of
	 * them follow the profile (src/core/profiles/modelProfiles.ts).
	 */
	rebuildActiveSessionFromSettings(): void {
		// Cline Cubed: a chat on its own profile is built from that profile, not from the stored setup.
		if (this.focusedChatHasOwnProfile()) {
			return
		}
		this.sessionRebuilds.request("provider", () => this.providerChanges.restartActiveSessionForProviderChange())
	}

	/**
	 * Cline Cubed: a saved Base URL, key, or headers reaches every chat already open on that
	 * provider, in place, so the next message uses it without a window reload.
	 */
	async applyProviderConnectionChange(providerId: string, changes: ProviderConnectionChanges): Promise<void> {
		// Cline Cubed: a chat on its own profile keeps the profile's address and is left out.
		const followingShared = (this.sessions?.listSessions() ?? []).filter(
			(session) => !this.chatProfiles.profileFor(session.sessionId, this.chatModes.getMode(session.sessionId)),
		)
		const sessions = followingShared.map((session) => ({
			sessionId: session.sessionId,
			providerId: session.startConfig?.providerId,
			update: async (update: ProviderConnectionChanges) => {
				if (!session.sdkHost.updateSessionConnection) {
					throw new Error("This chat's engine cannot change its connection while open.")
				}
				await session.sdkHost.updateSessionConnection(session.sessionId, update)
			},
		}))
		await applyProviderConnectionChange(sessions, providerId, changes, (sessionId, error) => {
			Logger.error(`[SdkController] Could not apply the new ${providerId} connection to chat ${sessionId}:`, error)
			this.messages.emitHookMessage(
				{
					ts: Date.now(),
					type: "say",
					say: "error",
					text: "The new Base URL, key, or headers from Settings could not be applied to this chat. Reload the window to use them here.",
					partial: false,
				},
				sessionId,
			)
		})
	}

	handleTerminalExecutionModeChanged(previous: VscodeTerminalExecutionMode, next: VscodeTerminalExecutionMode): void {
		this.terminalExecutionMode.handleTerminalExecutionModeChanged(previous, next)
	}

	private handleSessionBecameIdle(): void {
		this.sessionRebuilds?.sessionBecameIdle()
		if (this.pendingProfileRebuilds.size > 0) {
			void this.drainChatProfileRebuilds()
		}
	}

	private isSelectionForActiveModeProvider(event: Extract<ProviderConfigChange, { kind: "selection" }>): boolean {
		try {
			const mode = this.focusedChatMode()
			if (event.mode !== mode) {
				return false
			}

			const apiConfig = this.stateManager.getApiConfiguration()
			const activeProvider = mode === "plan" ? apiConfig.planModeApiProvider : apiConfig.actModeApiProvider
			if (activeProvider === undefined) {
				return false
			}
			// Normalize both sides so stale SDK spellings in cached state
			// (e.g. `openai-compatible`) still match the parse-normalized
			// event id and model-only commits keep the lightweight
			// in-session update path.
			return toLegacyApiProvider(activeProvider) === toLegacyApiProvider(event.providerId.toString())
		} catch {
			return false
		}
	}

	private scheduleProviderConfigStatePost(): void {
		if (this.providerConfigStatePostScheduled) {
			return
		}

		this.providerConfigStatePostScheduled = true
		queueMicrotask(() => {
			this.providerConfigStatePostScheduled = false
			this.postStateToWebview().catch((error) => {
				Logger.error("[SdkController] Failed to post state after provider config change:", error)
			})
		})
	}

	/**
	 * Starts the periodic remote config fetching timer. Fetches immediately
	 * and then every hour, to enforce enterprise policy (provider lockdown,
	 * MCP server management, OpenTelemetry, etc.).
	 */
	private startRemoteConfigTimer(): void {
		// Set up 1-hour interval
		this.remoteConfigTimer = setInterval(() => {
			this.refreshRemoteConfig().catch((err) => Logger.error("[SdkController] Remote config timer failed:", err))
		}, 3600000) // 1 hour
	}

	async refreshRemoteConfig(options: { force?: boolean } = {}): Promise<boolean> {
		const userId = this.authService.getInfo().user?.uid ?? "signed-out"
		const organizationId = this.authService.getActiveOrganizationId() ?? "no-org"
		return this.remoteConfigRefreshCoordinator.refresh(`${userId}:${organizationId}`, options)
	}

	async waitForInitialRemoteConfig(): Promise<void> {
		await this.initialRemoteConfigReady
	}

	async rematerializeRemoteConfig(): Promise<void> {
		// force: this runs right after a toggle/opt-out mutation; coalescing onto
		// an in-flight refresh that sampled the pre-mutation state would report
		// success while applying the old configuration.
		const refreshed = await this.refreshRemoteConfig({ force: true })
		if (!refreshed) {
			throw new Error("Could not apply managed configuration change. Check your connection and try again.")
		}
		// Cline Cubed: a managed-config change applies to EVERY chat, so every live session
		// ends — each by id, through the funnel, so end times and list refreshes stay honest.
		// Ending only the ACTIVE session killed one chat the user never touched (chosen by
		// focus accident) and left every other chat running under the OLD configuration.
		for (const sessionId of this.sessions.getLiveSessionIds()) {
			await this.sessions.endSession("remoteConfigToggle", { awaitStop: true, sessionId })
		}
		await this.postStateToWebview()
	}

	private async ensureRemoteConfigForSessionStart(): Promise<void> {
		const startedAt = Date.now()
		await this.waitForInitialRemoteConfig()
		let refreshed = false
		try {
			refreshed = await this.refreshRemoteConfig()
		} catch (error) {
			// A rejected refresh must degrade to the same fallback logic as a
			// false return: otherwise a filesystem error on the clear path (e.g.
			// EACCES on the remote-config workspace) blocks even unmanaged users
			// from starting sessions with a raw fs error.
			Logger.error("[SdkController] Remote config refresh threw during session gate:", error)
		}
		const activeOrganizationId = this.authService.getActiveOrganizationId()
		if (refreshed) {
			void telemetryService.captureRemoteConfigSessionGate({
				outcome: "refreshed",
				durationMs: Date.now() - startedAt,
				managed: Boolean(activeOrganizationId),
			})
			return
		}

		if (!activeOrganizationId) {
			if (this.stateManager.getGlobalStateKey("lastManagedOrganizationId")) {
				// This install last ran under organization policy, but the current
				// identity could not be resolved (refresh failed and no org was
				// restored — e.g. the API is unreachable). Fail closed rather than
				// starting an unpoliced session.
				void telemetryService.captureRemoteConfigSessionGate({
					outcome: "blocked",
					durationMs: Date.now() - startedAt,
					managed: true,
				})
				throw new Error("Could not verify organization policy. Check your connection and try again.")
			}
			// No organization policy applies to personal or signed-out use; a
			// failed refresh must not block local work.
			void telemetryService.captureRemoteConfigSessionGate({
				outcome: "unmanaged",
				durationMs: Date.now() - startedAt,
				managed: false,
			})
			return
		}

		const bundleOrganizationId = this.remoteConfigBundle?.metadata?.organizationId
		if (bundleOrganizationId === activeOrganizationId) {
			Logger.warn("[SdkController] Remote config refresh failed; starting with last known-good organization policy")
			void telemetryService.captureRemoteConfigSessionGate({
				outcome: "last_known_good",
				durationMs: Date.now() - startedAt,
				managed: true,
			})
			return
		}
		void telemetryService.captureRemoteConfigSessionGate({
			outcome: "blocked",
			durationMs: Date.now() - startedAt,
			managed: true,
		})
		throw new Error("Could not verify organization policy. Check your connection and try again.")
	}

	private createRemoteConfigAwareSessionHost(): Promise<VscodeSessionHost> {
		return VscodeSessionHost.create({
			mcpHub: this.mcpHub,
			beforeStartSession: () => this.ensureRemoteConfigForSessionStart(),
			getRemoteConfigIntegration: () => this.remoteConfigCoreIntegration,
		})
	}

	private async performRemoteConfigRefresh(isCurrent: () => boolean): Promise<boolean> {
		const refreshed = await refreshSdkRemoteConfig(this, {
			workspacePath: await this.getRemoteConfigWorkspacePath(),
			isCurrent,
		})
		if (!isCurrent()) {
			return false
		}
		// Remote config may have materialized new workflows/skills/rules under
		// `.cline/remote-config/`. Refresh the watcher so slash-command expansion
		// sees them without waiting on filesystem events.
		await this.refreshUserInstructionWatchers()
		return refreshed
	}

	setRemoteConfigAvailable(available: boolean): void {
		this.remoteConfigAvailable = available
	}

	async setRemoteConfigCoreIntegration(integration: PreparedRemoteConfigCoreIntegration | undefined): Promise<void> {
		const previous = this.remoteConfigCoreIntegration
		this.remoteConfigCoreIntegration = integration
		if (previous !== integration) {
			this.remoteConfigRevision += 1
		}
		if (previous && previous !== integration) {
			try {
				await previous.dispose()
			} catch (error) {
				Logger.error("[SdkController] Failed to dispose previous remote config integration:", error)
			}
		}
	}

	async invalidateUserInstructionService(): Promise<void> {
		const userInstructionServicePromise = this.userInstructionService
		this.userInstructionService = undefined
		this.userInstructionServiceRoot = undefined
		if (userInstructionServicePromise) {
			await userInstructionServicePromise.then((service) => service.stop()).catch(() => {})
		}
	}

	async dispose(): Promise<void> {
		this.providerConfigStoreSubscription.dispose()
		// Clear the remote config timer to prevent stale fetches
		if (this.remoteConfigTimer) {
			clearInterval(this.remoteConfigTimer)
			this.remoteConfigTimer = undefined
		}
		await this.setRemoteConfigCoreIntegration(undefined)
		this.isDisposed = true
		// Tear down the debounced state-post machinery before downstream resources
		// are disposed below — see StatePostDebouncer.dispose().
		await this.statePostDebouncer.dispose()
		await this.invalidateUserInstructionService()
		this.messages.cancelPendingSave()
		// Every session's pending ask/approval is settled on disposal so no agent run stays
		// suspended on a promise nothing can resolve. (clearTask below is view-only — it names
		// no session, so it ends none; sessions.dispose() right after sweeps every live session
		// by id with honest end-stamping, and disposal is the one place a blanket end is correct.)
		this.interactions.clearAllPending("Controller disposed")
		// Clear MCP tool list change callback before disposing McpHub
		this.mcpHub?.clearToolListChangeCallback()
		await this.diffEdits.discardAllPreviews("controller dispose")
		await this.clearTask()
		await this.sessions.dispose("SdkController.dispose")
		await this.taskHistory.dispose()
		this.mcpHub?.dispose?.()
		this.messages.dispose()
		await this.sdkTelemetry.dispose()
		Logger.log("[SdkController] Disposed")
	}

	// ---- Slash command + context mention resolution ----

	/**
	 * Lazily create (or rebuild on workspace-root change) the user-instruction
	 * watcher. Pointed at the workspace root so it discovers both local config
	 * (`.clinerules/workflows`, `.cline/workflows`, …) and remote-config files
	 * materialized under `<root>/.cline/remote-config/{workflows,skills,rules}`.
	 *
	 * `workspaceRoot` is resolved by the caller so the memoization check below runs
	 * synchronously on entry — there is no `await` before the assignment, so
	 * concurrent callers cannot create two competing watchers.
	 */
	private ensureUserInstructionService(workspaceRoot: string): Promise<UserInstructionConfigService> {
		// dispose() may have run during an awaited gap in the caller. Don't
		// resurrect a watcher the dispose path will never stop again.
		if (this.isDisposed) {
			return Promise.reject(new Error("Controller disposed"))
		}
		if (this.userInstructionService && this.userInstructionServiceRoot === workspaceRoot) {
			return this.userInstructionService
		}
		// Workspace root changed: stop the previous watcher once it settles.
		const previous = this.userInstructionService
		if (previous) {
			previous.then((service) => service.stop()).catch(() => {})
		}
		this.userInstructionServiceRoot = workspaceRoot
		this.userInstructionService = (async () => {
			const service = createUserInstructionConfigService({
				workflows: { workspacePath: workspaceRoot },
				skills: {
					workspacePath: workspaceRoot,
					includePluginSkills: true,
					cwd: workspaceRoot,
				},
				rules: { workspacePath: workspaceRoot },
			})
			// start() runs the initial scan; await so the snapshot is populated
			// before the first resolveRuntimeSlashCommand call.
			await service.start().catch((error) => {
				Logger.warn("[SdkController] Failed to start user instruction watcher:", error)
			})
			return service
		})()
		return this.userInstructionService
	}

	/**
	 * Expand a `/workflow` or `/skill` slash command into its instruction body.
	 * Serves the same purpose as the CLI's `buildUserInputMessage`, but is more
	 * permissive than the SDK's leading-only resolver: it accepts the legacy
	 * `/my-workflow.md` spelling the webview autocomplete inserts, matches
	 * commands mid-message (anything the chat input highlights as a command),
	 * and honors the user's workflow enable/disable toggles. Returns the input
	 * unchanged if no known command matches or expansion fails.
	 */
	private async resolveSlashCommands(text: string): Promise<string> {
		if (this.isDisposed) {
			return text
		}
		try {
			const workspaceRoot = await this.getWorkspaceRoot()
			const service = await this.ensureUserInstructionService(workspaceRoot)
			const remoteWorkflows = this.stateManager.getRemoteConfigSettings()?.remoteGlobalWorkflows ?? []
			const workflowRecords = service.listRecords("workflow").map((record) => ({
				id: record.id,
				name: record.item.name,
				filePath: record.filePath,
			}))
			const disabledWorkflowNames = buildDisabledWorkflowNames({
				records: workflowRecords,
				globalToggles: this.stateManager.getGlobalSettingsKey("globalWorkflowToggles"),
				workspaceToggles: this.stateManager.getWorkspaceStateKey("workflowToggles"),
				remoteToggles: this.stateManager.getGlobalStateKey("remoteWorkflowToggles"),
				remoteAlwaysEnabledNames: remoteWorkflows.filter((workflow) => workflow.alwaysEnabled).map((w) => w.name),
			})
			return expandSlashCommands(text, [...service.listRuntimeCommands(), ...BUILTIN_SLASH_COMMANDS], {
				disabledWorkflowNames,
				workflowRecords,
			})
		} catch (error) {
			Logger.warn("[SdkController] Slash command resolution failed, using raw text:", error)
			return text
		}
	}

	/**
	 * Refresh the user-instruction watcher after remote config is (re)materialized
	 * so newly written workflows/skills/rules are picked up immediately rather than
	 * waiting on filesystem watch events.
	 */
	private async refreshUserInstructionWatchers(): Promise<void> {
		const servicePromise = this.userInstructionService
		if (!servicePromise) {
			return
		}
		try {
			const service = await servicePromise
			await Promise.all([service.refreshType("workflow"), service.refreshType("skill"), service.refreshType("rule")])
		} catch (error) {
			Logger.warn("[SdkController] Failed to refresh user instruction watchers:", error)
		}
	}

	/**
	 * Expand slash commands, then resolve `@` context mentions in user text
	 * before sending to the SDK.
	 *
	 * `parseMentions()` inlines file content (`@/path`), URL content
	 * (`@https://...`), diagnostics (`@problems`), git state (`@git-changes`),
	 * and commit info (`@hash`) into the prompt text. We do this here because
	 * the SDK's own mention enricher only handles simple `@path` file mentions
	 * and does not understand the webview's `@/path` format or special
	 * mentions, so the LLM would otherwise never see the referenced content.
	 */
	private async resolveContextMentions(text: string): Promise<string> {
		const withCommands = await this.resolveSlashCommands(text)

		// Quick check: skip mention parsing if there are no @ mentions
		if (!mentionRegexGlobal.test(withCommands)) {
			return withCommands
		}
		// Reset lastIndex since RegExp.test() advances it for global regexes
		mentionRegexGlobal.lastIndex = 0

		try {
			const cwd = await this.getWorkspaceRoot()
			const urlContentFetcher = new UrlContentFetcher()
			const workspaceManager = await this.ensureWorkspaceManager()
			const resolved = await parseMentions(withCommands, cwd, urlContentFetcher, undefined, workspaceManager)
			Logger.log(`[SdkController] Resolved context mentions (${withCommands.length} → ${resolved.length} chars)`)
			return resolved
		} catch (error) {
			Logger.error("[SdkController] Failed to resolve context mentions, using raw text:", error)
			return withCommands
		}
	}

	// ---- Workspace root resolution ----

	/**
	 * Get the user's workspace root directory.
	 *
	 * In VSCode this resolves to `vscode.workspace.workspaceFolders[0]` via
	 * `HostProvider.workspace.getWorkspacePaths()`. If no workspace folder is
	 * open, it falls back to the SDK's shared chat workspace (see
	 * getNoWorkspaceFallback).
	 * This avoids using the VS Code extension host's `process.cwd()` (often `/`),
	 * which produces invalid SDK workspace metadata with an empty hint.
	 */
	private async getWorkspaceRoot(): Promise<string> {
		try {
			const { paths } = await HostProvider.workspace.getWorkspacePaths({})
			const workspaceRoot = paths?.find((workspacePath) => workspacePath.trim().length > 0)
			if (workspaceRoot) {
				this.lastKnownWorkspaceRoot = workspaceRoot
				return workspaceRoot
			}
		} catch (error) {
			Logger.warn("[SdkController] Failed to get workspace paths, using the no-workspace fallback:", error)
		}
		this.lastKnownWorkspaceRoot = await this.getNoWorkspaceFallback()
		return this.lastKnownWorkspaceRoot
	}

	private noWorkspaceFallbackPromise?: Promise<string>

	/**
	 * Directory used when no workspace folder is open: the SDK's shared chat
	 * workspace (`~/.cline/data/workspaces/chat`, seeded with an AGENTS.md
	 * etiquette file), matching how the desktop app and CLI host sessions
	 * started without a project. Desktop is only a last resort when the chat
	 * workspace cannot be created. Memoized so repeated no-workspace calls
	 * don't re-touch the filesystem.
	 */
	private getNoWorkspaceFallback(): Promise<string> {
		this.noWorkspaceFallbackPromise ??= (async () => {
			try {
				return await ensureChatWorkspace()
			} catch (error) {
				Logger.warn("[SdkController] Failed to prepare the chat workspace, falling back to Desktop:", error)
				// Don't memoize the degraded result; retry the chat workspace next time.
				this.noWorkspaceFallbackPromise = undefined
				return getDesktopDir()
			}
		})()
		return this.noWorkspaceFallbackPromise
	}

	private async getRemoteConfigWorkspacePath(): Promise<string | undefined> {
		try {
			const { paths } = await HostProvider.workspace.getWorkspacePaths({})
			if (!paths.length) {
				return undefined
			}
			return resolveWorkspaceRootPath(paths, paths[0])
		} catch (error) {
			Logger.warn("[SdkController] Failed to get workspace paths for remote config, using global fallback:", error)
			return undefined
		}
	}

	// ---- Session event subscription ----

	/**
	 * Subscribe to session events translated to ClineMessages.
	 * Returns an unsubscribe function.
	 */
	onSessionEvent(listener: SessionEventListener): () => void {
		return this.messages.onSessionEvent(listener)
	}

	/**
	 * Cline Cubed: Plan or Act for the focused chat (each chat has its own); before the chat store
	 * exists, the stored mode.
	 */
	private focusedChatMode(): "plan" | "act" {
		if (this.chatModes) {
			return this.chatModes.getMode(this.task?.taskId)
		}
		return this.stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
	}

	/**
	 * Get the active API provider for the current mode.
	 */
	private getActiveProviderId(): string | undefined {
		try {
			const apiConfig = this.stateManager.getApiConfiguration()
			const mode = this.focusedChatMode()
			return mode === "plan" ? apiConfig.planModeApiProvider : apiConfig.actModeApiProvider
		} catch {
			return undefined
		}
	}

	private getTaskModelId(): string | undefined {
		const modelId = this.task?.api?.getModel?.().id?.trim()
		return modelId && modelId !== "unknown" ? modelId : undefined
	}

	private getSessionProviderId(sessionId?: string): string | undefined {
		const activeSession = this.sessions.getActiveSession()
		if (sessionId && activeSession?.sessionId !== sessionId) {
			return undefined
		}
		// Cline Cubed: the start config first. A Plan/Act switch rebuilds the session under the same id,
		// and the stored manifest keeps naming the provider the chat was FIRST started with.
		const providerId =
			activeSession?.startConfig?.providerId?.trim() || activeSession?.startResult?.manifest?.provider?.trim()
		return providerId && providerId !== "unknown" ? providerId : undefined
	}

	private getSessionModelId(sessionId?: string): string | undefined {
		const activeSession = this.sessions.getActiveSession()
		if (sessionId && activeSession?.sessionId !== sessionId) {
			return undefined
		}
		// Cline Cubed: the start config first, as in getSessionProviderId.
		const modelId = activeSession?.startConfig?.modelId?.trim() || activeSession?.startResult?.manifest?.model?.trim()
		return modelId && modelId !== "unknown" ? modelId : undefined
	}

	private beginProviderFailureTelemetryTurn(): void {
		this.providerFailureTelemetryTurnGate.beginTurn()
	}

	/**
	 * Cline Cubed: the provider a chat runs on: the one its live session was last started with, else
	 * the provider set for that chat's own mode. Stock Cline asked the active provider, which with
	 * several chats open is the provider of the chat in front's mode, not the chat's.
	 *
	 * The start config comes first: a Plan/Act switch rebuilds the session under the same id, and the
	 * stored manifest keeps naming the provider the chat was FIRST started with.
	 */
	private chatProviderId(sessionId?: string): string | undefined {
		const session = sessionId ? this.sessions.getLiveSession(sessionId) : this.sessions.getActiveSession()
		const fromSession = session?.startConfig?.providerId?.trim() || session?.startResult?.manifest?.provider?.trim()
		if (fromSession && fromSession !== "unknown") {
			return fromSession
		}
		try {
			const apiConfig = this.stateManager.getApiConfiguration()
			const mode = this.chatModes ? this.chatModes.getMode(sessionId ?? this.task?.taskId) : this.focusedChatMode()
			return mode === "plan" ? apiConfig.planModeApiProvider : apiConfig.actModeApiProvider
		} catch {
			return undefined
		}
	}

	/**
	 * Cline Cubed: the model a chat runs on: the task's own model when the chat is the focused task (a
	 * model changed mid-task shows there first), else the model its live session was last started with.
	 */
	private chatModelId(sessionId: string): string | undefined {
		if (this.task?.taskId === sessionId) {
			const taskModelId = this.getTaskModelId()
			if (taskModelId) {
				return taskModelId
			}
		}
		const session = this.sessions.getLiveSession(sessionId)
		const modelId = session?.startConfig?.modelId?.trim() || session?.startResult?.manifest?.model?.trim()
		return modelId && modelId !== "unknown" ? modelId : undefined
	}

	/** Cline Cubed: whether a chat runs on a provider that uses Cline account sign-in. */
	private isClineManagedProviderForChat(sessionId?: string): boolean {
		return isClineManagedProvider(this.chatProviderId(sessionId))
	}

	/**
	 * Cline Cubed: drops the sign-in retry a clear makes stale: the named chat's, when a chat is ended,
	 * and the one kept for a chat that never started, which a new chat replaces.
	 */
	private forgetClineAuthRetryPrompts(endSessionId?: string): void {
		if (endSessionId) {
			this.pendingClineAuthRetryPrompts.delete(endSessionId)
		}
		this.pendingClineAuthRetryPrompts.delete(NO_CHAT_RETRY_KEY)
	}

	private captureProviderFailure(event: ProviderFailureTelemetry): void {
		const ulid = event.sessionId ?? this.task?.taskId ?? this.sessions.getActiveSession()?.sessionId
		if (!ulid) {
			return
		}
		if (
			event.failurePhase === PROVIDER_FAILURE_PHASE.STREAMING &&
			!this.providerFailureTelemetryTurnGate.shouldCaptureStreamingFailure()
		) {
			return
		}

		const provider = event.providerId ?? this.getSessionProviderId(event.sessionId) ?? "unknown"
		const model = event.modelId ?? this.getSessionModelId(event.sessionId) ?? this.getTaskModelId() ?? "unknown"
		const clineError = ClineError.transform(event.error, model, provider)

		telemetryService.captureProviderApiError({
			ulid,
			model,
			provider,
			errorMessage: clineError.message || String(event.error),
			errorStatus: clineError.status,
			requestId: clineError.requestId,
			errorType: event.errorType,
			failurePhase: event.failurePhase,
			// Every event here is a failure the user actually saw: transient
			// errors are retried inside the provider layer before any event
			// reaches this adapter, and recoverable in-run notices are filtered
			// out upstream. The legacy extension applies the same
			// surfaced-failures-only rule at its emission sites, so the A/B
			// cohorts compare directly with no query-side filtering.
		})
	}

	private emitClineAuthErrorWithTelemetry(task?: string, sessionId?: string): void {
		this.emitClineAuthError(task, sessionId)
		this.captureProviderFailure({
			sessionId: sessionId ?? this.task?.taskId,
			error: CLINE_ACCOUNT_AUTH_ERROR_MESSAGE,
			providerId: this.chatProviderId(sessionId),
			errorType: PROVIDER_FAILURE_ERROR_TYPE.AUTH,
			failurePhase: PROVIDER_FAILURE_PHASE.PREFLIGHT,
		})
	}

	/**
	 * Emit a proper auth error for the 'cline' provider when the user is not
	 * logged in. The message sequence drives ErrorRow to render the
	 * "Sign in to Cline" button.
	 *
	 * Message sequence:
	 *   1. say:'task'           – the user's message text
	 *   2. say:'api_req_started' – opens the API request row
	 *   3. ask:'api_req_failed'  – ClineError JSON → ErrorRow renders auth UI
	 *
	 * Cline Cubed: `sessionId` names the chat that failed; the rows, its phase and its retry are that
	 * chat's. Without it (a new chat's first message, before any session exists) no chat can hold the
	 * rows: the request that starts a chat does not say which tab it came from, and stock Cline's rows
	 * landed in whichever chat was started last. That case gets VS Code's own message instead.
	 */
	private emitClineAuthError(task?: string, sessionId?: string): void {
		const retryKey = sessionId ?? NO_CHAT_RETRY_KEY
		if (task === undefined) {
			this.pendingClineAuthRetryPrompts.delete(retryKey)
		} else {
			this.pendingClineAuthRetryPrompts.set(retryKey, task)
		}

		if (!sessionId) {
			this.offerClineSignInForNewChat(task).catch((error) => {
				Logger.error("[SdkController] Cline sign-in message for a new chat failed:", error)
			})
			return
		}

		const ts = Date.now()

		const clineError = new ClineError(
			{ message: CLINE_ACCOUNT_AUTH_ERROR_MESSAGE, status: 401 },
			undefined, // modelId
			"cline",
		)
		const serializedError = clineError.serialize()

		const failedAskTs = ts + 2
		const messages: ClineMessage[] = [
			{
				ts,
				type: "say",
				say: "task",
				text: task ?? "",
				partial: false,
			},
			{
				ts: ts + 1,
				type: "say",
				say: "api_req_started",
				text: JSON.stringify({
					streamingFailedMessage: serializedError,
				} satisfies ClineApiReqInfo),
				partial: false,
			},
			{
				ts: failedAskTs,
				type: "ask",
				ask: "api_req_failed",
				text: serializedError,
				partial: false,
			},
		]

		this.writeClineErrorRows(messages, failedAskTs, sessionId)
	}

	/**
	 * Cline Cubed: a new chat's first message on Cline's provider, with no Cline sign-in. VS Code's own
	 * message offers the sign-in; once it is under way, a second message sends the kept prompt as a
	 * new chat. A chat started in the meantime drops the kept prompt (`forgetClineAuthRetryPrompts`),
	 * so a late click sends nothing.
	 */
	private async offerClineSignInForNewChat(prompt?: string): Promise<void> {
		const signIn = "Sign in to Cline"
		const choice = (
			await HostProvider.window.showMessage({
				type: ShowMessageType.ERROR,
				message: "This chat uses Cline's provider, and you are not signed in to Cline.",
				options: { items: [signIn] },
			})
		).selectedOption
		if (choice !== signIn) {
			return
		}
		await this.authService.createAuthRequest()
		if (!prompt) {
			return
		}
		const send = "Send message"
		const sendChoice = (
			await HostProvider.window.showMessage({
				type: ShowMessageType.INFORMATION,
				message: "When you have signed in to Cline, send the message you typed as a new chat.",
				options: { items: [send] },
			})
		).selectedOption
		if (sendChoice !== send || this.pendingClineAuthRetryPrompts.get(NO_CHAT_RETRY_KEY) !== prompt) {
			return
		}
		this.pendingClineAuthRetryPrompts.delete(NO_CHAT_RETRY_KEY)
		await this.initTask(prompt)
	}

	/**
	 * Cline Cubed: puts a Cline sign-in or credits failure into the chat that failed: its phase (its own
	 * tracker, and "Notify me"), its rows and its state. With no chat named, stock Cline's targets: the
	 * focused tracker and the active session.
	 */
	private writeClineErrorRows(messages: ClineMessage[], failedAskTs: number, sessionId?: string): void {
		if (sessionId) {
			this.setPhaseForSession("error", failedAskTs, sessionId)
		} else {
			this.turnStateTracker.set("error", failedAskTs)
		}

		this.messages.appendAndEmit(messages, {
			type: "status",
			payload: {
				sessionId: sessionId ?? this.sessions.getActiveSession()?.sessionId ?? "",
				status: "error",
			},
		})

		this.postStateToWebview(sessionId).catch(() => {})
	}

	/**
	 * Check if an error message indicates an insufficient credits / balance error
	 * by reshaping it into ClineError format and inspecting the result.
	 */
	private isClineBalanceError(errorMessage: string): boolean {
		try {
			const shaped = JSON.parse(reshapeErrorForWebview({ message: errorMessage }))
			return shaped.code === "insufficient_credits"
		} catch {
			return false
		}
	}

	/**
	 * Emit a balance error for the 'cline' provider when the user has insufficient
	 * credits. Produces the same message sequence as emitClineAuthError so the
	 * webview renders the "Buy Credits" button via CreditLimitError.
	 *
	 * Message sequence:
	 *   1. say:'api_req_started' – streamingFailedMessage holds the ClineError JSON
	 *   2. ask:'api_req_failed'  – ClineError JSON → ErrorRow renders balance UI
	 */
	private emitClineBalanceError(rawErrorMessage: string, sessionId?: string): void {
		const ts = Date.now()

		// reshapeErrorForWebview extracts structured fields from the SDK error
		// message (which may be plain text or embedded JSON) and produces the
		// ClineError-serialized JSON that the webview's ErrorRow expects.
		const serializedError = reshapeErrorForWebview({
			message: rawErrorMessage,
		})

		const failedAskTs = ts + 1
		const messages: ClineMessage[] = [
			{
				ts,
				type: "say",
				say: "api_req_started",
				text: JSON.stringify({
					streamingFailedMessage: serializedError,
				} satisfies ClineApiReqInfo),
				partial: false,
			},
			{
				ts: failedAskTs,
				type: "ask",
				ask: "api_req_failed",
				text: serializedError,
				partial: false,
			},
		]

		this.writeClineErrorRows(messages, failedAskTs, sessionId)
	}

	// ---- Task lifecycle ----

	async initTask(
		prompt?: string,
		images?: string[],
		files?: string[],
		historyItem?: HistoryItem,
		taskSettings?: Partial<Settings>,
		/** Cline Cubed: the profile, and its effort, chosen in the chat's tab before its first message. */
		chosenProfile?: { name: string; effort?: string },
	): Promise<string | undefined> {
		await this.waitForInitialRemoteConfig()
		// A new task is starting — the agent is about to stream. This write covers the FOCUSED
		// tracker only, for identity-less consumers (the new task becomes the focused one moments
		// later, in the coordinator's createAndSetTask). The phase the webview actually renders is
		// per-session, and the task-start coordinator stamps it the moment the session id is
		// minted — this line does not reach the webview and must not be mistaken for doing so.
		this.turnStateTracker.set("streaming")
		// Clear the previous turn's completion signal so this turn's phase is computed fresh.
		this.messageTranslatorState.clearTurnOutcome()
		// Cline Cubed: a chat resumed from history brings its name; a brand new one has none.
		this.activeTaskCustomTitle = historyItem?.title
		return this.taskStart.initTask(prompt, images, files, historyItem, taskSettings, chosenProfile)
	}

	/**
	 * Cline Cubed: close ONE session by id — the in-chat close control's path.
	 *
	 * Ends that session (stopping its stream if it is mid-turn) and, when it happens to be the
	 * focused one, clears the focused-task pointer. Other chats are untouched: their sessions,
	 * proxies and translators live in per-session maps keyed by id, and per-session bookkeeping
	 * is dropped by onSessionEnded.
	 */
	async closeSession(sessionId: string, options: { awaitStop?: boolean } = {}): Promise<void> {
		await this.sessions.endSession("closeSession", { sessionId, awaitStop: options.awaitStop })
		if (this.task?.taskId === sessionId) {
			this.task = undefined
			this.turnStateTracker.set("idle")
		}
		await this.postStateToWebview()
	}

	/**
	 * Cline Cubed: apply a mutation to EVERY live task proxy, each resolved by its own id —
	 * plus the focused proxy when it is a non-live chat merely on screen (its shim/settings
	 * feed UI and telemetry reads, and it was always covered before). A settings change is a
	 * statement about the account, not about whichever chat is in front: per the approved
	 * 2026-08-30 rule, a config event acts on the named session, every session, or none —
	 * never "whichever is focused" — and it applies immediately, not on some later turn.
	 */
	/** Cline Cubed: the ids of every LIVE session — read-only, e.g. for a dialog naming the
	 *  blast radius of a destructive action before it runs. */
	liveSessionIds(): string[] {
		return this.sessions.getLiveSessionIds()
	}

	/** Cline Cubed: whether this chat's session is in the middle of a turn. A chat not live is not running. */
	isSessionRunning(sessionId: string): boolean {
		return !!this.sessions.getLiveSession(sessionId)?.isRunning
	}

	applyToLiveTasks(fn: (task: TaskProxy) => void): void {
		const applied = new Set<string>()
		for (const sessionId of this.sessions.getLiveSessionIds()) {
			const task = this.taskProxies.get(sessionId)
			if (task) {
				fn(task)
				applied.add(task.taskId)
			}
		}
		if (this.task && !applied.has(this.task.taskId)) {
			fn(this.task)
		}
	}

	/**
	 * Cline Cubed: end EVERY live session, each by its own id through the funnel — the
	 * reset-everything semantics. "Everything" means every session, named; never "whichever
	 * was focused" (no session action without a session id, 2026-08-31). Each stop is awaited
	 * so end times land before whatever destructive step follows (state reset, bulk delete).
	 */
	async endAllSessions(reason: string): Promise<void> {
		for (const sessionId of this.sessions.getLiveSessionIds()) {
			await this.sessions.endSession(reason, { awaitStop: true, sessionId })
		}
		this.task = undefined
		this.turnStateTracker.set("idle")
	}

	/**
	 * Cline Cubed: the task proxy for a specific session.
	 *
	 * Chats run side by side, so anything addressed to a conversation resolves it by session id
	 * rather than reading the focused chat. Returns undefined when that session is not resident.
	 */
	/**
	 * Cline Cubed: the translator for a session — created on first use, sharing the process-wide
	 * minter. Omitting `sessionId` returns the default translator.
	 */
	getTranslatorFor(sessionId?: string): MessageTranslatorState {
		if (!sessionId) {
			return this.messageTranslatorState
		}
		let translator = this.translatorStates.get(sessionId)
		if (!translator) {
			translator = new MessageTranslatorState(
				this.messageTranslatorState.getMinter(),
				// Cline Cubed: this chat's own provider and model tag its error rows, so a Buy Credits or
				// Sign in row in a chat behind another names the chat's provider, not the one in front's.
				() => this.chatProviderId(sessionId),
				// Cline Cubed: this session's own mode styles its completion row.
				() => this.chatModes.getMode(sessionId),
				() => this.lastKnownWorkspaceRoot,
				() => this.chatModelId(sessionId),
			)
			this.translatorStates.set(sessionId, translator)
		}
		return translator
	}

	/** Cline Cubed: drop a finished session's translator. */
	private disposeTranslatorFor(sessionId: string): void {
		this.translatorStates.delete(sessionId)
	}

	getTaskForSession(sessionId: string): TaskProxy | undefined {
		return this.taskProxies.get(sessionId)
	}

	/** Cline Cubed: the named chat's own proxy; with no chat named, the focused chat's. */
	private taskForSessionOrFocused(sessionId?: string): TaskProxy | undefined {
		if (!sessionId) {
			return this.task
		}
		return this.taskProxies.get(sessionId) ?? (this.task?.taskId === sessionId ? this.task : undefined)
	}

	/** Cline Cubed: the total cost recorded across the chat history, for a paired device's usage view. */
	async getAllChatsCost(): Promise<number> {
		const items = await this.taskHistory.listHistory({ hydrate: false })
		return items.reduce((sum, item) => sum + (sessionHistoryRecordToHistoryItem(item).totalCost || 0), 0)
	}

	/**
	 * Cline Cubed: what a paired device is shown of one chat — the messages the chat panel holds, whether
	 * the model is working, and the chat's name. A chat that is not loaded shows its stored messages;
	 * a message sent to it from the page loads it, as a reply typed in VS Code does.
	 */
	async getRemoteChatView(sessionId: string): Promise<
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
	> {
		const task = this.taskProxies.get(sessionId) ?? (this.task?.taskId === sessionId ? this.task : undefined)
		const item = await this.taskHistory.findHistoryItem(sessionId).catch(() => undefined)
		if (!task && !item) {
			return undefined
		}
		// The name as stored: for a chat open in VS Code, `findHistoryItem` answers from the live
		// session's in-memory copy, which never learns of a rename, so a renamed chat would reach the
		// relay and the phone under its first prompt.
		const stored = await this.taskHistory.findStoredHistoryItem(sessionId).catch(() => undefined)
		const phase: TurnPhase = this.getTurnStateTrackerFor(sessionId).currentPhase
		// A chat loaded nowhere (after the extension host restarted, say) is shown from its stored
		// messages, the ones opening it from History shows, rather than as an empty chat.
		let messages: ClineMessage[]
		if (task) {
			this.storedChatViews.delete(sessionId)
			messages = [...(task.messageStateHandler?.getClineMessages?.() ?? [])]
		} else {
			messages = await this.storedMessagesForRemote(sessionId)
		}
		const metrics = getApiMetrics(messages)
		const isActive = this.task?.taskId === sessionId
		return {
			messages,
			// The same figure VS Code's chat header shows as the context in use.
			contextUsed: getLastApiReqTotalTokens(messages),
			usage: {
				tokensIn: metrics.totalTokensIn,
				tokensOut: metrics.totalTokensOut,
				cacheWrites: metrics.totalCacheWrites ?? 0,
				cacheReads: metrics.totalCacheReads ?? 0,
				cost: metrics.totalCost,
			},
			running:
				(this.backgroundCommandRunning && this.backgroundCommandTaskId === sessionId) ||
				(isActive && this.foregroundCommands.isRunning),
			isActive,
			working: phase === "streaming",
			title: stored ? chatDisplayTitle(stored) : item ? chatDisplayTitle(item) : "",
			// The folder's own name, for the page's header; the full path never leaves this machine.
			workspace: item?.cwdOnTaskInitialization
				? (item.cwdOnTaskInitialization.split(/[\\/]/).filter(Boolean).pop() ?? "")
				: "",
		}
	}

	/**
	 * Cline Cubed: told each time a chat is started or resumed in this window, with the chat's id. Remote
	 * Control uses it to make this window the one that answers the chat from a paired device.
	 */
	private chatOpenedListener?: (sessionId: string) => void
	setChatOpenedListener(listener: (sessionId: string) => void): void {
		this.chatOpenedListener = listener
	}

	/** Cline Cubed: told each time a chat's turn phase is set, for the notifications. No id: the focused chat's. */
	private turnPhaseListener?: (sessionId: string | undefined, phase: TurnPhase, anchorTs?: number) => void
	setTurnPhaseListener(listener: (sessionId: string | undefined, phase: TurnPhase, anchorTs?: number) => void): void {
		this.turnPhaseListener = listener
	}

	/**
	 * Cline Cubed: a shared chat's name, as `getRemoteChatView` gives it, and whether it is the chat open in
	 * this window's chat view, without reading its messages. The relay's list of shared chats is built from
	 * this for every shared chat, on each share, unshare and rename and every 5 seconds.
	 */
	async getRemoteChatName(sessionId: string): Promise<{ title: string; isActive: boolean } | undefined> {
		const task = this.taskProxies.get(sessionId) ?? (this.task?.taskId === sessionId ? this.task : undefined)
		// The name as stored, as in `getRemoteChatView`; the history item only when nothing is stored.
		const stored = await this.taskHistory.findStoredHistoryItem(sessionId).catch(() => undefined)
		const item = stored ? undefined : await this.taskHistory.findHistoryItem(sessionId).catch(() => undefined)
		if (!task && !stored && !item) {
			return undefined
		}
		return {
			title: stored ? chatDisplayTitle(stored) : item ? chatDisplayTitle(item) : "",
			isActive: this.task?.taskId === sessionId,
		}
	}

	/**
	 * Cline Cubed: a chat loaded nowhere, as its stored messages. The relay asks for a shared chat's
	 * view every half second, so what was read is kept for `STORED_CHAT_VIEW_MS`; nothing in this window
	 * writes a chat that is loaded nowhere. Only the few most recent are kept, so a long chat's messages
	 * are not held for every chat ever asked about.
	 */
	private async storedMessagesForRemote(sessionId: string): Promise<ClineMessage[]> {
		const kept = this.storedChatViews.get(sessionId)
		if (kept && Date.now() - kept.readAt < STORED_CHAT_VIEW_MS) {
			return [...kept.messages]
		}
		let messages: ClineMessage[] = []
		try {
			messages = this.messages.finalizeMessagesForSave(await this.taskHistory.getClineMessages(sessionId))
		} catch (error) {
			Logger.warn(`[RemoteControl] Could not read the stored messages of chat ${sessionId}: ${String(error)}`)
		}
		this.storedChatViews.delete(sessionId)
		this.storedChatViews.set(sessionId, { messages, readAt: Date.now() })
		while (this.storedChatViews.size > STORED_CHAT_VIEWS_KEPT) {
			const oldest = this.storedChatViews.keys().next().value
			if (oldest === undefined) {
				break
			}
			this.storedChatViews.delete(oldest)
		}
		return [...messages]
	}

	async reinitExistingTaskFromId(taskId: string): Promise<void> {
		await this.waitForInitialRemoteConfig()
		// The reinstated session's own phase and turn outcome — plus the focused tracker, which
		// identity-less consumers read (reinit focuses the session it revives).
		this.turnStateTracker.set("streaming")
		this.getTurnStateTrackerFor(taskId).set("streaming")
		this.getTranslatorFor(taskId).clearTurnOutcome()
		this.messageTranslatorState.clearTurnOutcome()
		await this.taskStart.reinitExistingTaskFromId(taskId)
	}

	async cancelTask(sessionId?: string): Promise<void> {
		// Fence first: mark resumable before aborting so any straggler events from the aborted
		// turn land on the wrong side of the UI mode. (Full fence-before-abort epoch bump lands
		// in S6; this sets the authoritative phase now.)
		// Cline Cubed: `sessionId` names the chat being cancelled — its own phase, its own
		// session. Omitted = the focused session (surface-less legacy callers).
		this.setPhaseForSession("resumable", undefined, sessionId)
		await this.taskControl.cancelTask(sessionId)
	}

	async cancelBackgroundCommand(): Promise<void> {
		stubWarn("cancelBackgroundCommand")
	}

	/**
	 * "Proceed While Running": detach every in-flight foreground terminal
	 * command. Each pending run_commands call returns its partial output plus
	 * the log file path the remaining output is redirected to, and the agent
	 * turn continues while the commands keep running in their terminals.
	 */
	async proceedWhileRunningCommand(): Promise<void> {
		const detached = this.foregroundCommands.proceedWhileRunning()
		if (detached === 0) {
			Logger.warn("[SdkController] proceedWhileRunningCommand: No foreground command is running")
		}
	}

	async cancelQueuedPrompt(promptId: string): Promise<void> {
		const trimmedPromptId = promptId.trim()
		if (!trimmedPromptId) {
			Logger.warn("[SdkController] cancelQueuedPrompt: Missing prompt id")
			return
		}

		const activeSession = this.sessions.getActiveSession()
		if (!activeSession) {
			Logger.warn("[SdkController] cancelQueuedPrompt: No active session")
			return
		}

		const result = await activeSession.sdkHost.pendingPrompts("delete", {
			sessionId: activeSession.sessionId,
			promptId: trimmedPromptId,
		})
		if (!result.removed) {
			Logger.warn(`[SdkController] cancelQueuedPrompt: Prompt not found: ${trimmedPromptId}`)
		}
		await this.postStateToWebview()
	}

	/**
	 * Manually compact (condense) the active task's conversation. Triggered by
	 * the compact button and the `/compact` (alias `/smol`) slash command.
	 * Mirrors the CLI's `/compact` local command: runs an SDK manual compaction
	 * and persists the compaction sidecar so the model's working context is
	 * reduced on the next turn and later resumes.
	 */
	async compactTask(): Promise<void> {
		await this.compaction.compactTask()
	}

	async clearTask(options: { endSessionId?: string } = {}): Promise<void> {
		this.forgetClineAuthRetryPrompts(options.endSessionId)
		// No active task — UI returns to idle (input enabled, no buttons/thinking).
		this.turnStateTracker.set("idle")
		// Cline Cubed: a clear ends a session ONLY when the caller names it (`endSessionId`).
		// Without an id this clears the task VIEW and ends nothing — there is no
		// focused-session fallback, so bare clearTask can no longer kill whichever chat the
		// user happened to have in front (no session action without a session id, 2026-08-31).
		await this.taskControl.clearTask(options)
		await this.postStateToWebview()
	}

	async handleTaskCreation(prompt: string): Promise<void> {
		await this.initTask(prompt)
	}

	/**
	 * Send a follow-up message to the active session.
	 * This is the "askResponse" equivalent — continues the conversation.
	 *
	 * Like initTask(), this is fire-and-forget: core.send() blocks until
	 * the agent turn completes, but events stream in real-time via the
	 * subscription. We do NOT await the send — the gRPC handler needs to
	 * return immediately so the webview stays responsive.
	 */
	async askResponse(prompt?: string, images?: string[], files?: string[], targetSessionId?: string): Promise<void> {
		// Cline Cubed: the retry of a "Sign in to Cline" row is the clicked chat's own.
		const respondingTask = this.taskForSessionOrFocused(targetSessionId)
		const retryKey = respondingTask?.taskId
		const retryPrompt = retryKey === undefined ? undefined : this.pendingClineAuthRetryPrompts.get(retryKey)
		if (
			retryKey !== undefined &&
			retryPrompt !== undefined &&
			respondingTask?.taskState?.askResponse === "yesButtonClicked"
		) {
			this.pendingClineAuthRetryPrompts.delete(retryKey)
			await this.initTask(retryPrompt, images, files)
			return
		}

		// Cline Cubed: a response belongs to the chat that asked, so phase + state updates are
		// scoped to that session rather than to whichever chat is focused.
		const phaseTracker = this.getTurnStateTrackerFor(targetSessionId)
		const turnStateBefore = phaseTracker.get()

		// Answering an ask / continuing after completion / resuming a cancelled task all kick off a
		// new agent turn — move the authoritative phase to "streaming" so the footer shows
		// Thinking + Cancel (and not the stale resumable/completed/awaiting_followup buttons or the
		// scroll-arrow default). Mirrors initTask(). The webview gates turnState by seq, and the
		// session-event coordinator will set the terminal phase (completed/awaiting_followup/error)
		// when this turn ends.
		this.setPhaseForSession("streaming", undefined, targetSessionId)
		// Clear the previous turn's completion signal so this new turn's phase is computed fresh —
		// on the TARGET session's own translator, not the focused chat's.
		this.getTranslatorFor(targetSessionId).clearTurnOutcome()
		// The webview only learns the phase through a full state post. Without one here it would
		// keep the stale terminal phase (and hide the thinking indicator) until the first session
		// event of the new turn posts state — a visible delay after every follow-up/approval.
		this.postStateToWebview(targetSessionId).catch((error) => {
			Logger.error("[SdkController] Failed to post state after askResponse phase change:", error)
		})
		const askingTask = targetSessionId ? this.taskProxies.get(targetSessionId) : this.task
		await this.followups.askResponse(
			prompt,
			images,
			files,
			askingTask?.taskState?.askResponse,
			turnStateBefore.phase,
			targetSessionId,
		)
	}

	async editMessageAndRegenerate(input: {
		messageTs: number
		text: string
		images?: string[]
		files?: string[]
		restoreWorkspace?: boolean
		/** Cline Cubed: the chat the edited message belongs to, the one its tab shows. */
		sessionId?: string
	}): Promise<string | undefined> {
		const editedText = input.text.trim()
		if (!editedText && (input.images?.length ?? 0) === 0 && (input.files?.length ?? 0) === 0) {
			throw new Error("Edited message cannot be empty")
		}

		// Cline Cubed: a named chat is edited by its own id, never through the chat most recently
		// started, which can be another chat (or the one an earlier edit in this tab regenerated).
		const sourceTabSession = input.sessionId
		const activeSession = sourceTabSession ? this.sessions.getLiveSession(sourceTabSession) : this.sessions.getActiveSession()
		const currentTask = sourceTabSession
			? (this.taskProxies.get(sourceTabSession) ?? (this.task?.taskId === sourceTabSession ? this.task : undefined))
			: this.task
		if (!currentTask) {
			throw new Error(
				sourceTabSession
					? "This chat is not loaded in this window. Open it again from History, then edit."
					: "No active task to edit",
			)
		}

		const clineMessages = currentTask.messageStateHandler.getClineMessages()
		const targetIndex = clineMessages.findIndex((message) => message.ts === input.messageTs)
		if (targetIndex === -1) {
			throw new Error("Message to edit was not found")
		}
		const targetMessage = clineMessages[targetIndex]
		if (targetMessage.type !== "say" || (targetMessage.say !== "task" && targetMessage.say !== "user_feedback")) {
			throw new Error("Only user messages can be edited")
		}

		const userOrdinal = clineMessages
			.slice(0, targetIndex + 1)
			.filter((message) => message.type === "say" && (message.say === "task" || message.say === "user_feedback")).length
		const canRestoreWorkspace = getCheckpointRunCountForMessage(clineMessages, targetIndex) !== undefined
		const sourceSessionId = activeSession?.sessionId ?? currentTask.taskId
		let sdkMessages: SdkUserMessage[]
		let tempHost: VscodeSessionHost | undefined
		const sessionHost = activeSession?.sdkHost ?? (tempHost = await this.createRemoteConfigAwareSessionHost())
		try {
			sdkMessages = (await sessionHost.readMessages(sourceSessionId)) as SdkUserMessage[]
			const sdkTargetIndex = findSdkUserMessageIndexByOrdinal(sdkMessages, userOrdinal)
			if (sdkTargetIndex === -1) {
				throw new Error("Could not map edited message to persisted conversation history")
			}
			const checkpointRunCount = getSdkCheckpointRunCountForMessageIndex(sdkMessages, sdkTargetIndex)

			const initialMessages = sdkMessages.slice(0, sdkTargetIndex) as Parameters<
				VscodeSessionHost["start"]
			>[0]["initialMessages"]
			const firstUserMessage = sdkMessages.find(
				(message) => message.role === "user" && !!extractSdkUserText(message) && !isSyntheticSdkUserMessage(message),
			)
			// Cline Cubed: the stored first message is what the model was sent: the person's text in
			// its wrapper, with the notices added for the model (the mode notice, the consent
			// reminder). The forked chat's first prompt is what the person typed, as a chat shows it.
			const firstPrompt =
				formatDisplayUserInput(extractSdkUserText(firstUserMessage ?? {})) || clineMessages[0]?.text || editedText
			const historyTitle = userOrdinal === 1 ? editedText : firstPrompt
			const fallbackCwd = await this.getWorkspaceRoot()
			const [sessionRecord, historyItem, storedSourceItem, storedChats] = await Promise.all([
				sessionHost.get(sourceSessionId).catch(() => undefined),
				this.taskHistory.findHistoryItem(currentTask.taskId).catch(() => undefined),
				this.taskHistory.findStoredHistoryItem(sourceSessionId).catch(() => undefined),
				this.taskHistory.listHistory({ hydrate: false }).catch(() => []),
			])
			// Cline Cubed: the forked chat is named after the chat it came from, with "(forked N)".
			const forkName = nextForkName(
				storedSourceItem?.title?.trim() || nameFromFirstMessage(firstPrompt),
				storedChats.map((chat) => metadataString(chat.metadata, "customTitle")),
			)
			const cwd =
				sessionRecord?.cwd?.trim() ||
				sessionRecord?.workspaceRoot?.trim() ||
				historyItem?.cwdOnTaskInitialization?.trim() ||
				fallbackCwd
			// Cline Cubed: the edited chat's own mode, carried to the session the edit starts.
			const sourceModeState = this.chatModes.get(sourceSessionId)
			const mode = sourceModeState.mode
			// Cline Cubed: and its own profiles, so the session the edit starts runs on the same setup.
			const sourceProfiles = await this.chatProfiles.load(sourceSessionId)
			const config = await this.sessionConfigBuilder.build({ cwd, mode, prompt: historyTitle, sessionId: sourceSessionId })
			if (usesClineAccountAuth(config.providerId) && !config.apiKey) {
				this.emitClineAuthErrorWithTelemetry(editedText, sourceSessionId)
				return undefined
			}

			const resolvedPrompt = await this.resolveContextMentions(editedText)
			const startInput = {
				...buildStartSessionInput(config, { prompt: historyTitle, cwd, mode }),
				initialMessages,
				sessionMetadata: {
					title: historyTitle,
					modelId: config.modelId,
					...(checkpointRunCount
						? { checkpoint: createRestoredCheckpointMetadata(sessionRecord, checkpointRunCount) }
						: {}),
				},
			}

			if (input.restoreWorkspace) {
				if (activeSession?.isRunning) {
					throw new Error("Wait for the current run to finish before restoring workspace changes")
				}
				if (!canRestoreWorkspace || checkpointRunCount === undefined) {
					throw new Error("Workspace restore is only available for messages that started an agent run")
				}
				await sessionHost.restore({
					sessionId: sourceSessionId,
					checkpointRunCount,
					cwd,
					restore: {
						messages: false,
						workspace: true,
						omitCheckpointMessageFromSession: true,
					},
				})
			}

			// The edit supersedes the old session — settle any pending tool
			// approval / ask_question exactly like cancelTask does. Without this,
			// the old run stays suspended forever on a promise nothing can
			// resolve, and the stale parked resolver intercepts later responses.
			// Scoped to the session being replaced; other chats' pendings stay live.
			this.interactions.clearPending("Superseded by an edited message", sourceSessionId)

			const { startResult, sdkHost } = await this.sessions.startNewSession(startInput)
			this.chatModes.hold(startResult.sessionId, sourceModeState)
			this.chatModes.persist(startResult.sessionId)
			this.chatProfiles.hold(startResult.sessionId, sourceProfiles)
			this.chatProfiles.persist(startResult.sessionId)

			this.turnStateTracker.set("streaming")
			this.messageTranslatorState.clearTurnOutcome()
			this.resetMessageTranslatorAndFence()

			const task = createTaskProxy(
				startResult.sessionId,
				(text?: string, images?: string[], files?: string[], proxySessionId?: string) =>
					this.askResponse(text, images, files, proxySessionId ?? startResult.sessionId),
				(proxySessionId?: string) => this.cancelTask(proxySessionId ?? startResult.sessionId),
			)
			this.task = task
			// Cline Cubed: the regenerated chat is registered like every other chat this window starts,
			// and the tab that showed the edited chat now shows it. The edited chat keeps its own record
			// and stays in History as it was.
			this.taskProxies.set(startResult.sessionId, task)
			this.chatOpenedListener?.(startResult.sessionId)
			const editedInSurface = chatSurfaceForSession(sourceSessionId)
			if (editedInSurface) {
				bindChatSurfaceToSession(editedInSurface, startResult.sessionId)
			}

			const newHistoryItem = createHistoryItemFromSession(startResult.sessionId, historyTitle, config.modelId, cwd)
			await this.taskHistory.updateTaskHistoryItem(newHistoryItem)
			// Cline Cubed: the name is stored as the chat's own name, the way a rename is, so the
			// tab, its header and the chats list all show it.
			await this.taskHistory.setTaskTitle(startResult.sessionId, forkName)
			this.activeTaskCustomTitle = forkName
			notifyChatTitleChanged(startResult.sessionId)

			const visibleMessages = clineMessages.slice(0, targetIndex)
			if (visibleMessages.length > 0) {
				task.messageStateHandler.addMessages(visibleMessages)
			}
			const editedAt = Date.now()
			task.messageStateHandler.addMessages([
				{
					ts: editedAt,
					// Cline Cubed: this message is added here, not through the message coordinator
					// that stamps every other one, so it is given its time here.
					createdAt: editedAt,
					type: "say",
					say: userOrdinal === 1 ? "task" : "user_feedback",
					text: editedText,
					images: input.images,
					files: input.files,
					partial: false,
				},
			])
			await this.postStateToWebview()

			this.sessions.fireAndForgetSend(sdkHost, startResult.sessionId, resolvedPrompt, input.images, input.files)
			return startResult.sessionId
		} finally {
			await tempHost?.dispose("editMessageAndRegenerate")
		}
	}

	async restoreCheckpoint(input: { checkpointRunCount: number; restoreType: ClineCheckpointRestore }): Promise<void> {
		const restoreMessages = input.restoreType === "task" || input.restoreType === "taskAndWorkspace"
		const restoreWorkspace = input.restoreType === "workspace" || input.restoreType === "taskAndWorkspace"
		const checkpointRunCount = Number(input.checkpointRunCount)
		if (!Number.isInteger(checkpointRunCount) || checkpointRunCount < 1) {
			throw new Error("checkpointRunCount must be a positive integer")
		}

		const activeSession = this.sessions.getActiveSession()
		const currentTask = this.task
		if (!activeSession || !currentTask) {
			throw new Error("No active task to restore")
		}
		if (activeSession.isRunning) {
			await this.cancelTask(activeSession.sessionId)
		}

		const currentMessages = currentTask.messageStateHandler.getClineMessages()
		const target = restoreMessages ? findVisibleCheckpointUserMessageByRun(currentMessages, checkpointRunCount) : undefined
		if (restoreMessages && !target) {
			throw new Error(`Could not find user message for checkpoint run ${checkpointRunCount}`)
		}

		const cwd = await this.getWorkspaceRoot()
		// Cline Cubed: the restored chat keeps its own mode on the session the restore starts.
		const sourceModeState = this.chatModes.get(activeSession.sessionId)
		const mode = sourceModeState.mode
		const firstUserMessage = currentMessages.find(isVisibleCheckpointUserMessage)
		const restoredText = target?.message.text ?? ""
		const historyTitle = checkpointRunCount === 1 ? restoredText : firstUserMessage?.text || restoredText
		// Cline Cubed: and its own profiles, so the session the restore starts runs on the same setup.
		const sourceProfiles = await this.chatProfiles.load(activeSession.sessionId)
		const config = restoreMessages
			? await this.sessionConfigBuilder.build({ cwd, mode, prompt: historyTitle, sessionId: activeSession.sessionId })
			: undefined
		if (config && usesClineAccountAuth(config.providerId) && !config.apiKey) {
			this.emitClineAuthErrorWithTelemetry(restoredText, activeSession.sessionId)
			return
		}

		const startInput = config
			? {
					...buildStartSessionInput(config, { prompt: historyTitle, cwd, mode }),
					sessionMetadata: {
						title: historyTitle,
						modelId: config.modelId,
					},
				}
			: undefined

		const restored = await this.sessions.restoreActiveSession({
			sessionId: activeSession.sessionId,
			checkpointRunCount,
			cwd,
			restore: {
				messages: restoreMessages,
				workspace: restoreWorkspace,
				omitCheckpointMessageFromSession: true,
			},
			...(startInput ? { start: startInput } : {}),
		})

		if (!restoreMessages) {
			await this.postStateToWebview()
			return
		}

		if (!restored.sessionId || !restored.startResult || !target) {
			throw new Error("Checkpoint restore did not return a new session")
		}
		this.chatModes.hold(restored.sessionId, sourceModeState)
		this.chatModes.persist(restored.sessionId)
		this.chatProfiles.hold(restored.sessionId, sourceProfiles)
		this.chatProfiles.persist(restored.sessionId)

		this.turnStateTracker.set("idle")
		this.messageTranslatorState.clearTurnOutcome()
		this.resetMessageTranslatorAndFence()

		const task = createTaskProxy(
			restored.sessionId,
			(text?: string, images?: string[], files?: string[], proxySessionId?: string) =>
				this.askResponse(text, images, files, proxySessionId ?? restored.sessionId),
			(proxySessionId?: string) => this.cancelTask(proxySessionId ?? restored.sessionId),
		)
		this.task = task

		const newHistoryItem = createHistoryItemFromSession(restored.sessionId, historyTitle, config?.modelId ?? "", cwd)
		await this.taskHistory.updateTaskHistoryItem(newHistoryItem)

		const visibleMessages = currentMessages.slice(0, target.index)
		if (visibleMessages.length > 0) {
			this.messages.replaceMessages(visibleMessages)
		}

		this.checkpointRestoreInput = {
			text: restoredText,
			images: target.message.images ?? [],
			files: target.message.files ?? [],
			sessionId: restored.sessionId,
		}
		await this.postStateToWebview()
	}

	/**
	 * Diffs the latest checkpoint — snapshotted when the user's last message
	 * started a run — against the current working tree. Returns undefined when
	 * no checkpoint exists (e.g. the workspace is not a git repository).
	 * Throws when there is no task at all.
	 */
	private async computeLatestCheckpointChanges(): Promise<CompareCheckpointResult["diffs"] | undefined> {
		const activeSession = this.sessions.getActiveSession()
		const sessionId = activeSession?.sessionId ?? this.task?.taskId
		if (!sessionId) {
			throw new Error("No active task to show changes for")
		}
		// After a window reload the latest task is shown from history without a
		// live session, so fall back to a temporary host for the comparison.
		let tempHost: VscodeSessionHost | undefined
		const sessionHost = activeSession?.sdkHost ?? (tempHost = await this.createRemoteConfigAwareSessionHost())
		try {
			if (!sessionHost.compareCheckpoint) {
				throw new Error("This session host does not support checkpoint comparison")
			}

			const sessionRecord = await sessionHost.get(sessionId)
			const latestCheckpoint = readSessionCheckpointHistory(sessionRecord).reduce(
				(latest, entry) => (!latest || entry.runCount > latest.runCount ? entry : latest),
				undefined as ReturnType<typeof readSessionCheckpointHistory>[number] | undefined,
			)
			if (!latestCheckpoint) {
				return undefined
			}

			const cwd = sessionRecord?.cwd?.trim() || sessionRecord?.workspaceRoot?.trim() || (await this.getWorkspaceRoot())
			const { diffs } = await sessionHost.compareCheckpoint({
				sessionId,
				checkpointRunCount: latestCheckpoint.runCount,
				cwd,
			})
			return diffs
		} finally {
			await tempHost?.dispose("viewLatestCheckpointChanges")
		}
	}

	/**
	 * Whether "Fork Chat and Restore Files" can restore the workspace for the user message with the
	 * given ts: the message started a run, and that run's checkpoint is in the chat's record. Cline
	 * Cubed: answered for the chat named by `sessionId`, the one the message's tab shows, never
	 * through the chat most recently started. A failed lookup answers false.
	 */
	async hasWorkspaceCheckpointForMessage(messageTs: number, sessionId?: string): Promise<boolean> {
		const liveSession = sessionId ? this.sessions.getLiveSession(sessionId) : this.sessions.getActiveSession()
		const currentTask = sessionId
			? (this.taskProxies.get(sessionId) ?? (this.task?.taskId === sessionId ? this.task : undefined))
			: this.task
		if (!currentTask) {
			return false
		}
		const clineMessages = currentTask.messageStateHandler.getClineMessages()
		const targetIndex = clineMessages.findIndex((message) => message.ts === messageTs)
		if (targetIndex === -1 || getCheckpointRunCountForMessage(clineMessages, targetIndex) === undefined) {
			return false
		}
		const userOrdinal = clineMessages.slice(0, targetIndex + 1).filter(isVisibleCheckpointUserMessage).length
		const chatId = liveSession?.sessionId ?? currentTask.taskId
		let tempHost: VscodeSessionHost | undefined
		try {
			const sessionHost = liveSession?.sdkHost ?? (tempHost = await this.createRemoteConfigAwareSessionHost())
			// The stored transcript is written after a turn is reported done, so the live conversation
			// is read first, as the edit itself reads it.
			const [sessionRecord, sdkMessages] = await Promise.all([
				sessionHost.get(chatId),
				(sessionHost.readLiveMessages?.(chatId) ?? sessionHost.readMessages(chatId)) as Promise<SdkUserMessage[]>,
			])
			const sdkIndex = findSdkUserMessageIndexByOrdinal(sdkMessages, userOrdinal)
			if (sdkIndex === -1) {
				return false
			}
			const runCount = getSdkCheckpointRunCountForMessageIndex(sdkMessages, sdkIndex)
			return (
				runCount !== undefined &&
				findCheckpointForRun(readSessionCheckpointHistory(sessionRecord), runCount) !== undefined
			)
		} catch (error) {
			Logger.debug(`[SdkController] Failed to look up the workspace checkpoint for message ${messageTs}: ${error}`)
			return false
		} finally {
			try {
				await tempHost?.dispose("workspaceCheckpointForMessage")
			} catch (error) {
				Logger.debug(`[SdkController] Failed to dispose the workspace checkpoint host: ${error}`)
			}
		}
	}

	/**
	 * Gates the "View Changes" button on the completion row: the number of
	 * files changed since the latest checkpoint, or 0 when nothing can be
	 * compared (no task, no checkpoint, comparison failure).
	 */
	async getLatestCheckpointChangesCount(): Promise<number> {
		try {
			return (await this.computeLatestCheckpointChanges())?.length ?? 0
		} catch (error) {
			Logger.debug(`[SdkController] Failed to count latest checkpoint changes: ${error}`)
			return 0
		}
	}

	/**
	 * "View Changes" on the completion row: opens a multi-file diff of
	 * everything that changed between the latest checkpoint — snapshotted when
	 * the user's last message started this run — and the current working tree.
	 */
	async viewLatestCheckpointChanges(): Promise<void> {
		const diffs = await this.computeLatestCheckpointChanges()
		if (diffs === undefined) {
			HostProvider.window.showMessage({
				type: ShowMessageType.INFORMATION,
				message: "No checkpoint was taken for this task. Checkpoints require the workspace to be a git repository.",
			})
			return
		}
		if (diffs.length === 0) {
			HostProvider.window.showMessage({
				type: ShowMessageType.INFORMATION,
				message: "No file changes found since your last message.",
			})
			return
		}

		await HostProvider.diff.openMultiFileDiff({
			title: "Changes since your last message",
			diffs: diffs.map((diff) => ({
				filePath: diff.filePath,
				leftContent: diff.leftContent,
				rightContent: diff.rightContent,
			})),
		})
	}

	/**
	 * Show a task from history by loading its messages.
	 * This does NOT start inference — it just loads the task for viewing.
	 *
	 * IMPORTANT: We do NOT call clearTask() here because clearTask() sets
	 * this.task = undefined and may trigger async operations (session stop/dispose)
	 * that race with the new task proxy creation. If any of those async operations
	 * trigger postStateToWebview() while this.task is undefined, the webview
	 * receives a state with no currentTaskItem/clineMessages and flashes back
	 * to the welcome screen (S6-6/S6-23 fix).
	 *
	 * Instead, we:
	 * 1. Silently tear down the active session (unsubscribe + stop in background)
	 * 2. Create the new task proxy with loaded messages BEFORE any state push
	 * 3. Only then push state to the webview
	 *
	 * Delegates straight to the coordinator (including the history lookup) so
	 * the "latest selection wins" generation is allocated synchronously at the
	 * moment of the request — awaiting the lookup here first would let a
	 * stalled older request grab a NEWER generation than a later selection and
	 * replace it.
	 */
	async showTaskWithId(taskId: string): Promise<TaskResponse> {
		const historyItem = await this.taskControl.showTaskWithId(taskId)
		if (!historyItem) {
			throw new Error(`Task not found in history: ${taskId}`)
		}
		// Cline Cubed: carry the chat's own name into the header of the surface that just opened it.
		this.activeTaskCustomTitle = historyItem.title
		return historyItemToTaskResponse(historyItem)
	}

	// ---- Mode switching ----

	/** Cline Cubed: `sessionId` names the chat to switch; the focused chat when none is named. */
	async togglePlanActMode(modeToSwitchTo: Mode, chatContent?: ChatContent, sessionId?: string): Promise<boolean> {
		return this.mode.togglePlanActMode(modeToSwitchTo, chatContent, sessionId)
	}

	/**
	 * Cline Cubed: a chat's own mode — Plan or Act and its five auto-approve options. With no chat
	 * named, the focused chat's; with no chat at all, the mode a new chat starts with.
	 */
	getChatModeState(sessionId?: string): ChatModeState {
		return this.chatModes.get(sessionId || this.task?.taskId)
	}

	/**
	 * Cline Cubed: a chat's own mode, read from its record when it is not held yet (a chat not open in
	 * VS Code, shared to a paired device).
	 */
	async loadChatModeState(sessionId: string): Promise<ChatModeState> {
		return this.chatModes.load(sessionId)
	}

	/** Cline Cubed: the mode a new chat starts with (the mode most recently chosen in any chat). */
	getNewChatModeState(): ChatModeState {
		return this.chatModes.defaultState()
	}

	/** Cline Cubed: the stored auto-approval settings with a chat's own five options in them. */
	getChatAutoApproval(sessionId?: string): AutoApprovalSettings {
		return this.chatModes.autoApprovalFor(sessionId || this.task?.taskId)
	}

	/**
	 * Cline Cubed: sets ONE chat's mode — its five options, and Plan or Act. The options change at
	 * once; a change of Plan or Act rebuilds that chat's session as the Plan/Act switch always has,
	 * and returns whether the typed message was taken (as the switch does). With no chat named and
	 * none focused, only the mode a new chat starts with is set.
	 */
	async setChatModeState(sessionId: string | undefined, next: ChatModeState, chatContent?: ChatContent): Promise<boolean> {
		const targetId = sessionId || this.task?.taskId
		const current = this.chatModes.get(targetId)
		this.chatModes.set(targetId, { mode: current.mode, actions: next.actions })
		let consumed = false
		if (next.mode !== current.mode) {
			consumed = await this.mode.togglePlanActMode(next.mode, chatContent, targetId)
		} else {
			await this.postStateToWebview(targetId)
		}
		return consumed
	}

	/** Cline Cubed: sets only the mode a new chat starts with; no chat is changed. */
	async setNewChatModeState(state: ChatModeState): Promise<void> {
		this.chatModes.set(undefined, state)
		await this.postStateToWebview()
	}

	/**
	 * Cline Cubed: the mode a new chat starts with — the one its panel chose before the chat existed
	 * (sent in the new chat's task settings), else the mode most recently chosen in any chat.
	 */
	private newChatModeState(taskSettings?: Partial<Settings>): ChatModeState {
		const fallback = this.chatModes.defaultState()
		const mode = taskSettings?.mode === "plan" || taskSettings?.mode === "act" ? taskSettings.mode : fallback.mode
		const actions = taskSettings?.autoApprovalSettings?.actions
			? modeActionsFrom(taskSettings.autoApprovalSettings.actions)
			: fallback.actions
		return { mode, actions }
	}

	// ---- Telemetry ----

	async updateTelemetrySetting(telemetrySetting: TelemetrySetting): Promise<void> {
		setTelemetryOptOutGlobally(telemetrySetting === "disabled", { telemetry: this.sdkTelemetry.telemetry })
		// Mirror to StateManager for existing VS Code services during the transition.
		this.stateManager.setGlobalState("telemetrySetting", telemetrySetting)
		await this.postStateToWebview()
	}

	// ---- Auth callbacks ----

	async handleSignOut(): Promise<void> {
		const sessionProviderId = this.getSessionProviderId() ?? this.getActiveProviderId()
		// Capture before deauth nulls the auth info, so the per-org config cache
		// (which can hold enterprise secrets) is actually deleted on sign-out.
		const organizationId = this.authService.getActiveOrganizationId() ?? undefined
		await this.taskControl.cancelClineTaskOnSignOut(isClineManagedProvider(sessionProviderId))
		await this.authService.handleDeauth(LogoutReason.USER_INITIATED)
		// Invalidate BEFORE clearing: a refresh that already fetched under the
		// signed-in identity must not republish the policy (and re-create the
		// secret-bearing caches) after the clear. The clear itself runs under the
		// same publication lock refreshes use, so it cannot interleave either.
		this.remoteConfigRefreshCoordinator.invalidate()
		await clearSdkRemoteConfig(this, {
			workspacePath: await this.getRemoteConfigWorkspacePath(),
			organizationId,
		})
		await this.postStateToWebview()
	}

	async handleOcaSignOut(): Promise<void> {
		await this.ocaAuthService.handleDeauth(LogoutReason.USER_INITIATED)
		await this.postStateToWebview()
	}

	async handleAuthCallback(customToken: string, provider: string | null = null): Promise<void> {
		await this.authService.handleAuthCallback(customToken, provider ?? "cline")
		// Fetch remote config immediately after login so enterprise policies
		// (provider lockdown, MCP servers, OTel, etc.) are applied right away.
		await this.refreshRemoteConfig()
		await this.postStateToWebview()
	}

	async handleOcaAuthCallback(code: string, state: string): Promise<void> {
		await this.ocaAuthService.handleAuthCallback(code, state)
		await this.postStateToWebview()
	}

	// ---- Provider auth callbacks ----

	private persistProviderApiKeyFromState(provider: string): void {
		const providerId = parseProviderId(provider)
		const apiKey = this.providerConfigStore.read(providerId).apiKey

		if (!apiKey) {
			Logger.warn(`[SdkController] No API key found after ${provider} auth callback`)
			return
		}

		this.providerConfigStore.write(providerId, { apiKey })
	}

	async handleOpenRouterCallback(code: string): Promise<void> {
		await this.authService.handleOpenRouterCallback(code)
		this.persistProviderApiKeyFromState("openrouter")
		await this.postStateToWebview()
	}

	async handleRequestyCallback(code: string): Promise<void> {
		await this.authService.handleRequestyCallback(code)
		this.persistProviderApiKeyFromState("requesty")
		await this.postStateToWebview()
	}

	async handleHicapCallback(code: string): Promise<void> {
		await this.authService.handleHicapCallback(code)
		this.persistProviderApiKeyFromState("hicap")
		await this.postStateToWebview()
	}

	async getTaskHistory(request: GetTaskHistoryRequest): Promise<TaskHistoryArray> {
		const { favoritesOnly, currentWorkspaceOnly, searchQuery, sortBy } = request
		const limit = request.limit > 0 ? Math.min(request.limit, 100) : 50
		const offset = request.offset > 0 ? request.offset : 0
		const workspacePath = currentWorkspaceOnly ? await this.getWorkspaceRoot() : undefined
		const sessionHistory = await this.taskHistory.listHistory({
			hydrate: false,
			limit: limit + 1,
			offset,
		})

		let filteredTasks = sessionHistory.filter((item) => {
			const ts = dateStringToTimestamp(item.updatedAt ?? item.endedAt ?? item.startedAt)
			const task = metadataString(item.metadata, "title") ?? item.prompt ?? ""

			if (!ts || !task) {
				return false
			}

			const isFavorited =
				metadataBoolean(item.metadata, "isFavorited") ?? metadataBoolean(item.metadata, "is_favorited") ?? false
			if (favoritesOnly && !isFavorited) {
				return false
			}

			if (currentWorkspaceOnly && workspacePath) {
				const sessionWorkspacePath = item.cwd ?? item.workspaceRoot
				if (!sessionWorkspacePath || !arePathsEqual(sessionWorkspacePath, workspacePath)) {
					return false
				}
			}

			return true
		})

		if (searchQuery) {
			const query = searchQuery.toLowerCase()
			filteredTasks = filteredTasks.filter((item) => {
				const task = metadataString(item.metadata, "title") ?? item.prompt ?? ""
				return task.toLowerCase().includes(query)
			})
		}

		filteredTasks.sort((a, b) => {
			switch (sortBy) {
				case "oldest":
					return (
						dateStringToTimestamp(a.updatedAt ?? a.endedAt ?? a.startedAt) -
						dateStringToTimestamp(b.updatedAt ?? b.endedAt ?? b.startedAt)
					)
				case "mostExpensive":
					return (metadataNumber(b.metadata, "totalCost") ?? 0) - (metadataNumber(a.metadata, "totalCost") ?? 0)
				case "mostTokens":
					return (
						(metadataNumber(b.metadata, "tokensIn") ?? 0) +
						(metadataNumber(b.metadata, "tokensOut") ?? 0) +
						(metadataNumber(b.metadata, "cacheWrites") ?? 0) +
						(metadataNumber(b.metadata, "cacheReads") ?? 0) -
						((metadataNumber(a.metadata, "tokensIn") ?? 0) +
							(metadataNumber(a.metadata, "tokensOut") ?? 0) +
							(metadataNumber(a.metadata, "cacheWrites") ?? 0) +
							(metadataNumber(a.metadata, "cacheReads") ?? 0))
					)
				default:
					return (
						dateStringToTimestamp(b.updatedAt ?? b.endedAt ?? b.startedAt) -
						dateStringToTimestamp(a.updatedAt ?? a.endedAt ?? a.startedAt)
					)
			}
		})

		const hasMore = sessionHistory.length > limit
		const tasks = filteredTasks.slice(0, limit).map((item) => {
			const metadata = item.metadata
			return {
				id: item.sessionId,
				task: formatDisplayUserInput(metadataString(metadata, "title") ?? item.prompt ?? ""),
				ts: dateStringToTimestamp(item.updatedAt ?? item.endedAt ?? item.startedAt),
				isFavorited: metadataBoolean(metadata, "isFavorited") ?? metadataBoolean(metadata, "is_favorited") ?? false,
				size: metadataNumber(metadata, "size") ?? 0,
				totalCost: metadataNumber(metadata, "totalCost") ?? 0,
				tokensIn: metadataNumber(metadata, "tokensIn") ?? 0,
				tokensOut: metadataNumber(metadata, "tokensOut") ?? 0,
				cacheWrites: metadataNumber(metadata, "cacheWrites") ?? 0,
				cacheReads: metadataNumber(metadata, "cacheReads") ?? 0,
				modelId: item.model || metadataString(metadata, "modelId") || "",
				isLegacy:
					metadataBoolean(metadata, "legacyTask") === true ||
					metadataBoolean(metadata, "migratedFromLegacyTask") === true,
				// Cline Cubed: the chat's own name when it has been renamed; empty means it is
				// still shown by its first prompt.
				title: metadataString(metadata, "customTitle") ?? "",
			}
		})

		if (offset === 0 && !favoritesOnly && this.task?.taskId && !tasks.some((task) => task.id === this.task?.taskId)) {
			const taskMessage = this.task.messageStateHandler
				.getClineMessages()
				.find((message) => message.type === "say" && message.say === "task" && message.text)
			const matchesSearch = !searchQuery || taskMessage?.text?.toLowerCase().includes(searchQuery.toLowerCase())
			if (taskMessage?.text && matchesSearch) {
				tasks.unshift({
					id: this.task.taskId,
					task: formatDisplayUserInput(taskMessage.text),
					ts: taskMessage.ts || Date.now(),
					isFavorited: false,
					size: 0,
					totalCost: 0,
					tokensIn: 0,
					tokensOut: 0,
					cacheWrites: 0,
					cacheReads: 0,
					modelId: this.task.api?.getModel?.().id ?? "",
					isLegacy: false,
					// Cline Cubed: this branch injects the in-flight task, which by its own guard
					// is NOT yet in the history list — so it cannot have been renamed. Empty means
					// it shows by its first prompt.
					title: "",
				})
			}
		}

		return TaskHistoryArray.create({ tasks: tasks.slice(0, limit), hasMore })
	}

	async exportTaskWithId(id: string): Promise<void> {
		const taskDirPath = await this.taskHistory.getTaskDirPath(id)
		if (!taskDirPath) {
			throw new Error(`Task not found in history: ${id}`)
		}

		await fs.access(taskDirPath)
		Logger.log(`[EXPORT] Opening task directory: ${taskDirPath}`)
		const open = (await import("open")).default
		await open(taskDirPath)
	}

	async deleteTaskFromState(id: string): Promise<void> {
		await this.taskHistory.deleteTaskFromState(id)
	}

	/**
	 * Cline Cubed: end and evict the sessions whose history is about to be bulk-deleted —
	 * each LIVE one ended by its own id through the funnel (honest end stamp, awaited so the
	 * write lands before the rows vanish), and each surface showing one sent to its Home so
	 * nobody is left typing into a deleted chat. Sessions NOT in the set (e.g. preserved
	 * favorites) keep streaming, untouched. This runs only AFTER the user confirms — the old
	 * shape bare-cleared the focused session before even asking, ending a chat the user then
	 * chose not to delete.
	 */
	private async endAndEvictDeletedSessions(deletedIds: string[]): Promise<void> {
		const deleted = new Set(deletedIds)
		for (const sessionId of this.sessions.getLiveSessionIds()) {
			if (deleted.has(sessionId)) {
				await this.sessions.endSession("deleteAllTaskHistory", { awaitStop: true, sessionId })
			}
		}
		for (const id of deletedIds) {
			evictSessionFromItsSurface(id)
		}
		if (this.task && deleted.has(this.task.taskId)) {
			this.task = undefined
			this.turnStateTracker.set("idle")
		}
	}

	async deleteAllTaskHistory(): Promise<DeleteAllTaskHistoryCount> {
		const taskHistory = await this.taskHistory.listHistory({ hydrate: false })
		const totalTasks = taskHistory.length
		const isFavorited = (task: (typeof taskHistory)[number]) =>
			metadataBoolean(task.metadata, "isFavorited") ?? metadataBoolean(task.metadata, "is_favorited") ?? false

		// Cline Cubed: the dialog names its blast radius. Deleting history is not only about
		// records — chats currently open land on their Home, and chats mid-turn are stopped.
		const anyOpen = taskHistory.some((task) => chatSurfaceForSession(task.sessionId) !== undefined)
		const anyRunning = this.sessions.getLiveSessionIds().length > 0
		const impact =
			anyOpen || anyRunning ? " Deleted chats that are open will be closed; any still running will be stopped." : ""
		const userChoice = (
			await HostProvider.window.showMessage(
				ShowMessageRequest.create({
					type: ShowMessageType.WARNING,
					message: `What would you like to delete?${impact}`,
					options: {
						modal: true,
						items: ["Delete All Except Favorites", "Delete Everything"],
					},
				}),
			)
		).selectedOption

		if (userChoice === undefined) {
			return DeleteAllTaskHistoryCount.create({ tasksDeleted: 0 })
		}

		if (userChoice === "Delete All Except Favorites") {
			const hasFavoritedTasks = taskHistory.some(isFavorited)

			if (hasFavoritedTasks) {
				await this.endAndEvictDeletedSessions(
					taskHistory.filter((task) => !isFavorited(task)).map((task) => task.sessionId),
				)
				const tasksDeleted = await this.taskHistory.deleteAllTaskHistory({
					preserveFavorites: true,
				})
				await this.postStateToWebview()
				return DeleteAllTaskHistoryCount.create({ tasksDeleted })
			}

			const answer = (
				await HostProvider.window.showMessage({
					type: ShowMessageType.WARNING,
					message: "No favorited tasks found. Would you like to delete all tasks anyway?",
					options: {
						modal: true,
						items: ["Delete All Tasks"],
					},
				})
			).selectedOption

			if (answer === undefined) {
				return DeleteAllTaskHistoryCount.create({ tasksDeleted: 0 })
			}
		}

		await this.endAndEvictDeletedSessions(taskHistory.map((task) => task.sessionId))
		const tasksDeleted = await this.taskHistory.deleteAllTaskHistory()
		await this.postStateToWebview()
		return DeleteAllTaskHistoryCount.create({
			tasksDeleted: tasksDeleted || totalTasks,
		})
	}

	async updateTaskHistory(item: HistoryItem): Promise<void> {
		await this.taskHistory.updateTaskHistory(item)
	}

	/**
	 * Cline Cubed: rename a chat. A blank title clears the name and restores the first prompt.
	 * Delegated straight to the history layer, whose `setTaskTitle` is the only writer that does
	 * not also rewrite the stored prompt.
	 */
	/** Cline Cubed: a quiet informational line in one chat (`say: "notice"`), shown but never sent to the model. */
	addChatNotice(sessionId: string, text: string): void {
		this.messages.emitHookMessage({ ts: Date.now(), type: "say", say: "notice", text, partial: false }, sessionId)
	}

	/** Cline Cubed: a message with this text, coming to this chat, was sent from this paired device (Remote Control). */
	noteNextMessageFrom(sessionId: string, deviceName: string, text: string): void {
		this.messages.noteNextMessageFrom(sessionId, deviceName, text)
		if (sessionId && deviceName) {
			// Kept in the chat's stored record too, so the device survives a reload.
			void this.taskHistory
				.rememberSentFrom(sessionId, { text: text.trim(), at: Date.now(), device: deviceName })
				.catch((error) => Logger.warn(`[SdkController] Could not keep a message's device for ${sessionId}:`, error))
		}
	}

	async setTaskTitle(taskId: string, title: string): Promise<void> {
		await this.taskHistory.setTaskTitle(taskId, title)
		if (taskId === this.task?.taskId) {
			const trimmed = title.trim()
			this.activeTaskCustomTitle = trimmed ? trimmed : undefined
		}
		// Anything outside a webview that carries this chat's name in its own chrome — an editor
		// tab title — hears about it here and re-resolves the name for itself.
		notifyChatTitleChanged(taskId)
		await this.postStateToWebview()
	}

	/**
	 * Cline Cubed: store a name generated from a chat's first prompt — AS A RENAME, through
	 * `setTaskTitle`, so it reaches every surface a typed name reaches. The one difference from
	 * a typed name: this refuses when the chat already has one, which is what lets a rename made
	 * while the request was in flight win.
	 *
	 * The check reads the chat's record AS STORED, not the live session's in-memory copy: a
	 * rename is written to the row, and the in-memory copy does not learn of it until the SDK's
	 * own next metadata write, so reading that copy would miss exactly the rename this guard
	 * exists to honour.
	 */
	async applyGeneratedChatName(taskId: string, name: string): Promise<void> {
		const item = await this.taskHistory.findStoredHistoryItem(taskId)
		if (!item) {
			// UNGATED: a name arrived for a chat that has no record — nothing can store it.
			Logger.warn(`Chat naming: no stored record for ${taskId}; "${name}" not stored`)
			return
		}
		if (item.title?.trim()) {
			Logger.debug(`Chat naming: ${taskId} already has a name; "${name}" dropped`)
			return
		}
		await this.setTaskTitle(taskId, name)
	}

	/**
	 * Cline Cubed: a chat's displayed name — its own name if it has been renamed, otherwise its
	 * first prompt. `undefined` when the chat is not in history (a brand-new chat that has not
	 * been saved yet), which callers render as their own default.
	 *
	 * Read from the record AS STORED (see `applyGeneratedChatName`): a name written while the
	 * chat is running lands on the row, and the live session's in-memory copy lags it, so the
	 * editor tab — which asks here — must read the row to show the name when it arrives.
	 */
	async getChatDisplayTitle(taskId: string): Promise<string | undefined> {
		try {
			const item = await this.taskHistory.findStoredHistoryItem(taskId)
			return item ? chatDisplayTitle(item) : undefined
		} catch {
			return undefined
		}
	}

	/** Cline Cubed: the active chat's own name for the state broadcast; undefined when unnamed. */
	getActiveTaskTitle(): string | undefined {
		return this.task?.taskId ? this.activeTaskCustomTitle : undefined
	}

	async toggleTaskFavorite(taskId: string, isFavorited: boolean): Promise<void> {
		const historyItem = await this.taskHistory.findHistoryItem(taskId)
		if (!historyItem) {
			Logger.log(`[toggleTaskFavorite] Task not found in history: ${taskId}`)
			return
		}

		// Cline Cubed: marking a chat a favourite says something ABOUT the chat; it is not work in
		// it. So it leaves the chat's last-used date alone and the list keeps its order.
		await this.taskHistory.updateTaskHistory(
			{
				...historyItem,
				isFavorited,
			},
			true,
		)
		await this.postStateToWebview()
	}

	// ---- Background command state ----

	updateBackgroundCommandState(running: boolean, taskId?: string): void {
		this.backgroundCommandRunning = running
		this.backgroundCommandTaskId = taskId
	}

	// ---- State management ----

	/**
	 * Request a webview state update.
	 *
	 * Callers fire this very frequently (notably the session event coordinator,
	 * once per streamed message/turn boundary), and each rebuild walks the full
	 * task history. StatePostDebouncer coalesces bursts into a single trailing
	 * rebuild to avoid hammering the extension host. The returned promise
	 * resolves once a snapshot reflecting this request has been shipped, or
	 * rejects if that rebuild failed.
	 */
	/**
	 * Cline Cubed: the turn-phase tracker for a given session (undefined = focused).
	 * Each live session gets its own tracker sharing the single id/seq/epoch authority.
	 */
	private getTurnStateTrackerFor(sessionId?: string): TurnStateTracker {
		if (!sessionId) {
			return this.turnStateTracker
		}
		let tracker = this.turnStateTrackers.get(sessionId)
		if (!tracker) {
			tracker = new TurnStateTracker(this.messageTranslatorState.getMinter(), `chat ${sessionId}`)
			this.turnStateTrackers.set(sessionId, tracker)
		}
		return tracker
	}

	postStateToWebview(sessionId?: string): Promise<void> {
		if (this.isDisposed) {
			return Promise.resolve()
		}
		return this.statePostDebouncer.post(sessionId)
	}

	/**
	 * Build the current ExtensionState for a session and push it to the webview immediately.
	 * `sessionId` targets that session's own snapshot (V7); undefined builds the focused one.
	 */
	private async flushStateToWebview(sessionId?: string): Promise<void> {
		// Import dynamically to avoid circular deps
		const { sendStateUpdate } = await import("@core/controller/state/subscribeToState")
		const state = await this.getStateToPostToWebview(sessionId)
		// Cline Cubed: every surface is served a snapshot for the session IT is showing, so an
		// update for one chat never blanks or overwrites another.
		await sendStateUpdate(state, sessionId, (surfaceSessionId) => this.getStateToPostToWebview(surfaceSessionId))
	}

	/**
	 * Reset the message translator's streaming state AND bump the conversation/replica fence
	 * (epoch). Called at every conversation boundary (task start/clear, history open, reinit,
	 * mode rebuild, new-session follow-up). Bumping the epoch BEFORE the new state is pushed
	 * means any straggler message/state from the previous task or render carries an older epoch
	 * and is dropped by the webview. Order matters: bump synchronously here, before any await.
	 *
	 * Cline Cubed: `sessionId` resets that session's OWN translator (chats run side by side, so
	 * a background chat's boundary must not clear the focused chat's streaming state); omitted
	 * resets the focused translator, exactly as before.
	 */
	resetMessageTranslatorAndFence(sessionId?: string): void {
		this.getTranslatorFor(sessionId).reset()
		this.messageTranslatorState.getMinter().bumpEpoch()
	}

	/**
	 * Cline Cubed: set a session's authoritative turn phase. Writes the session's own tracker,
	 * and — when that session is also the focused one — mirrors the focused tracker, which is
	 * what identity-less consumers (standalone host, CLI) read.
	 */
	private setPhaseForSession(phase: TurnPhase, anchorTs?: number, sessionId?: string): void {
		this.getTurnStateTrackerFor(sessionId).set(phase, anchorTs)
		if (sessionId && this.task?.taskId === sessionId) {
			this.turnStateTracker.set(phase, anchorTs)
		}
		this.tellTurnPhaseListener(phase, anchorTs, sessionId)
	}

	/**
	 * Cline Cubed: every phase a chat is given is told to the turn phase listener ("Notify me"). Called
	 * by `setPhaseForSession` and by the session event coordinator's own writer, which sets the end of
	 * every turn (completed, awaiting_followup, error) and writes the chat's tracker directly.
	 */
	private tellTurnPhaseListener(phase: TurnPhase, anchorTs?: number, sessionId?: string): void {
		try {
			this.turnPhaseListener?.(sessionId, phase, anchorTs)
		} catch (error) {
			Logger.error("[SdkController] The turn phase listener failed:", error)
		}
	}

	/**
	 * Cline Cubed: a resume was forced onto a NEW SDK session id. Re-key the bindings that still
	 * carry the previous id: alias the proxy under the new id (the old entry stays, so responses
	 * stamped with the history id still resolve to the same proxy) and move the chat-surface
	 * registry binding so state and transcript keep flowing to the surface showing this chat.
	 */
	private handleSessionIdChanged(previousSessionId: string, newSessionId: string, task: TaskProxy): void {
		this.taskProxies.set(newSessionId, task)
		this.chatOpenedListener?.(newSessionId)
		this.chatModes.rename(previousSessionId, newSessionId)
		this.chatProfiles.rename(previousSessionId, newSessionId)
		const surfaceId = chatSurfaceForSession(previousSessionId)
		if (surfaceId) {
			bindChatSurfaceToSession(surfaceId, newSessionId)
		}
	}

	async getStateToPostToWebview(sessionId?: string): Promise<ExtensionState> {
		// Build the base ExtensionState from StateManager, then layer the SDK's
		// task history on top. `sessionId` targets that session's own task proxy and turn
		// state; undefined builds the focused chat's snapshot. STRICT: a named session that has
		// no resident proxy builds with NO task — never the focused one, whose conversation
		// belongs to a different chat.
		const task = sessionId ? this.taskProxies.get(sessionId) : this.task
		try {
			syncTelemetrySettingFromSharedGlobalSettings(this.stateManager)
			const { getStateToPostToWebview: buildBaseState } = await import("@core/controller/state/getStateToPostToWebview")
			const state = await buildBaseState({
				task,
				stateManager: this.stateManager,
				mcpHub: this.mcpHub,
				// The active chat's own name — meaningful only when THIS snapshot is the focused
				// chat's (activeTaskCustomTitle tracks the focused task alone). A per-session
				// snapshot for another chat gets its name from currentTaskItem.title instead.
				...(!sessionId || sessionId === this.task?.taskId ? { getActiveTaskTitle: () => this.getActiveTaskTitle() } : {}),
				checkpointRestoreInput: this.checkpointRestoreInput,
				backgroundCommandRunning: this.backgroundCommandRunning,
				backgroundCommandTaskId: this.backgroundCommandTaskId,
				foregroundCommandRunning: this.foregroundCommands.isRunning,
				isRemoteConfigAvailable: this.isRemoteConfigAvailable,
				currentRemoteConfigRevision: this.currentRemoteConfigRevision,
				// Without this the webview always receives workspaceRoots: [] on the
				// SDK path (classic Controller exposes a public workspaceManager;
				// SdkController builds one lazily). The task-header working-directory
				// badge and anything else keyed on workspaceRoots depend on it.
				workspaceManager: await this.ensureWorkspaceManager(),
			})
			// Cline Cubed: this chat's own mode and auto-approve options; with no chat, the new-chat mode.
			state.chatModeDefault = this.chatModes.defaultState()
			const modeChatId = sessionId ?? task?.taskId
			if (modeChatId) {
				state.mode = (await this.chatModes.load(modeChatId)).mode
				state.autoApprovalSettings = this.chatModes.autoApprovalFor(modeChatId)
				// Cline Cubed: this chat's own profile for its mode; with none, it follows the default.
				state.chatProfile = await this.chatProfileView(modeChatId, state.mode)
			}
			const sdkTaskHistory = (await this.taskHistory.listHistory({ limit: 100, hydrate: false }))
				.map(sessionHistoryRecordToHistoryItem)
				.filter((item) => item.ts && item.task)
				.sort((a, b) => b.ts - a.ts)
			const legacyTaskHistory = state.taskHistory ?? []
			const mergedTaskHistoryById = new Map<string, HistoryItem>()

			// Keep the SDK records authoritative for migrated/new tasks, but append
			// legacy persisted history so pre-migration tasks still appear in the UI.
			for (const item of legacyTaskHistory) {
				mergedTaskHistoryById.set(item.id, item)
			}
			for (const item of sdkTaskHistory) {
				mergedTaskHistoryById.set(item.id, item)
			}

			// A just-started task may not be visible in SDK persisted history yet (the
			// history adapter can lag behind the active in-memory TaskProxy). Classic
			// state included the current task immediately, and the testing platform
			// asserts that taskHistory reflects newTask before the model turn completes.
			if (task?.taskId && !mergedTaskHistoryById.has(task.taskId)) {
				const taskMessage = task.messageStateHandler
					.getClineMessages()
					.find((message) => message.type === "say" && message.say === "task" && message.text)
				if (taskMessage?.text) {
					mergedTaskHistoryById.set(task.taskId, {
						id: task.taskId,
						ts: taskMessage.ts || Date.now(),
						task: taskMessage.text,
						tokensIn: 0,
						tokensOut: 0,
						cacheWrites: 0,
						cacheReads: 0,
						totalCost: 0,
						modelId: task.api?.getModel?.().id,
						cwdOnTaskInitialization: await this.getWorkspaceRoot(),
					})
				}
			}

			const processedTaskHistory = Array.from(mergedTaskHistoryById.values())
				.filter((item) => item.ts && item.task)
				.sort((a, b) => b.ts - a.ts)
				.slice(0, 100)

			let queuedPrompts: ExtensionState["queuedPrompts"] = []
			// V7: pending prompts belong to the session whose snapshot is being built.
			const promptSession = sessionId ? this.sessions.getLiveSession(sessionId) : this.sessions.getActiveSession()
			if (promptSession) {
				try {
					// Cline Cubed: a queued message is listed as the user typed it, without the
					// reminder and mode notice added for the model.
					queuedPrompts = (
						await promptSession.sdkHost.pendingPrompts("list", { sessionId: promptSession.sessionId })
					).map((queued) => ({ ...queued, prompt: stripModeNotices(queued.prompt) }))
				} catch (error) {
					Logger.error("[SdkController] Failed to list pending prompts for webview state:", error)
				}
			}

			// Stamp the snapshot with the current epoch and a fresh monotonic version, sampled
			// from the SAME counter that stamps messages. This lets the webview ignore stale
			// out-of-order state pushes and fence traffic from a previous task/render. Sampled
			// synchronously here (no await between sampling and return).
			const minter = this.messageTranslatorState.getMinter()
			// Cline Cubed: the three-answer contract (shared/conversation-snapshot.ts). A named
			// session whose conversation is not in hand is answered honestly — "loading" when a
			// load is in flight (with the chat's identity attached), the leave-alone form when
			// none is — NEVER a fabricated empty conversation, which renders as the Home screen
			// and is exactly how a reload used to blank a slow-loading chat.
			return applyConversationResidency(
				{
					...state,
					currentTaskItem: task?.taskId ? processedTaskHistory.find((item) => item.id === task?.taskId) : undefined,
					taskHistory: processedTaskHistory,
					// V7: the snapshot carries the SESSION's own turn phase.
					turnState: this.getTurnStateTrackerFor(sessionId).get(),
					queuedPrompts,
					// Cline Cubed: where compaction fires, as a share of the window (the context meter).
					compactionTriggerRatio: resolveCompactionTriggerTokens({ contextWindow: 1 }),
					stateVersion: minter.nextSeq(),
					epoch: minter.epoch,
				},
				{
					sessionId,
					resident: !!task,
					restoring: sessionId ? isSessionRestoring(sessionId) : false,
					historyItem: sessionId ? processedTaskHistory.find((item) => item.id === sessionId) : undefined,
				},
			)
		} catch (error) {
			Logger.error("[SdkController] Failed to get state for webview:", error)
			throw error
		}
	}

	// ---- Terminal settings ----

	/**
	 * Apply the user's terminal settings from StateManager to a terminal manager.
	 * Called once when the lazy terminal manager is first created, and can be
	 * called again when settings change at runtime.
	 */
	applyTerminalSettings(terminalManager: VscodeTerminalManager): void {
		const shellIntegrationTimeout = this.stateManager.getGlobalSettingsKey("shellIntegrationTimeout")
		if (shellIntegrationTimeout !== undefined) {
			terminalManager.setShellIntegrationTimeout(Number(shellIntegrationTimeout))
		}

		const terminalReuseEnabled = this.stateManager.getGlobalStateKey("terminalReuseEnabled")
		if (terminalReuseEnabled !== undefined) {
			terminalManager.setTerminalReuseEnabled(!!terminalReuseEnabled)
		}

		const defaultTerminalProfile = this.stateManager.getGlobalSettingsKey("defaultTerminalProfile")
		if (defaultTerminalProfile !== undefined && defaultTerminalProfile !== "") {
			terminalManager.setDefaultTerminalProfile(String(defaultTerminalProfile))
		}

		Logger.log(
			`[SdkController] Applied terminal settings: profile=${defaultTerminalProfile ?? "default"}, ` +
				`timeout=${shellIntegrationTimeout ?? 4000}, reuse=${terminalReuseEnabled ?? true}`,
		)
	}

	/**
	 * Get the terminal manager instance (if created).
	 * Used by updateSettings handlers to apply runtime changes.
	 */
	get terminalManager(): VscodeTerminalManager | undefined {
		return this._terminalManager
	}

	// ---- Workspace (kept from classic) ----

	private _workspaceManager?: WorkspaceRootManager
	private _workspaceManagerPathsKey?: string

	async ensureWorkspaceManager(): Promise<WorkspaceRootManager | undefined> {
		try {
			const { paths } = await HostProvider.workspace.getWorkspacePaths({})
			// When no workspace folder is open, fall back to the active session's
			// working directory (if known) or the shared chat workspace, the same
			// root getWorkspaceRoot() gives sessions. The legacy Controller always
			// seeded its manager with a fallback root (setupWorkspaceManager →
			// getCwd(getDesktopDir())), so @-mention file search kept working in
			// an empty window; returning undefined here instead made searchFiles
			// emit task.mention_failed (workspace_unavailable) with zero results.
			const validPaths = resolveWorkspaceManagerPaths(
				paths,
				this.lastKnownWorkspaceRoot ?? (await this.getNoWorkspaceFallback()),
			)
			if (validPaths.length === 0) {
				return undefined
			}
			// Rebuild only when the set of workspace folders changes
			const pathsKey = JSON.stringify(validPaths)
			if (!this._workspaceManager || this._workspaceManagerPathsKey !== pathsKey) {
				this._workspaceManager = await WorkspaceRootManager.fromPaths(validPaths)
				this._workspaceManagerPathsKey = pathsKey
			}
			return this._workspaceManager
		} catch (error) {
			Logger.warn("[SdkController] Failed to build workspace manager:", error)
			return undefined
		}
	}
}
