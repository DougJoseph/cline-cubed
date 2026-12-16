import {
	applyChatModePreset,
	CHAT_MODE_PRESETS,
	CHAT_MODES,
	type ChatModeName,
	type ChatModePreset,
	type ChatModeState,
	chatModeName,
	type ModeAction,
	modeActionsFrom,
	withModeAction,
} from "@shared/chat-modes"
import {
	ModelsApiConfiguration,
	ResolveModelInfoRequest,
	UpdateApiConfigurationPartialRequest,
	WriteProviderConfigPatch,
	WriteProviderConfigRequest,
} from "@shared/proto/cline/models"
import { providerReasoningPatch, reasoningEffortLevels } from "@shared/reasoning-effort-support"
import { isOpenaiReasoningEffort, type OpenaiReasoningEffort } from "@shared/storage/types"
import { reasoningEffortFromThinkingBudget } from "@shared/utils/reasoning-support"
import type { Controller } from "@/core/controller"
import { resolveModelInfo } from "@/core/controller/models/resolveModelInfo"
import { updateApiConfigurationPartial } from "@/core/controller/models/updateApiConfigurationPartial"
import { writeProviderConfig } from "@/core/controller/models/writeProviderConfig"

/**
 * Cline Cubed: a chat's mode as the Remote Control page is shown it and changes it. The page works
 * nothing out itself: the preset name, Plan or Act, the five options, the effort and the levels the
 * chat's model takes all come from here, through the same per-chat functions VS Code's mode button
 * reaches, so a change made on the phone and one made in VS Code write exactly the same things.
 * With no chat named (a new chat the phone has asked for, not started yet), it is the mode a new chat
 * starts with.
 */
export interface RemoteChatMode {
	preset: ChatModeName
	mode: "plan" | "act"
	actions: Record<ModeAction, boolean>
	/** The effort the chat's mode sends; absent for "Model default" or a model that takes none. */
	effort?: OpenaiReasoningEffort
	/** The levels the chat's model takes; absent when it takes no effort. */
	effortLevels?: readonly OpenaiReasoningEffort[]
	/**
	 * The profile the chat runs on in its mode: its own, else the default's. Absent when the chat
	 * follows the default and the default matches no saved profile.
	 */
	profile?: string
	/** The presets the page offers, in order, and the name and description of every mode, from the one table. */
	presets: readonly ChatModePreset[]
	modes: Record<ChatModeName, { label: string; description: string }>
}

const PAGE_MODES = Object.fromEntries(
	Object.values(CHAT_MODES).map((info) => [info.id, { label: info.label, description: info.description }]),
) as Record<ChatModeName, { label: string; description: string }>

/** How long the model's reasoning support is kept before it is looked up again. */
const MODEL_LOOKUP_MS = 30_000
const modelLookups = new Map<string, { at: number; providerId: string; modelId: string; supportsReasoning?: boolean }>()

async function chatModeState(controller: Controller, chatId: string | undefined): Promise<ChatModeState> {
	return chatId ? controller.loadChatModeState(chatId) : controller.getNewChatModeState()
}

function modeProviderId(controller: Controller, mode: "plan" | "act"): string {
	const apiConfiguration = controller.stateManager.getApiConfiguration()
	return (mode === "plan" ? apiConfiguration.planModeApiProvider : apiConfiguration.actModeApiProvider) ?? ""
}

async function modeModel(controller: Controller, mode: "plan" | "act") {
	const providerId = modeProviderId(controller, mode)
	const key = `${mode}:${providerId}`
	const known = modelLookups.get(key)
	if (known && Date.now() - known.at < MODEL_LOOKUP_MS) {
		return known
	}
	const resolved = await resolveModelInfo(controller, ResolveModelInfoRequest.create({ providerId, mode }))
	const looked = {
		at: Date.now(),
		providerId,
		modelId: resolved.modelId,
		supportsReasoning: resolved.modelInfo?.supportsReasoning,
	}
	modelLookups.set(key, looked)
	return looked
}

/** The effort a mode sends, read as the Settings selector reads it. */
function storedEffort(controller: Controller, mode: "plan" | "act", levels: readonly OpenaiReasoningEffort[]) {
	const apiConfiguration = controller.stateManager.getApiConfiguration()
	const effort = mode === "plan" ? apiConfiguration.planModeReasoningEffort : apiConfiguration.actModeReasoningEffort
	if (isOpenaiReasoningEffort(effort) && levels.includes(effort)) {
		return effort
	}
	const budget = reasoningEffortFromThinkingBudget(
		mode === "plan" ? apiConfiguration.planModeThinkingBudgetTokens : apiConfiguration.actModeThinkingBudgetTokens,
	)
	return budget && levels.includes(budget) ? budget : undefined
}

