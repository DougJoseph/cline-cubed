// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below

import assert from "node:assert"
import * as vscode from "vscode"
import { Logger } from "@/shared/services/Logger"
import {
	bindChatSurfaceToSession,
	getActiveChatSurface,
	onChatSurfacesChanged,
	sessionForChatSurface,
} from "./core/controller/chat-surfaces"
import { sendAccountButtonClickedEvent } from "./core/controller/ui/subscribeToAccountButtonClicked"
import { sendHistoryButtonClickedEvent } from "./core/controller/ui/subscribeToHistoryButtonClicked"
import { sendMarketplaceButtonClickedEvent } from "./core/controller/ui/subscribeToMarketplaceButtonClicked"
import { sendMcpButtonClickedEvent } from "./core/controller/ui/subscribeToMcpButtonClicked"
import { sendSettingsButtonClickedEvent } from "./core/controller/ui/subscribeToSettingsButtonClicked"
import { sendWorktreesButtonClickedEvent } from "./core/controller/ui/subscribeToWorktreesButtonClicked"
import { WebviewProvider } from "./core/webview"
import { createClineAPI } from "./exports"
import "./utils/path" // necessary to have access to String.prototype.toPosix
import path from "node:path"
import { RIPGREP_PATH_ENV, resolveCompactionTriggerTokens } from "@cline/core"
import { isChatModePreset, MODE_ACTIONS, type ModeAction } from "@shared/chat-modes"
import { ResolveModelInfoRequest } from "@shared/proto/cline/models"
import { AskResponseRequest, NewTaskRequest } from "@shared/proto/cline/task"
import { isOpenaiReasoningEffort } from "@shared/storage/types"
import type { ExtensionContext } from "vscode"
import { HostProvider } from "@/hosts/host-provider"
import { vscodeHostBridgeClient } from "@/hosts/vscode/hostbridge/client/host-grpc-client"
import { offerUpdateWhenAutoUpdateIsOff } from "@/hosts/vscode/update-check"
import { createStorageContext } from "@/shared/storage/storage-context"
import { readTextFromClipboard, writeTextToClipboard } from "@/utils/env"
import { initialize, tearDown } from "./common"
import { isSessionOnScreen } from "./core/controller/chat-surfaces"
import { addToCline } from "./core/controller/commands/addToCline"
import { explainWithCline } from "./core/controller/commands/explainWithCline"
import { fixWithCline } from "./core/controller/commands/fixWithCline"
import { improveWithCline } from "./core/controller/commands/improveWithCline"
import { resolveModelInfo } from "./core/controller/models/resolveModelInfo"
import {
	readRemoteChatMode,
	setRemoteChatAction,
	setRemoteChatEffort,
	setRemoteChatPreset,
} from "./core/controller/remoteControl/remoteChatMode"
import { readModeProvider } from "./core/controller/remoteControl/remoteChatSettings"
import { remoteControlManager } from "./core/controller/remoteControl/remoteControlManager"
import { windowIdFrom } from "./core/controller/remoteControl/windowId"
import { hasWhatsNewNotes } from "./core/controller/state/getStateToPostToWebview"
import { askResponse } from "./core/controller/task/askResponse"
import { newTask } from "./core/controller/task/newTask"
import { sendAddToInputEvent } from "./core/controller/ui/subscribeToAddToInput"
import { sendCopyFormattedEvent } from "./core/controller/ui/subscribeToCopyFormatted"
import { sendShowWebviewEvent } from "./core/controller/ui/subscribeToShowWebview"
import { HookDiscoveryCache } from "./core/hooks/HookDiscoveryCache"
import { HookProcessRegistry } from "./core/hooks/HookProcessRegistry"
import { ChatNotifier } from "./core/notifications/chatNotifier"
import { profileModelInfo } from "./core/profiles/chatProfileView"
import { getDocumentsPath } from "./core/storage/documents-path"
import { StateManager } from "./core/storage/StateManager"
import {
	cleanupMcpMarketplaceCatalogFromGlobalState,
	cleanupOldApiKey,
	migrateCustomInstructionsToGlobalRules,
	migrateTaskHistoryToFile,
	migrateWelcomeViewCompleted,
	migrateWorkspaceToGlobalStorage,
} from "./core/storage/state-migrations"
import { workspaceResolver } from "./core/workspace"
import { NOTIFY_URI_PATH, notifyLink, runUntilClicked, runWithTimeLimit, showChatBanner } from "./hosts/vscode/chatBanner"
import {
	adoptRevivedChatPanel,
	bindChatPanelToStartedSession,
	CHAT_PANEL_VIEW_TYPE,
	chatPanelState,
	enqueueReviveHydration,
	isChatPanelTab,
	openChatPanelForPairedDevice,
	openOrCreateChat,
	registerChatTabCloseReconciler,
	revealChatSurface,
	revealChatSurfaceById,
} from "./hosts/vscode/chatEditorPanel"
import { beginChatPanelRecovery, reclaimChatPanels, recordOpenChatPanels } from "./hosts/vscode/chatPanelRecovery"
import { findMatchingNotebookCell, getContextForCommand, showWebview } from "./hosts/vscode/commandUtils"
import { abortCommitGeneration, generateCommitMsg } from "./hosts/vscode/commit-message-generator"
import { setFilesColumnStore } from "./hosts/vscode/editorGroups"
import { disposeClineOutputChannel, registerClineOutputChannel } from "./hosts/vscode/hostbridge/env/debugLog"
import { recordLifecycleEvent } from "./hosts/vscode/lifecycle-table"
import { ensureApplet, postWithApplet } from "./hosts/vscode/macNotifyApplet"
import {
	disposeVscodeCommentReviewController,
	getVscodeCommentReviewController,
} from "./hosts/vscode/review/VscodeCommentReviewController"
import { DIFF_VIEW_URI_SCHEME, diffContentProvider } from "./hosts/vscode/VscodeDiffContentProvider"
import { EDIT_PREVIEW_URI_SCHEME, editPreviewContentProvider, VscodeEditPreview } from "./hosts/vscode/VscodeEditPreview"
import { VscodeSessionsWebviewProvider } from "./hosts/vscode/VscodeSessionsWebviewProvider"
import { VscodeWebviewProvider } from "./hosts/vscode/VscodeWebviewProvider"
import { exportVSCodeStorageToSharedFiles } from "./hosts/vscode/vscode-to-file-migration"
import { ExtensionRegistryInfo } from "./registry"
import { AuthService, LogoutReason } from "./sdk/auth-service"
import { runLegacyGlobalFolderCarryOver } from "./sdk/legacy-global-folder-carryover"
import { imageLimitsFromProfile, imageLimitsFromSettings } from "./sdk/sdk-session-config-builder"
import { telemetryService } from "./services/telemetry"
import type { RolloutBundleActivation } from "./services/telemetry/rollout-metadata"
import { LG_TASK_URI_PATH, SharedUriHandler, TASK_URI_PATH } from "./services/uri/SharedUriHandler"
import { ShowMessageType } from "./shared/proto/host/window"
import { fileExistsAtPath } from "./utils/fs"

export async function reportRolloutActivation(input: RolloutBundleActivation): Promise<void> {
	await telemetryService.captureRolloutBundleActivated(input)
}

