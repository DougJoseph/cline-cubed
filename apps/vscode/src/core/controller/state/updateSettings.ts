import { setCompactionStrategyGlobally, setModelToolEnabledGlobally } from "@cline/core"
import { Empty } from "@shared/proto/cline/common"
import { PlanActMode, McpDisplayMode as ProtoMcpDisplayMode, UpdateSettingsRequest } from "@shared/proto/cline/state"
import { convertProtoToApiProvider } from "@shared/proto-conversions/models/api-configuration-conversion"
import { NewChatLocation, OpenaiReasoningEffort } from "@shared/storage/types"
import { TelemetrySetting } from "@shared/TelemetrySetting"
import { ClineEnv } from "@/config"
import { McpDisplayMode } from "@/shared/McpDisplayMode"
import { Logger } from "@/shared/services/Logger"
import { telemetryService } from "../../../services/telemetry"
import { BrowserSettings as SharedBrowserSettings } from "../../../shared/BrowserSettings"
import { Controller } from ".."
import { accountLogoutClicked } from "../account/accountLogoutClicked"
import { normalizeProviderSwitchModel } from "../models/providerSwitchNormalization"
import { createTaskApiModelShim, resolveActiveModelIdFromApiConfiguration } from "../models/taskApiModel"

/**
 * Updates multiple extension settings in a single request
 * @param controller The controller instance
 * @param request The request containing the settings to update
 * @returns An empty response
 */
