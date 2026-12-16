import type { ModelInfo } from "@shared/api"
import { toLegacyApiProvider } from "@shared/model-catalog/provider-helpers"
import type { ChatProfileView, ModelProfile } from "@shared/model-profiles"
import { reasoningEffortLevels } from "@shared/reasoning-effort-support"
import { isOpenaiReasoningEffort, type OpenaiReasoningEffort } from "@shared/storage/types"
import type { ModelSelectionOverrides } from "@/sdk/model-catalog/contracts"
import { parseProviderId } from "@/sdk/model-catalog/provider-id"
import { resolveRuntimeModelSelection } from "@/sdk/model-catalog/store"
import { Logger } from "@/shared/services/Logger"

/**
 * Cline Cubed: the model of a chat's own profile as a chat on it runs it: the model's own information
 * with the profile's model settings on it, the way the chat's setup is built. Undefined when it cannot
 * be read.
 */
export function profileModelInfo(profile: ModelProfile): ModelInfo | undefined {
	try {
		return resolveRuntimeModelSelection(
			parseProviderId(profile.providerId),
			profile.modelId,
			(profile.overrides ?? {}) as ModelSelectionOverrides,
		).modelInfo
	} catch (error) {
		Logger.warn("Could not read the model of a chat's profile:", error)
		return undefined
	}
}

/**
 * Cline Cubed: the effort levels the model of a chat's own profile takes, decided by the same rule
 * the Settings pickers, the mode popup and the Remote Control page use for the shared setup.
 */
export function profileEffortLevels(
	profile: ModelProfile,
	modelInfo: ModelInfo | undefined = profileModelInfo(profile),
): readonly OpenaiReasoningEffort[] | undefined {
	return reasoningEffortLevels({
		providerId: toLegacyApiProvider(profile.providerId),
		modelId: profile.modelId,
		supportsReasoning: modelInfo?.supportsReasoning,
	})
}

/**
 * Cline Cubed: a chat's own profile as its panel and the Remote Control page show it: its name, its
 * model, the effort the chat sends (its own, else the profile's), the levels its model takes, and the
 * model's figures the panel shows. `profile` is the chat's profile with the chat's own effort on it.
 */
export function chatProfileView(profile: ModelProfile, defaultName: string): ChatProfileView {
	const modelInfo = profileModelInfo(profile)
	const effortLevels = profileEffortLevels(profile, modelInfo)
	const effort =
		effortLevels && isOpenaiReasoningEffort(profile.reasoningEffort) && effortLevels.includes(profile.reasoningEffort)
			? profile.reasoningEffort
			: undefined
	return {
		name: profile.name,
		modelId: profile.modelId,
		...(effort ? { effort } : {}),
		...(effortLevels ? { effortLevels: [...effortLevels] } : {}),
		defaultName,
		apiProvider: toLegacyApiProvider(profile.providerId),
		...(modelInfo?.contextWindow ? { contextWindow: modelInfo.contextWindow } : {}),
		supportsImages: modelInfo?.supportsImages === true,
		supportsPromptCache: modelInfo?.supportsPromptCache === true,
		pricesSet: !!modelInfo?.inputPrice && !!modelInfo?.outputPrice,
	}
}