// This method is called when the VS Code extension is activated.
// NOTE: This is VS Code specific - services that should be registered
// for all-platform should be registered in common.ts.
export async function activate(context: vscode.ExtensionContext) {
	const activationStartTime = performance.now()

	// 1. Set up HostProvider for VSCode
	// IMPORTANT: This must be done before any service can be registered
	setupHostProvider(context)

	// Cline Cubed: the SDK's codebase search and file index run ripgrep, and without one on the PATH
	// they read the workspace inside this process, which three searches at once were enough to end.
	// VS Code ships its own ripgrep; the SDK uses it when no `rg` on the PATH runs.
	try {
		process.env[RIPGREP_PATH_ENV] = await getBinaryLocation(process.platform === "win32" ? "rg.exe" : "rg")
	} catch (error) {
		Logger.error(`VS Code's ripgrep was not found, so the codebase search reads files itself: ${String(error)}`)
	}

	// 2. Clean up legacy data patterns within VSCode's native storage.
	// Moves workspace→global keys, task history→file, custom instructions→rules, etc.
	// Must run BEFORE the file export so we copy clean state.
	await cleanupLegacyVSCodeStorage(context)

	// 3. One-time export of VSCode's native storage to shared file-backed stores.
	// After this, all platforms (VSCode, CLI, JetBrains) read from ~/.cline/data/.
	const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
	const storageContext = createStorageContext({ workspacePath })
	await exportVSCodeStorageToSharedFiles(context, storageContext)

	// Cline Cubed: this window's ID on the relay. VS Code's own session ID changes on every reload, so the
	// ID is made once and kept in workspaceState; a reloaded window then still owns the chats it claimed.
	const WINDOW_ID_KEY = "clineCubedRelayWindowId"
	remoteControlManager.setWindowId(
		windowIdFrom({
			get: () => context.workspaceState.get<string>(WINDOW_ID_KEY),
			set: (id) => void context.workspaceState.update(WINDOW_ID_KEY, id),
		}),
	)
	// Cline Cubed: "Let your phone start new chats here", kept per workspace folder beside the window's ID.
	const NEW_CHATS_ALLOWED_KEY = "clineCubedRelayNewChatsAllowed"
	remoteControlManager.setNewChatsAllowedStore({
		get: () => context.workspaceState.get<boolean>(NEW_CHATS_ALLOWED_KEY),
		set: (allowed) => void context.workspaceState.update(NEW_CHATS_ALLOWED_KEY, allowed),
	})

	// 4. Register services and perform common initialization
	// IMPORTANT: Must be done after host provider is setup and migrations are complete
	const webview = (await initialize(storageContext)) as VscodeWebviewProvider

	// Cline Cubed: a relay link that drops or recovers mid-session pushes its new state to every
	// surface, so the composer badge carries the host's truth rather than the last thing this window
	// happened to ask for.
	remoteControlManager.setStatusListener(() => void webview.controller.postStateToWebview())
	// Cline Cubed: a chat started or resumed in this window is this window's to answer from a paired device.
	webview.controller.setChatOpenedListener((chatId) => void remoteControlManager.chatOpened(chatId))
	// Cline Cubed: "Notify me": a banner when a chat in this window needs the person, or has finished,
	// and the person cannot see it. Only this window's chats reach this window's notifier.
	const chatNotifier = new ChatNotifier({
		enabled: () => webview.controller.stateManager.getGlobalSettingsKey("autoApprovalSettings")?.enableNotifications === true,
		windowFocused: () => vscode.window.state.focused,
		onScreen: (chatId) => isSessionOnScreen(chatId),
		chatName: async (chatId) => (await webview.controller.getRemoteChatName(chatId))?.title ?? "",
		show: (title, body) =>
			showChatBanner(
				{
					platform: process.platform,
					run: runWithTimeLimit,
					waitForClick: runUntilClicked,
					// VS Code's own "Focus Window" command brings the window forward in force mode.
					bringForward: () => void vscode.commands.executeCommand("workbench.action.focusWindow"),
					clickLink: notifyLink(vscode.env.uriScheme, context.extension.id),
					iconPath: context.asAbsolutePath(path.join("assets", "icons", "icon.png")),
					macBanner: async (title, body) => {
						const appPath = await ensureApplet(
							path.join(context.globalStorageUri.fsPath, "notify-applet"),
							notifyLink(vscode.env.uriScheme, context.extension.id),
							context.asAbsolutePath(path.join("assets", "icons", "icon.png")),
						)
						await postWithApplet(appPath, title, body)
					},
					logFailure: (text) => Logger.warn(text),
					vscodeMessage: (text) => void vscode.window.showInformationMessage(text),
				},
				title,
				body,
			),
		toDevices: (chatId, kind, name) => remoteControlManager.postNotice(chatId, kind, name),
		logFailure: (text) => Logger.warn(text),
	})
	webview.controller.setTurnPhaseListener((chatId, phase, anchorTs) => chatNotifier.phaseChanged(chatId, phase, anchorTs))
	const stopChatNotifierMessages = webview.controller.onSessionEvent((messages, event) =>
		chatNotifier.messagesAdded(event.payload?.sessionId, messages),
	)
	context.subscriptions.push({
		dispose: () => {
			stopChatNotifierMessages()
			chatNotifier.dispose()
		},
	})
	// Cline Cubed: a shared chat is read and driven from a paired device through the same paths the chat
	// panel uses: a message goes in as its Send button sends it, a decision as its Approve and Deny
	// buttons send it, a rename as VS Code's own rename.
	// Cline Cubed: the empty chat tabs opened for new chats asked for from a paired device, by request id.
	const newChatPanels = new Map<string, vscode.WebviewPanel>()
	remoteControlManager.setChatAccess({
		view: (chatId) => webview.controller.getRemoteChatView(chatId),
		name: (chatId) => webview.controller.getRemoteChatName(chatId),
		// Images arrive as data URLs, as a pasted image does, so Image Mode, the image bridge and Settings'
		// image limits apply to them unchanged.
		send: async (chatId, text, images, fromDevice) => {
			if (fromDevice) {
				webview.controller.noteNextMessageFrom(chatId, fromDevice, text)
			}
			await askResponse(
				webview.controller,
				AskResponseRequest.create({ sessionId: chatId, responseType: "messageResponse", text, images }),
			)
		},
		// The manager has already checked that this exact request is the one still waiting.
		decide: async (chatId, _ts, approve) => {
			await askResponse(
				webview.controller,
				AskResponseRequest.create({ sessionId: chatId, responseType: approve ? "yesButtonClicked" : "noButtonClicked" }),
			)
		},
		rename: (chatId, name) => webview.controller.setTaskTitle(chatId, name),
		notice: (chatId, text) => webview.controller.addChatNotice(chatId, text),
		imageLimits: async () => imageLimitsFromSettings(webview.controller.stateManager),
		chatProfileFigures: async (chatId, mode) => {
			await webview.controller.loadChatProfileNames(chatId)
			const profile = webview.controller.getChatProfile(chatId, mode)
			if (!profile) {
				return undefined
			}
			const window = Number(profileModelInfo(profile)?.contextWindow ?? 0)
			return {
				limits: { window, compactAt: window > 0 ? (resolveCompactionTriggerTokens({ contextWindow: window }) ?? 0) : 0 },
				images: imageLimitsFromProfile(profile),
			}
		},
		contextLimits: async (chatMode) => {
			// The model a mode uses, resolved the way VS Code's chat header resolves it. Cline Cubed: each
			// chat has its own mode; with none named, the mode a new chat starts with.
			const mode = chatMode ?? webview.controller.getNewChatModeState().mode
			const providerId = readModeProvider(webview.controller.stateManager, mode)
			const resolved = await resolveModelInfo(webview.controller, ResolveModelInfoRequest.create({ providerId, mode }))
			const window = Number(resolved.modelInfo?.contextWindow ?? 0)
			return { window, compactAt: window > 0 ? (resolveCompactionTriggerTokens({ contextWindow: window }) ?? 0) : 0 }
		},
		allChatsCost: () => webview.controller.getAllChatsCost(),
		compact: async (chatId) => {
			// VS Code's compaction works on the chat active in VS Code, so a phone may compact only that
			// chat; it must never compact a different one.
			const view = await webview.controller.getRemoteChatView(chatId)
			if (!view?.isActive) {
				return "Open this chat in VS Code to compact it."
			}
			if (view.working) {
				return "This chat is working. Compact it once the reply has finished."
			}
			await webview.controller.compactTask()
			return ""
		},
		// Cline Cubed: each chat has its own mode and five auto-approve options. The 500 ms pump asks for
		// them; they are read from the chat's held mode, never from the whole state. With no chat named
		// (a new chat not started yet), the mode a new chat starts with.
		getAutoApprove: async (chatId) => {
			const state = chatId ? await webview.controller.loadChatModeState(chatId) : webview.controller.getNewChatModeState()
			return { ...state.actions }
		},
		setAutoApprove: async (chatId, action, enabled) => {
			if (!(MODE_ACTIONS as readonly string[]).includes(action)) {
				return
			}
			await setRemoteChatAction(webview.controller, chatId, action as ModeAction, enabled)
		},
		chatMode: (chatId) => readRemoteChatMode(webview.controller, chatId),
		setChatPreset: async (chatId, preset) => {
			if (isChatModePreset(preset)) {
				await setRemoteChatPreset(webview.controller, chatId, preset)
			}
		},
		setChatEffort: async (chatId, effort) => {
			if (isOpenaiReasoningEffort(effort)) {
				await setRemoteChatEffort(webview.controller, chatId, effort)
			}
		},
		// The same switch VS Code's chat box reads; on unless it was turned off.
		consentSuggestionEnabled: async () =>
			webview.controller.stateManager.getGlobalSettingsKey("consentSuggestionEnabled") !== false,
		// A new chat asked for from a paired device: an empty chat tab opened in front, as any new chat, kept
		// here under the request's id until its first message starts the chat in it.
		folder: () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "",
		openNewChat: async (chatId) => {
			newChatPanels.set(chatId, openChatPanelForPairedDevice(context, webview))
		},
		// The first message starts the chat in that tab, as the tab's own Send button starts one; a chat
		// already started in the tab from VS Code takes the message as its next one.
		startNewChat: async (chatId, text, images) => {
			const panel = newChatPanels.get(chatId)
			const found = panel ? chatPanelState(panel) : { open: false }
			if (!panel || !found.open) {
				newChatPanels.delete(chatId)
				return { refusal: "its tab in VS Code was closed. Start another new chat." }
			}
			if (found.sessionId) {
				await askResponse(
					webview.controller,
					AskResponseRequest.create({ sessionId: found.sessionId, responseType: "messageResponse", text, images }),
				)
				return { sessionId: found.sessionId }
			}
			const started = await newTask(webview.controller, NewTaskRequest.create({ text, images }))
			if (!started.value) {
				return { refusal: "VS Code could not start the chat. Check the chat's tab in VS Code." }
			}
			bindChatPanelToStartedSession(webview, panel, started.value)
			return { sessionId: started.value }
		},
		forgetNewChat: (chatId) => {
			newChatPanels.delete(chatId)
		},
	})

	// Cline Cubed: with VS Code's automatic extension updates off, offer the newer version by
	// name and update in place on Yes. Not awaited — it asks the Marketplace over the network and
	// must never hold up activation; every failure inside it is logged, never thrown.
	void offerUpdateWhenAutoUpdateIsOff()

	// Cline Cubed: purge the persisted onboarding flag. It is GLOBAL state, which reaches every
	// chat surface and SURVIVES reinstalls — a stale true left in storage drove every open chat
	// to the Get Started screen at once. Onboarding is a targeted per-surface message now; the
	// stored key must never drive UI again.
	webview.controller.stateManager.setGlobalState("clineCubedShowOnboarding", false)

	// Cline Cubed: "primarySidebar" was retired as a chat location (Doug, 2026-08-27) — the
	// setting now offers the secondary sidebar or the editor. Global state survives reinstalls,
	// so a value stored by an earlier build coerces to the default here, and every read site
	// sees only current values.
	if ((webview.controller.stateManager.getGlobalSettingsKey("newChatLocation") as string) === "primarySidebar") {
		webview.controller.stateManager.setGlobalState("newChatLocation", "editor")
	}

	// Cline Cubed: harness-only introspection. The debug harness attaches a CDP inspector to
	// the extension host and drives assertions with Runtime.evaluate; this handle is what its
	// expressions reach for — the live controller, and the real protobus handler map so a
	// scenario can drive an RPC through the same handler code a webview request runs. IS_DEV
	// only: a production build never defines it.
	if (process.env.IS_DEV === "true") {
		const { serviceHandlers } = await import("./generated/hosts/vscode/protobus-services")
		;(globalThis as unknown as Record<string, unknown>).__clineCubedDebug = {
			controller: webview.controller,
			// The chat surface commands and code actions currently aim at, read directly, so a
			// scenario asserts the routing decision itself rather than inferring it from where
			// text happened to land.
			activeChatSurface: () => getActiveChatSurface(),
			// Drive a VS Code command by its exact ID — the palette's typed-name fuzziness made
			// gesture rows unreliable (a mistyped title silently runs nothing, or worse,
			// something else).
			executeCommand: (id: string, ...args: unknown[]) => vscode.commands.executeCommand(id, ...args),
			invokeRpc: (service: string, method: string, request: unknown) => {
				const handler = serviceHandlers[service]?.[method]
				if (typeof handler !== "function") {
					throw new Error(`No RPC handler for ${service}.${method}`)
				}
				return handler(webview.controller, request)
			},
		}
	}

	// Cline Cubed: Stage B1 instrumentation (IS_DEV only) — record what the tabs API reports
	// for CHAT tabs, alongside the lifecycle handlers' own events, so the close-gesture
	// reality table can be read straight off `lifecycle-table.jsonl`.
	if (process.env.IS_DEV === "true") {
		context.subscriptions.push(
			vscode.window.tabGroups.onDidChangeTabs((e) => {
				for (const [kind, tabs] of [
					["opened", e.opened],
					["closed", e.closed],
					["changed", e.changed],
				] as const) {
					for (const tab of tabs) {
						if (isChatPanelTab(tab)) {
							recordLifecycleEvent(`tabsApi.${kind}`, {
								label: tab.label,
								group: tab.group.viewColumn,
								isActive: tab.isActive,
							})
						}
					}
				}
			}),
		)
	}

	// Cline Cubed: closing a chat's tab (the tab's X, a group's Close All) ENDS the chat —
	// enforced from the tabs API's closed reports, because the panel dispose event does not
	// arrive for real tab closes (see registerChatTabCloseReconciler's docblock).
	context.subscriptions.push(registerChatTabCloseReconciler())

	// 5. Register services and commands specific to VS Code
	// Initialize hook discovery cache for performance optimization
	HookDiscoveryCache.getInstance().initialize(
		// biome-ignore lint/suspicious/noExplicitAny: Adapt VSCode ExtensionContext to generic interface
		context as any,
		(dir: string) => {
			try {
				const pattern = new vscode.RelativePattern(dir, "*")
				const watcher = vscode.workspace.createFileSystemWatcher(pattern)
				// Ensure watcher is disposed when extension is deactivated
				context.subscriptions.push(watcher)
				// Adapt VSCode FileSystemWatcher to generic interface
				return {
					onDidCreate: (listener: () => void) => watcher.onDidCreate(listener),
					onDidChange: (listener: () => void) => watcher.onDidChange(listener),
					onDidDelete: (listener: () => void) => watcher.onDidDelete(listener),
					dispose: () => watcher.dispose(),
				}
			} catch {
				return null
			}
		},
		(callback: () => void) => {
			// Adapt VSCode Disposable to generic interface
			const disposable = vscode.workspace.onDidChangeWorkspaceFolders(callback)
			context.subscriptions.push(disposable)
			return disposable
		},
	)

	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider(VscodeWebviewProvider.SIDEBAR_SECONDARY_ID, webview, {
			webviewOptions: { retainContextWhenHidden: true },
		}),
	)

	// Cline Cubed: chats survive a window reload (plan:
	// Docs/2026-08-30_8.10pm_chats-survive-a-window-reload.md). Three pieces:
	// (1) persist the surface→session picture on every binding change; (2) revive editor chat
	// panels through the serializer, rebinding each to the session its webview recorded;
	// (3) restore the sidebar's binding at activation, BEFORE its view resolves, so the resolve
	// path bakes the binding into the webview HTML exactly as a cold open does. Restored
	// sessions are not live — the reload killed the extension host and the stale-session
	// reconciler stamps their honest end times — each surface shows its transcript, ready to
	// resume through the normal path.
	// The layout records ONE thing: which chat the secondary sidebar shows. Editor panels are
	// deliberately NOT recorded here — each carries its own session in VS Code's webview state
	// and revives itself through the serializer below. Listing them was worse than redundant:
	// VS Code does not deserialize a HIDDEN webview until it is shown, so immediately after a
	// reload only the ACTIVE chat has registered a surface, and a write at that moment trimmed
	// the list to that one. (Doug, 2026-08-31 — three tabs open, the stored record naming one;
	// reproduced in the harness, where each hidden tab registered only when clicked.)
	//
	// The sidebar entry is rewritten only when the sidebar surface is actually registered. The
	// registry's three-state answer separates registered-and-bound from registered-and-on-Home
	// from not-registered-yet, and at startup the sidebar view resolves LATE — so a write driven
	// by some editor panel must leave the stored value ALONE rather than erase the only record
	// the sidebar has to restore from.
	const CHAT_LAYOUT_KEY = "clineCubedChatLayout"
	type ChatLayout = { sidebar?: string }
	// Cline Cubed: read what the previous extension host left before anything records this host's
	// open chat tabs over it (hosts/vscode/chatPanelRecovery.ts).
	const previousHost = beginChatPanelRecovery(context)
	context.subscriptions.push({ dispose: onChatSurfacesChanged(recordOpenChatPanels) })
	const persistChatLayout = () => {
		const sidebarBinding = sessionForChatSurface(webview.getSurfaceId())
		if (sidebarBinding === undefined) {
			return
		}
		void context.workspaceState.update(CHAT_LAYOUT_KEY, { sidebar: sidebarBinding ?? undefined } satisfies ChatLayout)
	}
	context.subscriptions.push({ dispose: onChatSurfacesChanged(persistChatLayout) })
	context.subscriptions.push(
		vscode.window.registerWebviewPanelSerializer(CHAT_PANEL_VIEW_TYPE, {
			deserializeWebviewPanel: async (panel, state) => {
				const sessionId = (state as { clineCubedSessionId?: string } | undefined)?.clineCubedSessionId
				await adoptRevivedChatPanel({ extensionUri: context.extensionUri }, webview, panel, sessionId)
			},
		}),
	)
	// Cline Cubed: after a host that crashed, take back the chat tabs VS Code left with it.
	void reclaimChatPanels({ extensionUri: context.extensionUri }, webview, previousHost)
	// Cline Cubed: the files group's remembered column (plan:
	// Docs/2026-08-30_10.33pm_two-named-editor-groups-chats-and-files.md). Only a HINT — the
	// resolver re-validates it on every use and re-chooses when it is gone or now holds the
	// chats. It lives here for the same reason the chat layout does: ClineExtensionContext
	// deliberately hides workspaceState, so host wiring for it belongs in extension.ts.
	const FILES_COLUMN_KEY = "clineCubedFilesColumn"
	setFilesColumnStore({
		get: () => context.workspaceState.get<number>(FILES_COLUMN_KEY),
		set: (column) => void context.workspaceState.update(FILES_COLUMN_KEY, column),
	})
	context.subscriptions.push({ dispose: () => setFilesColumnStore(undefined) })

	const persistedLayout = context.workspaceState.get<ChatLayout>(CHAT_LAYOUT_KEY)
	if (persistedLayout?.sidebar) {
		const sidebarSession = persistedLayout.sidebar
		bindChatSurfaceToSession(webview.getSurfaceId(), sidebarSession)
		// Hydrate through the SERIAL restore chain — never a bare showTaskWithId here: its
		// generation fence makes concurrent restore hydrations abandon each other, which is
		// exactly how a reload came back with only one of three chats.
		enqueueReviveHydration(sidebarSession, () => webview.controller.showTaskWithId(sidebarSession))
	}

	// Button #1's panel (the primary-bar Sessions container) hosts the CHAT view (kind=chat):
	// the "What can I do for you?" home (history preview + prompt input) when no chat is open,
	// and the current chat in the same panel when one is. A SEPARATE provider instance
	// (delegating to the shared controller) so it coexists with the secondary chat without the
	// single-provider collision bug. Button #1's open/create-in-Settings-location behavior runs
	// when this view becomes visible (VscodeSessionsWebviewProvider, V5).
	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider(
			VscodeSessionsWebviewProvider.SIDEBAR_CHAT_ID,
			new VscodeSessionsWebviewProvider(context),
			{
				webviewOptions: { retainContextWhenHidden: true },
			},
		),
	)

	// NOTE: Commands must be added to the internal registry before registering them with VSCode
	const { commands } = ExtensionRegistryInfo

	// Cline Cubed: every new-chat button routes through the ONE shared openOrCreateChat
	// (hosts/vscode/chatEditorPanel.ts) — a sidebar holds one chat; further chats overflow to
	// editor tabs; the editor always gets a fresh tab. No button touches an existing chat.
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.PlusButton, async () => {
			const sidebarInstance = WebviewProvider.getInstance() as VscodeWebviewProvider
			telemetryService.captureNewTaskClicked("activity_bar_plus", !!sidebarInstance.controller.task)
			await openOrCreateChat(
				context,
				sidebarInstance,
				sidebarInstance.controller.stateManager.getGlobalSettingsKey("newChatLocation"),
			)
		}),
	)
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.NewChatPane, async () => {
			const sidebarInstance = WebviewProvider.getInstance() as VscodeWebviewProvider
			await openOrCreateChat(
				context,
				sidebarInstance,
				sidebarInstance.controller.stateManager.getGlobalSettingsKey("newChatLocation"),
			)
		}),
	)
	// Button #2 — the Cline Cubed icon at the top of the Editor area. Like EVERY chat button it
	// follows the "Where new chat sessions open" setting (Doug, 2026-08-27) — a freshly saved
	// setting is the user's explicit intent; the button's own placement is incidental.
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.OpenChatInEditor, async () => {
			const sidebarInstance = WebviewProvider.getInstance() as VscodeWebviewProvider
			await openOrCreateChat(
				context,
				sidebarInstance,
				sidebarInstance.controller.stateManager.getGlobalSettingsKey("newChatLocation"),
			)
		}),
	)
	// Button #3 — the Cline Cubed icon at the top of the Secondary sidebar's chat area. Follows
	// the setting, same as every other chat button.
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.OpenChatInSecondary, async () => {
			const sidebarInstance = WebviewProvider.getInstance() as VscodeWebviewProvider
			await openOrCreateChat(
				context,
				sidebarInstance,
				sidebarInstance.controller.stateManager.getGlobalSettingsKey("newChatLocation"),
			)
		}),
	)
	// Cline Cubed: the chats panel's OWN toolbar buttons. The chat views' equivalents fire at the
	// ACTIVE CHAT surface — from the chats panel that drove a different chat, and did nothing at
	// all when no chat was open. These act on the panel they were clicked in.
	for (const [command, panel] of [
		[commands.ChatsListMarketplace, "marketplace"],
		[commands.ChatsListAccount, "account"],
		[commands.ChatsListSettings, "settings"],
	] as const) {
		context.subscriptions.push(
			vscode.commands.registerCommand(command, () => {
				VscodeSessionsWebviewProvider.getChatInstance()?.showPanel(panel)
			}),
		)
	}
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.OpenOnboarding, async () => {
			// Command-palette path back to the Get Started (onboarding) screen — the screen new
			// users see, which also carries the "Where new chat sessions open" chooser (V4).
			// A dedicated flag drives it, so we NEVER pretend the user is new (Doug 2026-08-26):
			// welcomeViewCompleted stays untouched; "Back to chat" or completing the flow clears
			// the flag.
			// Cline Cubed: onboarding is shown in ONE chat — the surface being revealed — not in
			// every open chat. It is delivered as a targeted message rather than global state,
			// because global state reaches every surface by definition.
			const sidebarInstance = WebviewProvider.getInstance()
			const surface = await revealChatSurface(
				context,
				webview,
				sidebarInstance.controller.stateManager.getGlobalSettingsKey("newChatLocation"),
			)
			surface?.postMessage({ type: "showOnboarding" })
		}),
	)
	// Cline Cubed: the chat view's toolbar commands, run from the palette. Each lands in the chat
	// the user is working in, on the same rule as FocusChatInput below: bring the working surface
	// into view — or, with none known, the configured location — and send to the surface that was
	// actually revealed. So a palette command always has somewhere to land, and it is the same
	// somewhere a code action would choose.
	const revealWorkingChat = async (): Promise<string | undefined> => {
		const { surfaceId } = await revealChatSurfaceById(
			context,
			webview,
			getActiveChatSurface(),
			webview.controller.stateManager.getGlobalSettingsKey("newChatLocation"),
		)
		return surfaceId
	}
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.McpButton, async () => sendMcpButtonClickedEvent(await revealWorkingChat())),
	)
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.MarketplaceButton, async () =>
			sendMarketplaceButtonClickedEvent(await revealWorkingChat()),
		),
	)
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.SettingsButton, async () =>
			sendSettingsButtonClickedEvent(await revealWorkingChat()),
		),
	)
	// Cline Cubed: Copy Formatted with Images. The right-click menu names the chat it was opened in; the
	// hotkey acts on the chat the user is working in.
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.CopyFormatted, async (menu?: { clineCubedChatSurface?: string }) =>
			sendCopyFormattedEvent(menu?.clineCubedChatSurface || getActiveChatSurface()),
		),
	)
	// Cline Cubed: "What's New" on demand. The notes open exactly as they do after an update —
	// the recorded id is cleared and the state pushed, so the modal opens in the working chat
	// view, and closing it records the id again. A build without packaged notes says so instead
	// of opening nothing.
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.ShowWhatsNew, async () => {
			if (!hasWhatsNewNotes()) {
				vscode.window.showInformationMessage("This build carries no What's New notes.")
				return
			}
			webview.controller.stateManager.setGlobalState("lastShownAnnouncementId", "")
			await revealWorkingChat()
			await webview.controller.postStateToWebview()
		}),
	)
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.HistoryButton, async () =>
			sendHistoryButtonClickedEvent(await revealWorkingChat()),
		),
	)
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.AccountButton, async () =>
			sendAccountButtonClickedEvent(await revealWorkingChat()),
		),
	)
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.WorktreesButton, async () =>
			sendWorktreesButtonClickedEvent(await revealWorkingChat()),
		),
	)

	context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(DIFF_VIEW_URI_SCHEME, diffContentProvider))

	// Edit previews use a separate, mutable provider (content set programmatically and
	// re-rendered via onDidChange) so the diff's right side can play the simulated
	// streaming animation. See VscodeEditPreview.
	context.subscriptions.push(
		vscode.workspace.registerTextDocumentContentProvider(EDIT_PREVIEW_URI_SCHEME, editPreviewContentProvider),
	)

	const handleUri = async (uri: vscode.Uri) => {
		const url = decodeURIComponent(uri.toString())
		const uriPath = getUriPath(url)
		// Cline Cubed: a click on a "Notify me" banner opens this link; bring the window forward.
		if (uriPath === NOTIFY_URI_PATH) {
			await vscode.commands.executeCommand("workbench.action.focusWindow")
			return
		}
		const isTaskUri = uriPath === TASK_URI_PATH || uriPath === LG_TASK_URI_PATH

		if (isTaskUri) {
			await openClineSidebarForTaskUri()
		}

		let success = await SharedUriHandler.handleUri(url)

		// Task deeplinks can race with first-time sidebar initialization.
		if (!success && isTaskUri) {
			await openClineSidebarForTaskUri()
			success = await SharedUriHandler.handleUri(url)
		}

		if (!success) {
			Logger.warn("Extension URI handler: Failed to process URI:", uri.toString())
		}
	}
	context.subscriptions.push(vscode.window.registerUriHandler({ handleUri }))

	// Debug-harness affordance: VSCode only delivers real vscode:// URIs to the
	// registered handler above, which the harness can't synthesize. When running
	// under browser-capture (debug harness) mode, expose the same handler on
	// globalThis so the harness can deliver simulated OAuth callbacks via
	// `ext.evaluate`. Gated on CLINE_CAPTURE_BROWSER so it never ships in prod.
	if (process.env.CLINE_CAPTURE_BROWSER === "1" || process.env.CLINE_CAPTURE_BROWSER === "true") {
		;(globalThis as Record<string, unknown>).__clineHandleUri = (url: string) => SharedUriHandler.handleUri(url)
	}

	// Register size testing commands in development mode
	if (IS_DEV) {
		vscode.commands.executeCommand("setContext", "cline.isDevMode", IS_DEV)
		// Use dynamic import to avoid loading the module in production
		import("./dev/commands/tasks")
			.then((module) => {
				const devTaskCommands = module.registerTaskCommands(webview.controller)
				context.subscriptions.push(...devTaskCommands)
				Logger.log("[Cline Dev] Dev mode activated & dev commands registered")
			})
			.catch((error) => {
				Logger.log(`[Cline Dev] Failed to register dev commands: ${error}`)
			})
	}

	context.subscriptions.push(
		vscode.commands.registerCommand(commands.TerminalOutput, async () => {
			const terminal = vscode.window.activeTerminal
			if (!terminal) {
				return
			}

			// Save current clipboard content
			const tempCopyBuffer = await readTextFromClipboard()

			try {
				// Copy the *existing* terminal selection (without selecting all)
				await vscode.commands.executeCommand("workbench.action.terminal.copySelection")

				// Get copied content
				const terminalContents = (await readTextFromClipboard()).trim()

				// Restore original clipboard content
				await writeTextToClipboard(tempCopyBuffer)

				if (!terminalContents) {
					// No terminal content was copied (either nothing selected or some error)
					return
				}
				// Ensure the sidebar view is visible but preserve editor focus
				await showWebview(true)

				await sendAddToInputEvent(`Terminal output:\n\`\`\`\n${terminalContents}\n\`\`\``, getActiveChatSurface())

				Logger.log("addSelectedTerminalOutputToChat", terminalContents, terminal.name)
			} catch (error) {
				// Ensure clipboard is restored even if an error occurs
				await writeTextToClipboard(tempCopyBuffer)
				Logger.error("Error getting terminal contents:", error)
				HostProvider.window.showMessage({
					type: ShowMessageType.ERROR,
					message: "Failed to get terminal contents",
				})
			}
		}),
	)

	// Register code action provider
	context.subscriptions.push(
		vscode.languages.registerCodeActionsProvider(
			"*",
			new (class implements vscode.CodeActionProvider {
				public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.Refactor]

				provideCodeActions(
					_document: vscode.TextDocument,
					_range: vscode.Range,
					context: vscode.CodeActionContext,
				): vscode.CodeAction[] {
					// NOTE: These commands must NOT carry `arguments`. Commands with arguments are
					// routed through VS Code's CommandsConverter cache, whose entries are disposed
					// when the code action list is disposed - executing the action then fails with
					// "Actual command not found, wanted to execute ...". The handlers recover the
					// range (selection, expanded around the cursor when empty) and intersecting
					// diagnostics themselves via getContextForCommand.
					const actions: vscode.CodeAction[] = []

					// Add to Cline (Always available)
					const addAction = new vscode.CodeAction("Add to Cline", vscode.CodeActionKind.QuickFix)
					addAction.command = {
						command: commands.AddToChat,
						title: "Add to Cline",
					}
					actions.push(addAction)

					// Explain with Cline (Always available)
					const explainAction = new vscode.CodeAction("Explain with Cline", vscode.CodeActionKind.RefactorExtract) // Using a refactor kind
					explainAction.command = {
						command: commands.ExplainCode,
						title: "Explain with Cline",
					}
					actions.push(explainAction)

					// Improve with Cline (Always available)
					const improveAction = new vscode.CodeAction("Improve with Cline", vscode.CodeActionKind.RefactorRewrite) // Using a refactor kind
					improveAction.command = {
						command: commands.ImproveCode,
						title: "Improve with Cline",
					}
					actions.push(improveAction)

					// Fix with Cline (Only if diagnostics exist)
					if (context.diagnostics.length > 0) {
						const fixAction = new vscode.CodeAction("Fix with Cline", vscode.CodeActionKind.QuickFix)
						fixAction.isPreferred = true
						fixAction.command = {
							command: commands.FixWithCline,
							title: "Fix with Cline",
						}
						actions.push(fixAction)
					}
					return actions
				}
			})(),
			{
				providedCodeActionKinds: [
					vscode.CodeActionKind.QuickFix,
					vscode.CodeActionKind.RefactorExtract,
					vscode.CodeActionKind.RefactorRewrite,
				],
			},
		),
	)

	// Register the command handlers
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.AddToChat, async (range?: vscode.Range, diagnostics?: vscode.Diagnostic[]) => {
			const context = await getContextForCommand(range, diagnostics)
			if (!context) {
				return
			}
			await addToCline(context.controller, context.commandContext)
		}),
	)
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.FixWithCline, async (range: vscode.Range, diagnostics: vscode.Diagnostic[]) => {
			const context = await getContextForCommand(range, diagnostics)
			if (!context) {
				return
			}
			await fixWithCline(context.controller, context.commandContext)
		}),
	)
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.ExplainCode, async (range: vscode.Range) => {
			const context = await getContextForCommand(range)
			if (!context) {
				return
			}
			await explainWithCline(context.controller, context.commandContext)
		}),
	)
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.ImproveCode, async (range: vscode.Range) => {
			const context = await getContextForCommand(range)
			if (!context) {
				return
			}
			await improveWithCline(context.controller, context.commandContext)
		}),
	)

	context.subscriptions.push(
		vscode.commands.registerCommand(commands.FocusChatInput, async (preserveEditorFocus = false) => {
			const webview = WebviewProvider.getInstance() as VscodeWebviewProvider

			// Cline Cubed: chats live in the primary sidebar, the secondary sidebar, or editor
			// tabs. Jump to the chat the user is WORKING IN — never force one fixed surface open.
			// With no chat known, open the configured location. The whole code-action family
			// (Add to Chat, Explain, Improve, terminal output, Jupyter) funnels through here via
			// commandUtils.showWebview, so this is their multi-chat behavior too.
			const { surfaceId } = await revealChatSurfaceById(
				context,
				webview,
				getActiveChatSurface(),
				webview.controller.stateManager.getGlobalSettingsKey("newChatLocation"),
			)

			// Focus the input of THAT chat only.
			sendShowWebviewEvent(preserveEditorFocus, surfaceId)
			telemetryService.captureButtonClick("command_focusChatInput", webview.controller?.task?.ulid)
		}),
	)

	// Register Jupyter Notebook command handlers
	const NOTEBOOK_EDIT_INSTRUCTIONS = `Special considerations for using replace_in_file on *.ipynb files:
* Jupyter notebook files are JSON format with specific structure for source code cells
* Source code in cells is stored as JSON string arrays ending with explicit \\n characters and commas
* Always match the exact JSON format including quotes, commas, and escaped newlines.`

	// Helper to get notebook context for Jupyter commands
	async function getNotebookCommandContext(range?: vscode.Range, diagnostics?: vscode.Diagnostic[]) {
		const activeNotebook = vscode.window.activeNotebookEditor
		if (!activeNotebook) {
			HostProvider.window.showMessage({
				type: ShowMessageType.ERROR,
				message: "No active Jupyter notebook found. Please open a .ipynb file first.",
			})
			return null
		}

		const ctx = await getContextForCommand(range, diagnostics)
		if (!ctx) {
			return null
		}

		const filePath = ctx.commandContext.filePath || ""
		let cellJson: string | null = null
		if (activeNotebook.notebook.cellCount > 0) {
			const cellIndex = activeNotebook.notebook.cellAt(activeNotebook.selection.start).index
			cellJson = await findMatchingNotebookCell(filePath, cellIndex)
		}

		return { ...ctx, cellJson }
	}

	context.subscriptions.push(
		vscode.commands.registerCommand(
			commands.JupyterGenerateCell,
			async (range?: vscode.Range, diagnostics?: vscode.Diagnostic[]) => {
				const userPrompt = await showJupyterPromptInput(
					"Generate Notebook Cell",
					"Enter your prompt for generating notebook cell (press Enter to confirm & Esc to cancel)",
				)
				if (!userPrompt) return

				const ctx = await getNotebookCommandContext(range, diagnostics)
				if (!ctx) return

				const notebookContext = `User prompt: ${userPrompt}
Insert a new Jupyter notebook cell above or below the current cell based on user prompt.
${NOTEBOOK_EDIT_INSTRUCTIONS}

Current Notebook Cell Context (JSON, sanitized of image data):
\`\`\`json
${ctx.cellJson || "{}"}
\`\`\``

				await addToCline(ctx.controller, ctx.commandContext, notebookContext)
			},
		),
	)

	context.subscriptions.push(
		vscode.commands.registerCommand(
			commands.JupyterExplainCell,
			async (range?: vscode.Range, diagnostics?: vscode.Diagnostic[]) => {
				const ctx = await getNotebookCommandContext(range, diagnostics)
				if (!ctx) return

				const notebookContext = ctx.cellJson
					? `\n\nCurrent Notebook Cell Context (JSON, sanitized of image data):\n\`\`\`json\n${ctx.cellJson}\n\`\`\``
					: undefined

				await explainWithCline(ctx.controller, ctx.commandContext, notebookContext)
			},
		),
	)

	context.subscriptions.push(
		vscode.commands.registerCommand(
			commands.JupyterImproveCell,
			async (range?: vscode.Range, diagnostics?: vscode.Diagnostic[]) => {
				const userPrompt = await showJupyterPromptInput(
					"Improve Notebook Cell",
					"Enter your prompt for improving the current notebook cell (press Enter to confirm & Esc to cancel)",
				)
				if (!userPrompt) return

				const ctx = await getNotebookCommandContext(range, diagnostics)
				if (!ctx) return

				const notebookContext = `User prompt: ${userPrompt}
${NOTEBOOK_EDIT_INSTRUCTIONS}

Current Notebook Cell Context (JSON, sanitized of image data):
\`\`\`json
${ctx.cellJson || "{}"}
\`\`\``

				await improveWithCline(ctx.controller, ctx.commandContext, notebookContext)
			},
		),
	)

	// Register the openWalkthrough command handler
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.Walkthrough, async () => {
			await vscode.commands.executeCommand("workbench.action.openWalkthrough", `${context.extension.id}#ClineWalkthrough`)
			telemetryService.captureButtonClick("command_openWalkthrough")
		}),
	)

	// Register the generateGitCommitMessage command handler
	context.subscriptions.push(
		vscode.commands.registerCommand(commands.GenerateCommit, async (scm) => {
			generateCommitMsg(webview.controller, scm)
		}),
		vscode.commands.registerCommand(commands.AbortCommit, () => {
			abortCommitGeneration()
		}),
	)

	// Listen for secrets changes (cross-window login/logout sync).
	// NOTE: Credentials now live in providers.json (single source of truth).
	// This listener catches legacy secrets.json writes from older windows and
	// triggers a re-read from providers.json via restoreRefreshTokenAndRetrieveAuthInfo().
	const unsubSecrets = storageContext.secrets.onDidChange((event) => {
		if (event.key === "cline:clineAccountId") {
			const secretValue = storageContext.secrets.get<string>(event.key)
			const activeWebview = WebviewProvider.getVisibleInstance()
			const controller = activeWebview?.controller

			const authService = AuthService.getInstance(controller)
			if (secretValue) {
				// Secret was added or updated - restore auth info (login from another window)
				authService?.restoreRefreshTokenAndRetrieveAuthInfo()
			} else {
				// Secret was removed - handle logout for all windows
				authService?.handleDeauth(LogoutReason.CROSS_WINDOW_SYNC)
			}
		}
	})
	context.subscriptions.push({ dispose: unsubSecrets })

	Logger.log(`[Cline Cubed] extension activated in ${performance.now() - activationStartTime} ms`)

	return createClineAPI(webview.controller)
}

