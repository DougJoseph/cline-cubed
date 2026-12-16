import { dirname, resolve as resolvePath } from "node:path"
import { type CoreSessionConfig, resolveCompactionTriggerTokens } from "@cline/core"
import type { ModelProfile } from "@shared/model-profiles"
import type { StateManager } from "@/core/storage/StateManager"
import type { ClineMessage } from "@/shared/ExtensionMessage"
import { Logger } from "@/shared/services/Logger"
import { createAlwaysRememberedFilesExtension, createEndpointLocalCheck } from "./always-remembered-files"
import { buildSessionConfig, type SessionConfigInput } from "./cline-session-factory"
import { consentSuggestionMessage, createConsentSuggestionExtension } from "./consent-suggestion"
import { buildAgentHooks, type HookMessageEmitter } from "./hooks-adapter"
import { type ImageLimits, imageLimitsFromMegabytes } from "./image-descriptions"
import { createImageDescriptionsExtension } from "./image-descriptions-extension"
import type { ProviderConfigStore } from "./model-catalog/contracts"
import { parseProviderId } from "./model-catalog/provider-id"
import { NO_MODEL_SELECTED_ID, providerModelIsSetByProvider } from "./model-catalog/stored-mode-model"

/**
 * The image limits in Settings, in bytes: what the chat's engine allows, and what the remote page
 * shrinks its images to, so the two read the same values.
 */
export function imageLimitsFromSettings(stateManager: Pick<StateManager, "getGlobalSettingsKey">): ImageLimits {
	return imageLimitsFromMegabytes({
		total: stateManager.getGlobalSettingsKey("imagesTotalLimitMb") ?? 8,
		perImageEncoded: stateManager.getGlobalSettingsKey("imagesPerImageLimitMb") ?? 5,
		perImageDecoded: stateManager.getGlobalSettingsKey("imagesPerImageDecodedLimitMb") ?? 6,
	})
}

/** Cline Cubed: a chat's own profile's image limits, in bytes ("Images sent to the model" in the profile). */
export function imageLimitsFromProfile(profile: ModelProfile): ImageLimits {
	return imageLimitsFromMegabytes({
		total: profile.images.imagesTotalLimitMb,
		perImageEncoded: profile.images.imagesPerImageLimitMb,
		perImageDecoded: profile.images.imagesPerImageDecodedLimitMb,
	})
}

export interface SdkSessionConfigBuilderOptions {
	stateManager: StateManager
	emitHookMessage: HookMessageEmitter
	/** Delivers a message to the chat of one session. */
	emitSessionMessage?: (message: ClineMessage, sessionId: string | undefined) => void
	onConsecutiveMistakeLimitReached?: CoreSessionConfig["onConsecutiveMistakeLimitReached"]
	/** Read by the image-descriptions extension for the Image Mode model and the main model's image support. */
	providerConfigStore?: ProviderConfigStore
	/**
	 * Cline Cubed: the named chat's own profile for a mode, read from the chat's record when it is not
	 * held yet, or undefined when the chat follows the default.
	 */
	getChatProfile?: (sessionId: string | undefined, mode: "plan" | "act") => Promise<ModelProfile | undefined>
}

/**
 * Unlike the CLI interactive runtime, plan-mode sessions do NOT expose a
 * switch_to_act_mode tool: matching the legacy extension, the model cannot
 * switch modes itself and must ask the user to flip the Plan/Act toggle. The
 * plan-mode system prompt (planModeSwitchTool: false in the session factory)
 * carries the matching instructions.
 */
export class SdkSessionConfigBuilder {
	constructor(private readonly options: SdkSessionConfigBuilderOptions) {}

	/** The Base URL the provider record holds now, which open chats follow after a saved change. */
	private currentBaseUrl(providerId: string | undefined): string | undefined {
		const store = this.options.providerConfigStore
		if (!store || !providerId) {
			return undefined
		}
		try {
			return store.read(parseProviderId(providerId)).baseUrl
		} catch (error) {
			Logger.warn(`[SdkSessionConfigBuilder] Could not read the ${providerId} provider record:`, error)
			return undefined
		}
	}

