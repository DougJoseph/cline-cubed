import type { ChatProfileView } from "@shared/model-profiles"

/** The figures of the model a chat runs on, as the panel shows them. */
export interface ChatModelFigures {
	apiProvider?: string
	/** Both an input and an output price are set, which an OpenAI Compatible chat needs to show its cost. */
	pricesSet: boolean
	contextWindow?: number
	supportsImages: boolean
	supportsPromptCache: boolean
}

/**
 * Cline Cubed: a chat on its own profile runs that profile's provider and model, so its figures are the
 * profile's; a chat that follows the default has the shared setup's.
 */
export function chatModelFigures(
	chatProfile: ChatProfileView | undefined,
	shared: {
		apiProvider?: string
		openAiModelInfo?: { inputPrice?: number; outputPrice?: number }
		modelInfo?: { contextWindow?: number; supportsImages?: boolean; supportsPromptCache?: boolean }
	},
): ChatModelFigures {
	if (chatProfile) {
		return {
			apiProvider: chatProfile.apiProvider,
			pricesSet: chatProfile.pricesSet,
			contextWindow: chatProfile.contextWindow,
			supportsImages: chatProfile.supportsImages,
			supportsPromptCache: chatProfile.supportsPromptCache,
		}
	}
	return {
		apiProvider: shared.apiProvider,
		pricesSet: !!(shared.openAiModelInfo?.inputPrice && shared.openAiModelInfo?.outputPrice),
		contextWindow: shared.modelInfo?.contextWindow,
		supportsImages: shared.modelInfo?.supportsImages === true,
		supportsPromptCache: shared.modelInfo?.supportsPromptCache === true,
	}
}