export async function readRemoteChatMode(controller: Controller, chatId: string | undefined): Promise<RemoteChatMode> {
	const state = await chatModeState(controller, chatId)
	// A chat on its own profile shows that profile, its model's levels and the chat's own effort.
	const own = chatId ? await controller.chatProfileView(chatId, state.mode) : undefined
	if (own) {
		return {
			preset: chatModeName(state),
			mode: state.mode,
			actions: state.actions,
			...(own.effort ? { effort: own.effort } : {}),
			...(own.effortLevels ? { effortLevels: own.effortLevels } : {}),
			profile: own.name,
			presets: CHAT_MODE_PRESETS,
			modes: PAGE_MODES,
		}
	}
	const model = await modeModel(controller, state.mode)
	const effortLevels = reasoningEffortLevels(model)
	const effort = effortLevels ? storedEffort(controller, state.mode, effortLevels) : undefined
	const defaultProfile = controller.stateManager.getGlobalStateKey("modelProfileActive")?.[state.mode]
	return {
		preset: chatModeName(state),
		mode: state.mode,
		actions: state.actions,
		...(effort ? { effort } : {}),
		...(effortLevels ? { effortLevels } : {}),
		...(defaultProfile ? { profile: defaultProfile } : {}),
		presets: CHAT_MODE_PRESETS,
		modes: PAGE_MODES,
	}
}

async function writeChatModeState(controller: Controller, chatId: string | undefined, next: ChatModeState): Promise<void> {
	if (chatId) {
		await controller.setChatModeState(chatId, next)
	} else {
		await controller.setNewChatModeState(next)
	}
}

/** A preset chosen on the page: the same change VS Code's mode popup makes. */
export async function setRemoteChatPreset(controller: Controller, chatId: string | undefined, preset: ChatModePreset) {
	await writeChatModeState(controller, chatId, applyChatModePreset(await chatModeState(controller, chatId), preset))
}

/** One of the five options turned on or off on the page. */
export async function setRemoteChatAction(
	controller: Controller,
	chatId: string | undefined,
	action: ModeAction,
	enabled: boolean,
) {
	await writeChatModeState(controller, chatId, withModeAction(await chatModeState(controller, chatId), action, enabled))
}

/**
 * An effort level chosen on the page: what the Settings page's selector writes for the chat's mode
 * (both modes when Plan and Act share one model) and, for most providers, the provider's own setting.
 */
export async function setRemoteChatEffort(controller: Controller, chatId: string | undefined, effort: OpenaiReasoningEffort) {
	const state = await chatModeState(controller, chatId)
	// Cline Cubed: a chat on its own profile keeps its own effort; nothing shared is written for it.
	if (chatId && (await controller.chatProfileView(chatId, state.mode))) {
		await controller.setChatProfileEffort(chatId, state.mode, effort)
		return
	}
	const model = await modeModel(controller, state.mode)
	if (!reasoningEffortLevels(model)?.includes(effort)) {
		return
	}
	const separate = controller.stateManager.getGlobalSettingsKey("planActSeparateModelsSetting")
	const fields: ("planModeReasoningEffort" | "actModeReasoningEffort")[] = separate
		? [state.mode === "plan" ? "planModeReasoningEffort" : "actModeReasoningEffort"]
		: ["planModeReasoningEffort", "actModeReasoningEffort"]
	const values: Partial<Record<(typeof fields)[number], string>> = {}
	for (const field of fields) {
		values[field] = effort
	}
	await updateApiConfigurationPartial(
		controller,
		UpdateApiConfigurationPartialRequest.create({
			apiConfiguration: ModelsApiConfiguration.create(values),
			updateMask: fields,
		}),
	)
	const patch = providerReasoningPatch(model.providerId, effort)
	if (patch) {
		await writeProviderConfig(
			controller,
			WriteProviderConfigRequest.create({ providerId: model.providerId, patch: WriteProviderConfigPatch.create(patch) }),
		)
	}
}

/** The five options as the page's switches show them. */
export function remoteAutoApprove(mode: RemoteChatMode): Record<string, boolean> {
	return { ...modeActionsFrom(mode.actions) }
}