async function showJupyterPromptInput(title: string, placeholder: string): Promise<string | undefined> {
	return new Promise((resolve) => {
		const quickPick = vscode.window.createQuickPick()
		quickPick.title = title
		quickPick.placeholder = placeholder
		quickPick.ignoreFocusOut = true

		// Allow free text input
		quickPick.canSelectMany = false

		let userInput = ""

		quickPick.onDidChangeValue((value) => {
			userInput = value
			// Update items to show the current input
			if (value) {
				quickPick.items = [
					{
						label: "$(check) Use this prompt",
						detail: value,
						alwaysShow: true,
					},
				]
			} else {
				quickPick.items = []
			}
		})

		quickPick.onDidAccept(() => {
			if (userInput) {
				resolve(userInput)
				quickPick.hide()
			}
		})

		quickPick.onDidHide(() => {
			if (!userInput) {
				resolve(undefined)
			}
			quickPick.dispose()
		})

		quickPick.show()
	})
}

function setupHostProvider(context: ExtensionContext) {
	const outputChannel = registerClineOutputChannel(context)
	outputChannel.appendLine("[Cline Cubed] Setting up VS Code host...")

	const createWebview = () => new VscodeWebviewProvider(context)
	const createEditPreview = () => new VscodeEditPreview()
	const createCommentReview = () => getVscodeCommentReviewController()

	const getCallbackUrl = async (path: string, _preferredPort?: number) => {
		const scheme = vscode.env.uriScheme || "vscode"
		const callbackUri = vscode.Uri.parse(`${scheme}://${context.extension.id}${path}`)

		if (vscode.env.uiKind === vscode.UIKind.Web) {
			// In VS Code Web (Codespaces, code serve-web), vscode:// URIs redirect to the
			// desktop app instead of staying in the browser. Use asExternalUri to convert
			// to a web-reachable HTTPS URL that routes back to the extension's URI handler.
			const externalUri = await vscode.env.asExternalUri(callbackUri)
			return externalUri.toString(true)
		}

		// In regular desktop VS Code, use the vscode:// URI protocol handler directly.
		return callbackUri.toString(true)
	}
	HostProvider.initialize(
		createWebview,
		createEditPreview,
		createCommentReview,
		vscodeHostBridgeClient,
		() => {}, // No-op logger, logging is handled via HostProvider.env.debugLog
		getCallbackUrl,
		getBinaryLocation,
		context.extensionUri.fsPath,
		context.globalStorageUri.fsPath,
	)
}

