import { WebviewProvider } from "./core/webview"
import "./utils/path" // necessary to have access to String.prototype.toPosix

import { setSdkLogger } from "@cline/core"
import { HostProvider } from "@/hosts/host-provider"
import { Logger } from "@/shared/services/Logger"
import type { StorageContext } from "@/shared/storage/storage-context"
import { clearOnboardingModelsCache } from "./core/controller/models/getClineOnboardingModels"
import { HookDiscoveryCache } from "./core/hooks/HookDiscoveryCache"
import { HookProcessRegistry } from "./core/hooks/HookProcessRegistry"
import { StateManager } from "./core/storage/StateManager"
import { AgentConfigLoader } from "./core/task/tools/subagent/AgentConfigLoader"
import { ExtensionRegistryInfo } from "./registry"
import { registerVsCodeLmHandler } from "./sdk/vscode-lm/register-vscode-lm"
import { ErrorService } from "./services/error"
import { featureFlagsService } from "./services/feature-flags"
import { getDistinctId } from "./services/logging/distinctId"
import { telemetryService } from "./services/telemetry"
import { PostHogClientProvider } from "./services/telemetry/providers/posthog/PostHogClientProvider"
import { ClineTempManager } from "./services/temp"
import { ShowMessageType } from "./shared/proto/host/window"
import { syncWorker } from "./shared/services/worker/sync"
import { getBlobStoreSettingsFromEnv } from "./shared/services/worker/worker"
import { getLatestAnnouncementId } from "./utils/announcements"
import { arePathsEqual } from "./utils/path"

/**
 * Cline Cubed: sends one Logger line to the host's debug log. The call returns a promise; when it
 * rejects, the rejection is dropped here. It is not logged through Logger, because Logger sends
 * every line back to this function, so a failing write would log itself without end. The Logger's
 * own try/catch cannot catch a rejection that happens after the subscriber has returned.
 */
export function forwardLogToHostDebugLog(msg: string): void {
	Promise.resolve(HostProvider.env.debugLog({ value: msg })).catch(() => {})
}

/**
 * Performs intialization for Cline that is common to all platforms.
 *
 * @param context
 * @returns The webview provider
 * @throws ClineConfigurationError if endpoints.json exists but is invalid
 */
export async function initialize(storageContext: StorageContext): Promise<WebviewProvider> {
	// Configure the shared Logging class to use HostProvider's output channels and debug logger
	Logger.subscribe((msg: string) => HostProvider.get().logToChannel(msg)) // File system logging
	Logger.subscribe(forwardLogToHostDebugLog) // Host debug logging

	// Register the SDK early logger so diagnostic events from
	// ProviderSettingsManager, RuntimeOAuthTokenManager, and Cline auth
	// flow through Logger.debug → Cline output channel.
	// These components operate before/outside of ClineCore sessions, so the
	// session-scoped logger can't reach them.
	setSdkLogger({
		debug: (message) => Logger.debug(message),
		log: (message) => Logger.log(message),
		error: (message) => Logger.error(message),
		// Cline Cubed: lets the SDK ask whether a debug line will actually be printed, so a
		// component that suppresses repeats of an unchanged line does not remember one that was
		// dropped by this switch and then stay silent for the rest of the session.
		isDebugEnabled: () => Logger.isDebugEnabled(),
	})

	// Initialize ClineEndpoint configuration (reads bundled and ~/.cline/endpoints.json if present)
	// This must be done before any other code that calls ClineEnv.config()
	// Throws ClineConfigurationError if config file exists but is invalid
	const { ClineEndpoint } = await import("./config")
	await ClineEndpoint.initialize(HostProvider.get().extensionFsPath)

	try {
		await StateManager.initialize(storageContext)
	} catch (error) {
		Logger.error("[Cline Cubed] CRITICAL: Failed to initialize StateManager:", error)
		HostProvider.window.showMessage({
			type: ShowMessageType.ERROR,
			message: "Failed to initialize storage. Please check logs for details or try restarting the client.",
		})
	}

	// Register host-only SDK provider handlers (e.g. VS Code Language Model API),
	// which depend on the `vscode` module and cannot live in the SDK package.
	// Must run before any handler is built (standalone utilities or task loop).
	registerVsCodeLmHandler()

	// =============== External services ===============
	await ErrorService.initialize()
	// Initialize PostHog client provider (skip in self-hosted mode)
	if (!ClineEndpoint.isSelfHosted()) {
		PostHogClientProvider.getInstance()
	}

	// =============== Webview services ===============
	const webview = HostProvider.get().createWebviewProvider()

	const stateManager = StateManager.get()
	// Cline Cubed: the master debug-logging switch, applied as soon as state exists.
	// Everything before this line runs with debug output OFF, which is the correct
	// default for a shipped build; from here the user's own setting governs. Errors
	// and warnings were never gated, so a failure during startup still reaches the
	// channel either way.
	Logger.setDebugEnabled(stateManager.getGlobalSettingsKey("debugLoggingEnabled") === true)
	// Non-blocking announcement check and display
	showVersionUpdateAnnouncement(stateManager)
	// Check if this workspace was opened from worktree quick launch
	await checkWorktreeAutoOpen(stateManager)

	// =============== Background sync and cleanup tasks ===============
	// Use remote config blobStoreConfig if available, otherwise fall back to env vars
	const blobStoreSettings = stateManager.getRemoteConfigSettings()?.blobStoreConfig ?? getBlobStoreSettingsFromEnv()
	syncWorker().init({ ...blobStoreSettings, userDistinctId: getDistinctId() })
	// Clean up old temp files in background (non-blocking) and start periodic cleanup every 24 hours
	ClineTempManager.startPeriodicCleanup()

	telemetryService.captureExtensionActivated()

	return webview
}

