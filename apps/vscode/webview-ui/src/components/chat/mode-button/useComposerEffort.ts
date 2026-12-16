import { providerReasoningPatch, reasoningEffortLabel, reasoningEffortLevels } from "@shared/reasoning-effort-support"
import { isOpenaiReasoningEffort, type Mode, type OpenaiReasoningEffort } from "@shared/storage/types"
import { reasoningEffortFromThinkingBudget } from "@shared/utils/reasoning-support"
import { useCallback } from "react"
import { setHeldChatProfile, useHeldChatProfile } from "@/components/chat/heldChatProfile"
import { getModeSpecificFields } from "@/components/settings/utils/providerUtils"
import { useApiConfigurationHandlers } from "@/components/settings/utils/useApiConfigurationHandlers"
import { type ProviderId, useExtensionState } from "@/context/ExtensionStateContext"
import { useNormalizedApiConfiguration } from "@/hooks/useNormalizedApiConfiguration"
import { writeProviderConfigOnce } from "@/hooks/useProviderConfig"
import { ModelsServiceClient } from "@/services/grpc-client"

export interface ComposerEffort {
	/** The levels the model in use takes; undefined when it takes no reasoning effort. */
	levels: readonly OpenaiReasoningEffort[] | undefined
	/** The level this mode sends, as the Settings selector shows it; undefined for "Model default". */
	selected: OpenaiReasoningEffort | undefined
	/** "High", or undefined when the model takes no effort or none is stored. */
	label: string | undefined
	/** Writes what the Settings page's selector writes for this mode and this provider. */
	setEffort: (effort: OpenaiReasoningEffort) => Promise<void>
}

/**
 * Cline Cubed: the reasoning effort of the model the chat's mode uses, for the composer's mode popup
 * and the profile button. Whether the model takes an effort comes from the shared helper the Settings
 * pickers use, and a change writes exactly what the Settings selector writes, so the two never disagree.
 *
 * A chat on a profile of its own keeps its own effort: the levels are its profile's model's, and a
 * change reaches that chat only. In a panel with no chat yet and a profile held for it, a change is
 * held with the profile. Either way nothing shared is written.
 */
export function useComposerEffort(mode: Mode): ComposerEffort {
	const { apiConfiguration, chatProfile, surfaceBoundTaskId, getSurfaceBoundTaskId } = useExtensionState()
	const heldChoice = useHeldChatProfile()
	const { handleModeFieldChange } = useApiConfigurationHandlers()
	const { selectedProvider, selectedModelId, selectedModelInfo } = useNormalizedApiConfiguration(mode)

	const levels = reasoningEffortLevels({
		providerId: selectedProvider,
		modelId: selectedModelId,
		supportsReasoning: selectedModelInfo?.supportsReasoning,
	})

	const modeFields = getModeSpecificFields(apiConfiguration, mode)
	const budgetEffort = reasoningEffortFromThinkingBudget(modeFields.thinkingBudgetTokens)
	const selected = !levels
		? undefined
		: isOpenaiReasoningEffort(modeFields.reasoningEffort) && levels.includes(modeFields.reasoningEffort)
			? modeFields.reasoningEffort
			: budgetEffort && levels.includes(budgetEffort)
				? budgetEffort
				: undefined

	const setEffort = useCallback(
		async (effort: OpenaiReasoningEffort) => {
			await handleModeFieldChange({ plan: "planModeReasoningEffort", act: "actModeReasoningEffort" }, effort, mode)
			const patch = providerReasoningPatch(selectedProvider, effort)
			if (patch) {
				await writeProviderConfigOnce(selectedProvider as ProviderId, patch)
			}
		},
		[handleModeFieldChange, mode, selectedProvider],
	)

	const setChatEffort = useCallback(
		async (effort: OpenaiReasoningEffort) => {
			const sessionId = getSurfaceBoundTaskId()
			if (sessionId) {
				await ModelsServiceClient.setChatProfileEffort({ sessionId, mode: mode === "plan" ? "plan" : "act", effort })
			}
		},
		[getSurfaceBoundTaskId, mode],
	)
	const setHeldEffort = useCallback(
		async (effort: OpenaiReasoningEffort) => {
			if (heldChoice) {
				setHeldChatProfile({ ...heldChoice, effort })
			}
		},
		[heldChoice],
	)

	const own = surfaceBoundTaskId ? chatProfile : heldChoice
	if (own) {
		const ownSelected = own.effort && own.effortLevels?.includes(own.effort) ? own.effort : undefined
		return {
			levels: own.effortLevels,
			selected: ownSelected,
			label: ownSelected ? reasoningEffortLabel(ownSelected) : undefined,
			setEffort: surfaceBoundTaskId ? setChatEffort : setHeldEffort,
		}
	}

	return { levels, selected, label: selected ? reasoningEffortLabel(selected) : undefined, setEffort }
}