function getUriPath(url: string): string | undefined {
	try {
		return new URL(url).pathname
	} catch {
		return undefined
	}
}

async function openClineSidebarForTaskUri(): Promise<void> {
	const sidebarWaitTimeoutMs = 3000
	const sidebarWaitIntervalMs = 50

	await vscode.commands.executeCommand(`${ExtensionRegistryInfo.views.SidebarSecondary}.focus`)

	const startedAt = Date.now()
	while (Date.now() - startedAt < sidebarWaitTimeoutMs) {
		if (WebviewProvider.getVisibleInstance()) {
			return
		}
		await new Promise((resolve) => setTimeout(resolve, sidebarWaitIntervalMs))
	}

	Logger.warn("Task URI handling timed out waiting for Cline sidebar visibility")
}

async function getBinaryLocation(name: string): Promise<string> {
	// The only binary currently supported is the rg binary from the VSCode installation.
	if (!name.startsWith("rg")) {
		throw new Error(`Binary '${name}' is not supported`)
	}

	const checkPath = async (pkgFolder: string) => {
		const fullPathResult = workspaceResolver.resolveWorkspacePath(
			vscode.env.appRoot,
			path.join(pkgFolder, name),
			"Services.ripgrep.getBinPath",
		)
		const fullPath = typeof fullPathResult === "string" ? fullPathResult : fullPathResult.absolutePath
		return (await fileExistsAtPath(fullPath)) ? fullPath : undefined
	}

	// VS Code 1.122.0 (microsoft/vscode#317978 et al.) migrated from @vscode/ripgrep
	// to @vscode/ripgrep-universal, which ships per-platform/arch subdirectories.
	// Probe the new layout first; fall back to the legacy paths for ≤1.121.x.
	const platformArch = `${process.platform}-${process.arch}`
	const binPath =
		(await checkPath(`node_modules/@vscode/ripgrep-universal/bin/${platformArch}/`)) ||
		(await checkPath(`node_modules.asar.unpacked/@vscode/ripgrep-universal/bin/${platformArch}/`)) ||
		(await checkPath("node_modules/@vscode/ripgrep/bin/")) ||
		(await checkPath("node_modules/vscode-ripgrep/bin")) ||
		(await checkPath("node_modules.asar.unpacked/vscode-ripgrep/bin/")) ||
		(await checkPath("node_modules.asar.unpacked/@vscode/ripgrep/bin/"))
	if (!binPath) {
		throw new Error("Could not find ripgrep binary")
	}
	return binPath
}

