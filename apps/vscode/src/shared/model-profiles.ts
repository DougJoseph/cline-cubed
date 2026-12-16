/**
 * Cline Cubed: a profile is a named, complete model setup that can be switched to in one action,
 * for Plan or Act. It holds every field Settings writes for a mode's model, so two setups under
 * the same provider (two models at one OpenAI Compatible base URL, say) no longer overwrite each
 * other. It never holds a key: it uses the key already saved for its provider.
 */
import type { ModelInfo } from "./api"
import type { OpenaiReasoningEffort } from "./storage/types"

/** The provider-level reasoning a profile restores (`providers.json` `reasoning`). */
export interface ModelProfileReasoning {
	enabled?: boolean
	effort?: string
	budgetTokens?: number
}

/** The model's own settings a profile restores (the per-model overrides in `models.json`). */
export interface ModelProfileOverrides {
	name?: string
	maxTokens?: number
	contextWindow?: number
	maxInputTokens?: number
	capabilities?: string[]
	supportsVision?: boolean
	supportsAttachments?: boolean
	supportsReasoning?: boolean
	inputPrice?: number
	outputPrice?: number
	cacheReadsPrice?: number
	cacheWritesPrice?: number
	temperature?: number
	apiFormat?: ModelInfo["apiFormat"]
}

/** The "Images sent to the model" settings a profile restores. */
export interface ModelProfileImages {
	imagesTotalLimitMb: number
	imagesPerImageLimitMb: number
	imagesPerImageDecodedLimitMb: number
	imageDescriber: "imageModeFirst" | "mainModelFirst"
	earlierImages: "pictures" | "descriptions"
}

export interface ModelProfile {
	name: string
	/** Provider id as the provider config store names it, e.g. "openai" for OpenAI Compatible. */
	providerId: string
	baseUrl?: string
	/** Provider-level context window (`providers.json` `contextWindow`). */
	providerContextWindow?: number
	reasoning?: ModelProfileReasoning
	modelId: string
	overrides?: ModelProfileOverrides
	/** The mode's reasoning effort (`planModeReasoningEffort` / `actModeReasoningEffort`). */
	reasoningEffort?: string
	/** The mode's thinking budget (`planModeThinkingBudgetTokens` / `actModeThinkingBudgetTokens`). */
	thinkingBudgetTokens?: number
	images: ModelProfileImages
	savedAt: number
	/**
	 * The names this profile had before it was renamed. A chat remembers its profile by name, so a
	 * chat still holding an old name finds its profile through this list.
	 */
	previousNames?: string[]
}

/** The profile last chosen or saved for each mode, by name. */
export interface ModelProfileActive {
	plan?: string
	act?: string
}

/**
 * A chat's own profile as its panel and the Remote Control page show it, for the chat's current mode.
 * Present only for a chat that has a profile of its own; a chat that follows the default has none.
 */
export interface ChatProfileView {
	name: string
	modelId: string
	/** The effort the chat sends: its own when it was given one, else the profile's. */
	effort?: OpenaiReasoningEffort
	/** The levels the profile's model takes; absent when it takes no effort. */
	effortLevels?: OpenaiReasoningEffort[]
	/** The default's profile for the mode, "" when the default matches no saved profile. */
	defaultName: string
	/** The profile's provider, as the panel names providers ("openai" for OpenAI Compatible). */
	apiProvider: string
	/** The context window the chat runs with; absent when its model's is not known. */
	contextWindow?: number
	/** Whether the chat's model takes pictures (Settings → the profile → Model Configuration → "Supports Images"). */
	supportsImages: boolean
	supportsPromptCache: boolean
	/** Whether the model has both an input and an output price, which an OpenAI Compatible chat needs to show its cost. */
	pricesSet: boolean
}

export const MODEL_PROFILE_NAME_MAX_LENGTH = 60