/**
 * Cline Cubed: the "What's New" notice, on the first activation after a version change.
 *
 * A first-ever install is an install, not an update: the version is recorded, this version's
 * notes are marked as seen so the What's New modal on the chat home stays closed, and nothing is
 * said. Any later change of version — patch bumps included, since every fork release is one —
 * shows one toast naming the version; the modal, opened by `shouldShowAnnouncement` in the
 * webview state, carries the notes themselves.
 */
async function showVersionUpdateAnnouncement(stateManager: StateManager) {
	const currentVersion = ExtensionRegistryInfo.version
	const previousVersion = stateManager.getGlobalStateKey("clineVersion")
	try {
		if (!previousVersion) {
			stateManager.setGlobalState("clineVersion", currentVersion)
			stateManager.setGlobalState("lastShownAnnouncementId", getLatestAnnouncementId())
			return
		}
		if (currentVersion !== previousVersion) {
			Logger.log(`Cline Cubed version changed: ${previousVersion} -> ${currentVersion}.`)
			HostProvider.window.showMessage({
				type: ShowMessageType.INFORMATION,
				message: `Cline Cubed has been updated to ${currentVersion}.`,
			})
			stateManager.setGlobalState("clineVersion", currentVersion)
		}
	} catch (error) {
		const errorMessage = error instanceof Error ? error.message : String(error)
		Logger.error(`Error during post-update actions: ${errorMessage}, Stack trace: ${error.stack}`)
	}
}

/**
 * Checks if this workspace was opened from the worktree quick launch button.
 * If so, opens the Cline sidebar and clears the state.
 */
async function checkWorktreeAutoOpen(stateManager: StateManager): Promise<void> {
	try {
		// Read directly from globalState (not StateManager cache) since this may have been
		// set by another window right before this one opened
		const worktreeAutoOpenPath = stateManager.getGlobalStateKey("worktreeAutoOpenPath")
		if (!worktreeAutoOpenPath) {
			return
		}

		// Get current workspace path
		const workspacePaths = (await HostProvider.workspace.getWorkspacePaths({})).paths
		if (workspacePaths.length === 0) {
			return
		}

		const currentPath = workspacePaths[0]

		// Check if current workspace matches the worktree path
		if (arePathsEqual(currentPath, worktreeAutoOpenPath)) {
			// Clear the state first to prevent re-triggering
			stateManager.setGlobalState("worktreeAutoOpenPath", undefined)
			// Open the Cline sidebar
			await HostProvider.workspace.openClineSidebarPanel({})
		}
	} catch (error) {
		Logger.error("Error checking worktree auto-open", error)
	}
}

/**
 * Performs cleanup when Cline is deactivated that is common to all platforms.
 */
export async function tearDown(): Promise<void> {
	try {
		AgentConfigLoader.getInstance()?.dispose()
		PostHogClientProvider.getInstance().dispose()
		telemetryService.dispose()
		ErrorService.get().dispose()
		featureFlagsService.dispose()
		// Dispose all webview instances
		await WebviewProvider.disposeAllInstances()
		syncWorker().dispose()
		clearOnboardingModelsCache()

		// Cline Cubed: `deactivate` already ended the hook processes and saved the state as its first
		// step, because VS Code can end the extension host before shutdown finishes. This call and
		// the flush in the `finally` below stay: they find nothing left to do unless something
		// changed while the chats closed.
		// Kill any running hook processes to prevent zombies
		await HookProcessRegistry.terminateAll()
		// Clean up hook discovery cache
		HookDiscoveryCache.getInstance().dispose()
		// Stop periodic temp file cleanup
		ClineTempManager.stopPeriodicCleanup()
	} finally {
		try {
			await StateManager.get().flushPendingState()
		} catch (error) {
			Logger.error("[Cline Cubed] Failed to flush pending state during teardown:", error)
		}
	}
}