// This method is called when your extension is deactivated
export async function deactivate() {
	recordLifecycleEvent("extension.deactivate", {})
	try {
		// Cline Cubed: VS Code ends the extension host shortly after a window reload, whether
		// shutdown has finished or not, so the two steps that must not be lost run first and
		// together: saving the state that is still waiting to be written, and ending the hook
		// child processes. A failure in one does not stop the other, or the steps after them.
		// `tearDown` flushes again at its end, for a change a chat makes while it closes.
		// Each step is timed on its own, and each is logged once both have finished: a line with
		// how long it took, or the failure.
		const timeStep = async (step: () => Promise<void>): Promise<number> => {
			const startedAt = Date.now()
			await step()
			return Date.now() - startedAt
		}
		const [flushResult, hooksResult] = await Promise.allSettled([
			timeStep(() => StateManager.get().flushPendingState()),
			timeStep(() => HookProcessRegistry.terminateAll()),
		])
		if (flushResult.status === "fulfilled") {
			Logger.info(`[shutdown] pending state saved (${flushResult.value} ms)`)
		} else {
			Logger.error("[Cline Cubed] Failed to flush pending state at the start of shutdown:", flushResult.reason)
		}
		if (hooksResult.status === "fulfilled") {
			Logger.info(`[shutdown] hook processes ended (${hooksResult.value} ms)`)
		} else {
			Logger.error("[Cline Cubed] Failed to end hook processes at the start of shutdown:", hooksResult.reason)
		}
	} catch (error) {
		// `StateManager.get()` or `terminateAll()` can throw before returning a promise.
		Logger.error("[Cline Cubed] Could not start the first shutdown steps:", error)
	}
	// Dispose Non-VSCode-specific services
	try {
		// Stops the remote-control transport this process opened. The stored choice is left alone on
		// purpose: the mode is expected to come back when the window reloads.
		await remoteControlManager.dispose()
		await tearDown()
	} finally {
		try {
			// VSCode-specific services
			disposeVscodeCommentReviewController()
		} finally {
			// Cline Cubed: the last step of shutdown, and it runs even when a step above throws.
			// The output channel is not in `context.subscriptions` (see `registerClineOutputChannel`),
			// so it stays open until here and every line of the shutdown above is written. One last
			// line says shutdown finished, Logger is told to send nothing more, and then the channel
			// is closed, so nothing logged afterward reaches a closed channel.
			Logger.info("[lifecycle] Cline Cubed has shut down")
			Logger.setShutdownComplete()
			disposeClineOutputChannel()
		}
	}
}