	async build(input: SessionConfigInput): Promise<Awaited<ReturnType<typeof buildSessionConfig>>> {
		// Cline Cubed: a chat on its own profile is built from it. A caller may give the profile itself
		// (a chat that has no id yet); otherwise it is found by the chat's id.
		const profile =
			input.profile ?? (await this.options.getChatProfile?.(input.sessionId, input.mode === "plan" ? "plan" : "act"))
		const config = await buildSessionConfig(profile ? { ...input, profile } : input)
		if (config.providerId && !config.modelId && !providerModelIsSetByProvider(config.providerId)) {
			config.modelId = NO_MODEL_SELECTED_ID
		}
		if (this.options.onConsecutiveMistakeLimitReached) {
			config.onConsecutiveMistakeLimitReached = this.options.onConsecutiveMistakeLimitReached
		}

		config.hooks = buildAgentHooks(this.options.stateManager, this.options.emitHookMessage, input.cwd)

		const modelInfo = config.knownModels?.[config.modelId]
		// The user's image limits reach the engine's own budget, so the two agree.
		// A chat on its own profile uses the profile's own limits.
		const limits = profile ? imageLimitsFromProfile(profile) : imageLimitsFromSettings(this.options.stateManager)
		config.mediaBudget = {
			maxTotalMediaBytes: limits.maxTotalBytes,
			maxImageEncodedBytes: limits.maxImageEncodedBytes,
			maxImageDecodedBytes: limits.maxImageDecodedBytes,
		}
		// Cline Cubed: the Rules panel's on/off switches reach the engine. Read on every request,
		// so a switch applies to the next message in chats already open. Only a stored `false`
		// is off; a file the panel has never switched counts as on, as the panel shows it.
		const stateManager = this.options.stateManager
		const switchedOff = (toggles: Record<string, boolean> | undefined, paths: string[]) =>
			Object.entries(toggles ?? {}).some(([key, on]) => on === false && paths.includes(resolvePath(key)))
		config.isInstructionEnabled = (kind, filePath) => {
			if (kind === "rule") {
				const paths = [resolvePath(filePath)]
				return !(
					switchedOff(stateManager.getGlobalSettingsKey("globalClineRulesToggles"), paths) ||
					switchedOff(stateManager.getWorkspaceStateKey("localClineRulesToggles"), paths) ||
					switchedOff(stateManager.getWorkspaceStateKey("localAgentsRulesToggles"), paths)
				)
			}
			// The panel switches a skill by its folder; the engine names its SKILL.md file.
			const paths = [resolvePath(filePath), resolvePath(dirname(filePath))]
			return !(
				switchedOff(stateManager.getGlobalSettingsKey("globalSkillsToggles"), paths) ||
				switchedOff(stateManager.getWorkspaceStateKey("localSkillsToggles"), paths)
			)
		}
		// A quiet informational line in the chat, drawn in faint gray: information, never an alarm.
		const emitNotice = (text: string, sessionId: string | undefined) => {
			const message: ClineMessage = { ts: Date.now(), type: "say", say: "notice", text, partial: false }
			if (this.options.emitSessionMessage) {
				this.options.emitSessionMessage(message, sessionId)
			} else {
				this.options.emitHookMessage(message)
			}
		}
		config.extensions = [
			...(config.extensions ?? []),
			createAlwaysRememberedFilesExtension({
				cwd: config.cwd,
				// Cline Cubed: decided on each message from the chat's CURRENT address, which a saved
				// Base URL change now reaches in open chats; the answer is remembered per address.
				isEndpointLocal: createEndpointLocalCheck(() => ({
					providerId: config.providerId,
					// A chat on its own profile keeps the profile's address, whatever the provider record holds.
					baseUrl: profile ? config.baseUrl : (this.currentBaseUrl(config.providerId) ?? config.baseUrl),
				})),
				compactionTriggerTokens: modelInfo ? resolveCompactionTriggerTokens(modelInfo) : undefined,
				emitWarning: (text, sessionId) => {
					const message: ClineMessage = { ts: Date.now(), type: "say", say: "error", text, partial: false }
					if (this.options.emitSessionMessage) {
						this.options.emitSessionMessage(message, sessionId)
					} else {
						this.options.emitHookMessage(message)
					}
				},
				emitNotice,
			}),
			createImageDescriptionsExtension({
				stateManager: this.options.stateManager,
				providerConfigStore: this.options.providerConfigStore,
				emitNotice,
				mode: input.mode,
				profile,
			}),
			// Cline Cubed: a suggested consent reply for the chat input after a reply that asks for one.
			createConsentSuggestionExtension({
				enabled: () => this.options.stateManager.getGlobalSettingsKey("consentSuggestionEnabled") !== false,
				emit: (suggestion, sessionId) => {
					const message = consentSuggestionMessage(suggestion)
					if (this.options.emitSessionMessage) {
						this.options.emitSessionMessage(message, sessionId)
					} else {
						this.options.emitHookMessage(message)
					}
				},
			}),
		]

		return config
	}
}