export async function updateSettings(controller: Controller, request: UpdateSettingsRequest): Promise<Empty> {
	try {
		if (request.clineEnv !== undefined && request.clineEnv !== "") {
			ClineEnv.setEnvironment(request.clineEnv)
			await accountLogoutClicked(controller, Empty.create())
		}

		if (request.apiConfiguration) {
			const protoApiConfiguration = request.apiConfiguration

			const convertedApiConfigurationFromProto = {
				...protoApiConfiguration,
				// Convert proto ApiProvider enums to native string types
				planModeApiProvider: protoApiConfiguration.planModeApiProvider
					? convertProtoToApiProvider(protoApiConfiguration.planModeApiProvider)
					: undefined,
				actModeApiProvider: protoApiConfiguration.actModeApiProvider
					? convertProtoToApiProvider(protoApiConfiguration.actModeApiProvider)
					: undefined,
				// Cline Cubed: convert the Image Mode provider enum like the
				// plan/act providers above (the raw proto spread would otherwise
				// carry it through as a plain string).
				imageModeApiProvider: protoApiConfiguration.imageModeApiProvider
					? convertProtoToApiProvider(protoApiConfiguration.imageModeApiProvider)
					: undefined,
				planModeReasoningEffort: protoApiConfiguration.planModeReasoningEffort as OpenaiReasoningEffort | undefined,
				actModeReasoningEffort: protoApiConfiguration.actModeReasoningEffort as OpenaiReasoningEffort | undefined,
			}

			const previousApiConfiguration = controller.stateManager.getApiConfiguration()
			const normalizedApiConfiguration = normalizeProviderSwitchModel(
				controller.getProviderConfigStore(),
				previousApiConfiguration,
				convertedApiConfigurationFromProto,
			)

			Logger.debug(
				`[Settings write] updateSettings (a settings save carrying the whole configuration): plan provider ${normalizedApiConfiguration.planModeApiProvider}, act provider ${normalizedApiConfiguration.actModeApiProvider}`,
			)
			controller.stateManager.setApiConfiguration(normalizedApiConfiguration)

			// Cline Cubed: the new model shim reaches EVERY live chat immediately — a settings
			// change is account-wide, not a fact about whichever chat is focused. Each chat is in its
			// own mode, so each gets the model of its own mode.
			{
				const apiConfiguration = normalizedApiConfiguration
				controller.applyToLiveTasks((task) => {
					const chatMode = controller.getChatModeState(task.taskId).mode
					task.api = createTaskApiModelShim(resolveActiveModelIdFromApiConfiguration(apiConfiguration, chatMode))
				})
			}
			controller.handleApiConfigurationChanged(previousApiConfiguration, normalizedApiConfiguration)
		}

		// Update telemetry setting
		if (request.telemetrySetting) {
			await controller.updateTelemetrySetting(request.telemetrySetting as TelemetrySetting)
		}

		// Update plan/act separate models setting
		if (request.planActSeparateModelsSetting !== undefined) {
			controller.stateManager.setGlobalState("planActSeparateModelsSetting", request.planActSeparateModelsSetting)
		}

		// Update checkpoints setting
		if (request.enableCheckpointsSetting !== undefined) {
			controller.stateManager.setGlobalState("enableCheckpointsSetting", request.enableCheckpointsSetting)
		}

		// Update MCP responses collapsed setting
		if (request.mcpResponsesCollapsed !== undefined) {
			controller.stateManager.setGlobalState("mcpResponsesCollapsed", request.mcpResponsesCollapsed)
		}

		// Update MCP display mode setting
		if (request.mcpDisplayMode !== undefined) {
			// Convert proto enum to string type
			let displayMode: McpDisplayMode
			switch (request.mcpDisplayMode) {
				case ProtoMcpDisplayMode.RICH:
					displayMode = "rich"
					break
				case ProtoMcpDisplayMode.PLAIN:
					displayMode = "plain"
					break
				case ProtoMcpDisplayMode.MARKDOWN:
					displayMode = "markdown"
					break
				default:
					throw new Error(`Invalid MCP display mode value: ${request.mcpDisplayMode}`)
			}
			controller.stateManager.setGlobalState("mcpDisplayMode", displayMode)
		}

		if (request.mode !== undefined) {
			const mode = request.mode === PlanActMode.PLAN ? "plan" : "act"
			controller.stateManager.setGlobalState("mode", mode)
		}

		if (request.preferredLanguage !== undefined) {
			controller.stateManager.setGlobalState("preferredLanguage", request.preferredLanguage)
		}

		// Cline Cubed: where a new chat session opens ("secondarySidebar" | "editor"). Governs
		// where FUTURE chats open; chats already open stay where they are.
		if (request.newChatLocation !== undefined) {
			// Validate the proto-carried string — only the legal locations are stored.
			const legalLocations: NewChatLocation[] = ["secondarySidebar", "editor"]
			if (legalLocations.includes(request.newChatLocation as NewChatLocation)) {
				controller.stateManager.setGlobalState("newChatLocation", request.newChatLocation as NewChatLocation)
			} else {
				Logger.warn(`updateSettings: ignoring invalid newChatLocation: ${request.newChatLocation}`)
			}
		}

		// Update terminal timeout setting
		if (request.shellIntegrationTimeout !== undefined) {
			controller.stateManager.setGlobalState("shellIntegrationTimeout", Number(request.shellIntegrationTimeout))
			controller.terminalManager?.setShellIntegrationTimeout(Number(request.shellIntegrationTimeout))
		}

		// Update terminal reuse setting
		if (request.terminalReuseEnabled !== undefined) {
			controller.stateManager.setGlobalState("terminalReuseEnabled", request.terminalReuseEnabled)
			controller.terminalManager?.setTerminalReuseEnabled(!!request.terminalReuseEnabled)
		}

		if (request.vscodeTerminalExecutionMode !== undefined && request.vscodeTerminalExecutionMode !== "") {
			const previousMode = controller.stateManager.getGlobalStateKey("vscodeTerminalExecutionMode")
			const nextMode = request.vscodeTerminalExecutionMode === "backgroundExec" ? "backgroundExec" : "vscodeTerminal"
			controller.stateManager.setGlobalState("vscodeTerminalExecutionMode", nextMode)
			controller.handleTerminalExecutionModeChanged(previousMode, nextMode)
		}

		if (request.hooksEnabled !== undefined) {
			const wasEnabled = controller.stateManager.getGlobalSettingsKey("hooksEnabled") ?? true
			const isEnabled = !!request.hooksEnabled
			controller.stateManager.setGlobalState("hooksEnabled", isEnabled)
			if (controller.task && wasEnabled !== isEnabled) {
				telemetryService.captureFeatureToggle(controller.task.ulid, "hooks", isEnabled, controller.task.api.getModel().id)
			}
		}
		// Update worktrees setting
		if (request.worktreesEnabled !== undefined) {
			controller.stateManager.setGlobalState("worktreesEnabled", request.worktreesEnabled)
		}

		// Update subagents setting
		if (request.subagentsEnabled !== undefined) {
			const wasEnabled = controller.stateManager.getGlobalSettingsKey("subagentsEnabled") ?? false
			const isEnabled = !!request.subagentsEnabled
			controller.stateManager.setGlobalState("subagentsEnabled", isEnabled)

			// Capture telemetry when setting changes
			if (wasEnabled !== isEnabled) {
				telemetryService.captureSubagentToggle(isEnabled)
			}
		}

		// Update auto-condense setting
		if (request.useAutoCondense !== undefined) {
			if (controller.task) {
				telemetryService.captureAutoCondenseToggle(
					controller.task.ulid,
					request.useAutoCondense,
					controller.task.api.getModel().id,
				)
			}
			controller.stateManager.setGlobalState("useAutoCondense", request.useAutoCondense)
		}

		// Update web search setting (stored in the SDK global settings file; applied when the next session is built)
		if (request.webSearchEnabled !== undefined) {
			setModelToolEnabledGlobally("web_search", !!request.webSearchEnabled)
		}

		// Cline Cubed: the master debug-logging switch. Persisted AND pushed into the
		// Logger in the same breath — the Logger is called from places that have no
		// controller to read state from, so it is told rather than asked.
		if (request.debugLoggingEnabled !== undefined) {
			const enabled = !!request.debugLoggingEnabled
			controller.stateManager.setGlobalState("debugLoggingEnabled", enabled)
			Logger.setDebugEnabled(enabled)
		}

		// Cline Cubed: name a new chat from its first prompt.
		if (request.consentSuggestionEnabled !== undefined) {
			controller.stateManager.setGlobalState("consentSuggestionEnabled", !!request.consentSuggestionEnabled)
		}
		if (request.autoNameChats !== undefined) {
			controller.stateManager.setGlobalState("autoNameChats", !!request.autoNameChats)
		}

		// Cline Cubed: image limits, in megabytes. Settings refuses an invalid entry before it is
		// sent; one that arrives anyway is ignored and logged rather than stored.
		const imageLimits = [
			["imagesTotalLimitMb", request.imagesTotalLimitMb],
			["imagesPerImageLimitMb", request.imagesPerImageLimitMb],
			["imagesPerImageDecodedLimitMb", request.imagesPerImageDecodedLimitMb],
		] as const
		for (const [key, value] of imageLimits) {
			if (value === undefined) continue
			if (Number.isFinite(value) && value > 0) {
				controller.stateManager.setGlobalState(key, value)
			} else {
				Logger.warn(`updateSettings: ignoring invalid ${key}: ${value}`)
			}
		}
		if (request.imageDescriber !== undefined) {
			if (request.imageDescriber === "imageModeFirst" || request.imageDescriber === "mainModelFirst") {
				controller.stateManager.setGlobalState("imageDescriber", request.imageDescriber)
			} else {
				Logger.warn(`updateSettings: ignoring invalid imageDescriber: ${request.imageDescriber}`)
			}
		}
		if (request.earlierImages !== undefined) {
			if (request.earlierImages === "pictures" || request.earlierImages === "descriptions") {
				controller.stateManager.setGlobalState("earlierImages", request.earlierImages)
			} else {
				Logger.warn(`updateSettings: ignoring invalid earlierImages: ${request.earlierImages}`)
			}
		}
		if (request.commandRows !== undefined) {
			if (request.commandRows === "folded" || request.commandRows === "preview" || request.commandRows === "full") {
				controller.stateManager.setGlobalState("commandRows", request.commandRows)
			} else {
				Logger.warn(`updateSettings: ignoring invalid commandRows: ${request.commandRows}`)
			}
		}
		if (request.copiedAsTextToastHidden !== undefined) {
			controller.stateManager.setGlobalState("copiedAsTextToastHidden", !!request.copiedAsTextToastHidden)
		}

		if (request.compactionStrategy !== undefined) {
			const strategy = request.compactionStrategy
			if (strategy !== "basic" && strategy !== "agentic") {
				throw new Error(`Invalid compaction strategy value: ${strategy}`)
			}
			setCompactionStrategyGlobally(strategy)
		}

		// Update browser settings
		if (request.browserSettings !== undefined) {
			// Get current browser settings to preserve fields not in the request
			const currentSettings = controller.stateManager.getGlobalSettingsKey("browserSettings")

			// Convert from protobuf format to shared format, merging with existing settings
			const newBrowserSettings: SharedBrowserSettings = {
				...currentSettings, // Start with existing settings (and defaults)
				viewport: {
					// Apply updates from request
					width: request.browserSettings.viewport?.width || currentSettings.viewport.width,
					height: request.browserSettings.viewport?.height || currentSettings.viewport.height,
				},
				// Explicitly handle optional boolean and string fields from the request
				remoteBrowserEnabled:
					request.browserSettings.remoteBrowserEnabled === undefined
						? currentSettings.remoteBrowserEnabled
						: request.browserSettings.remoteBrowserEnabled,
				remoteBrowserHost:
					request.browserSettings.remoteBrowserHost === undefined
						? currentSettings.remoteBrowserHost
						: request.browserSettings.remoteBrowserHost,
				chromeExecutablePath:
					// If chromeExecutablePath is explicitly in the request (even as ""), use it.
					// Otherwise, fall back to mergedWithDefaults.
					"chromeExecutablePath" in request.browserSettings
						? request.browserSettings.chromeExecutablePath
						: currentSettings.chromeExecutablePath,
				disableToolUse:
					request.browserSettings.disableToolUse === undefined
						? currentSettings.disableToolUse
						: request.browserSettings.disableToolUse,
				customArgs:
					"customArgs" in request.browserSettings ? request.browserSettings.customArgs : currentSettings.customArgs,
			}

			// Update global state with new settings
			controller.stateManager.setGlobalState("browserSettings", newBrowserSettings)
		}

		// Update default terminal profile
		if (request.defaultTerminalProfile !== undefined) {
			controller.stateManager.setGlobalState("defaultTerminalProfile", request.defaultTerminalProfile)
			// Update the live terminal manager so new terminals use the new profile.
			// Existing terminals are left open — they're keyed by effective shell
			// and reused when compatible, or skipped when not. No session rebuild
			// is needed: the run_commands tool re-reads the profile each time a
			// model request is built, so the description and execution both pick
			// up the new shell at the next request boundary.
			controller.terminalManager?.setDefaultTerminalProfile(request.defaultTerminalProfile)
		}

		if (request.backgroundEditEnabled !== undefined) {
			controller.stateManager.setGlobalState("backgroundEditEnabled", !!request.backgroundEditEnabled)
		}

		if (request.multiRootEnabled !== undefined) {
			controller.stateManager.setGlobalState("multiRootEnabled", !!request.multiRootEnabled)
		}

		if (request.optOutOfRemoteConfig !== undefined) {
			const hadOptedOut = !!controller.stateManager.getGlobalSettingsKey("optOutOfRemoteConfig")
			const isOptingOut = !!request.optOutOfRemoteConfig

			// Update first so the authoritative refresh evaluates the new preference.
			controller.stateManager.setGlobalState("optOutOfRemoteConfig", isOptingOut)
			if (isOptingOut !== hadOptedOut) {
				// force: never coalesce onto an in-flight refresh that already
				// evaluated the pre-change opt-out preference.
				await controller.refreshRemoteConfig({ force: true })
			}
		}

		if (request.showFeatureTips !== undefined) {
			controller.stateManager.setGlobalState("showFeatureTips", request.showFeatureTips)
		}

		// Post updated state to webview
		await controller.postStateToWebview()

		return Empty.create()
	} catch (error) {
		Logger.error("Failed to update settings:", error)
		throw error
	}
}