// TODO: Find a solution for automatically removing DEV related content from production builds.
//  This type of code is fine in production to keep. We just will want to remove it from production builds
//  to bring down built asset sizes.
//
// This is a workaround to reload the extension when the source code changes
// since vscode doesn't support hot reload for extensions
const IS_DEV = process.env.IS_DEV === "true"
const DEV_WORKSPACE_FOLDER = process.env.DEV_WORKSPACE_FOLDER

// Set up development mode file watcher
if (IS_DEV) {
	assert(DEV_WORKSPACE_FOLDER, "DEV_WORKSPACE_FOLDER must be set in development")
	const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(DEV_WORKSPACE_FOLDER, "src/**/*"))

	watcher.onDidChange(({ scheme, path }) => {
		Logger.info(`${scheme} ${path} changed. Reloading VSCode...`)

		vscode.commands.executeCommand("workbench.action.reloadWindow")
	})
}

// VSCode-specific storage migrations
async function cleanupLegacyVSCodeStorage(context: ExtensionContext): Promise<void> {
	try {
		await runLegacyGlobalFolderCarryOver(context.globalState, await getDocumentsPath(), (message) => {
			HostProvider.window.showMessage({ type: ShowMessageType.WARNING, message })
		})
	} catch (error) {
		Logger.error("[VS Code Storage Migrations] Global folder carry-over failed:", error)
	}
	try {
		await cleanupOldApiKey(context)
		// Migrate is not done if the new storage does not have the lastShownAnnouncementId flag
		const hasMigrated = context.globalState.get("lastShownAnnouncementId")
		if (hasMigrated !== undefined) {
			return
		}

		Logger.info("[VS Code Storage Migrations] Starting")

		// Migrate custom instructions to global Cline rules (one-time cleanup)
		await migrateCustomInstructionsToGlobalRules(context)

		// Migrate welcomeViewCompleted setting based on existing API keys (one-time cleanup)
		await migrateWelcomeViewCompleted(context)

		// Migrate workspace storage values back to global storage (reverting previous migration)
		await migrateWorkspaceToGlobalStorage(context)

		// Ensure taskHistory.json exists and migrate legacy state (runs once)
		await migrateTaskHistoryToFile(context)

		// Clean up MCP marketplace catalog from global state (moved to disk cache)
		await cleanupMcpMarketplaceCatalogFromGlobalState(context)

		// lastShownAnnouncementId will be set when announcement is shown
		// after activation so we don't need to set it here.

		Logger.info("[VS Code Storage Migrations] Completed")
	} catch (error) {
		Logger.warn(`[VS Code Storage Migrations] Failed${error instanceof Error ? `: ${error.message}` : ""}`)
	}
}
