import { OPENAI_REASONING_EFFORT_OPTIONS, type OpenaiReasoningEffort } from "./storage/types"
import { isClaudeOpusAdaptiveThinkingModel, supportsReasoningEffortForModel } from "./utils/reasoning-support"

/**
 * Cline Cubed: whether the model in use takes a reasoning effort, decided once for the Settings
 * pickers, the composer's mode popup and the Remote Control page, so the three can never disagree.
 */

/** How a provider's settings decide to offer an effort. */
export type ReasoningEffortRule =
	/** The adaptive-thinking Claude models always; any other model when it supports reasoning. */
	| "adaptive-or-reasoning"
	/** Decided by the model id (OpenAI's own models). */
	| "model-id"
	/** When the model supports reasoning. */
	| "reasoning"
	/** Always (the OpenAI-compatible form, used for OpenAI and every custom provider). */
	| "always"
	/** Never: the provider's settings offer no effort. */
	| "none"

/** Providers that have their own settings page, and the rule each one's page uses. */
const RULE_BY_PROVIDER: Record<string, ReasoningEffortRule> = {
	anthropic: "adaptive-or-reasoning",
	bedrock: "adaptive-or-reasoning",
	cline: "adaptive-or-reasoning",
	openrouter: "adaptive-or-reasoning",
	vertex: "adaptive-or-reasoning",
	"openai-codex": "model-id",
	"openai-native": "model-id",
	"claude-code": "reasoning",
	"cline-pass": "reasoning",
	litellm: "reasoning",
	moonshot: "reasoning",
	qwen: "reasoning",
	requesty: "reasoning",
	xai: "reasoning",
	zai: "reasoning",
	openai: "always",
	aihubmix: "none",
	asksage: "none",
	dify: "none",
	hicap: "none",
	lmstudio: "none",
	oca: "none",
	ollama: "none",
	"qwen-code": "none",
	sapaicore: "none",
	"vscode-lm": "none",
}

/**
 * Providers edited through the generic settings form, which offers an effort when the model supports
 * reasoning. The Settings page's provider registry checks its own list against this one in a test.
 */
export const GENERIC_SETTINGS_PROVIDER_IDS: ReadonlySet<string> = new Set([
	"baseten",
	"cerebras",
	"chutes",
	"deepseek",
	"doubao",
	"fireworks",
	"gemini",
	"groq",
	"huawei-cloud-maas",
	"huggingface",
	"minimax",
	"mistral",
	"nebius",
	"nousResearch",
	"poolside",
	"sambanova",
	"tencent-tokenhub",
	"together",
	"v0",
	"vercel-ai-gateway",
	"wandb",
	"xiaomi",
	"zai-coding-plan",
])

/** Providers with their own settings page (the rest use the generic or the OpenAI-compatible form). */
export const OWN_SETTINGS_PROVIDER_IDS: ReadonlySet<string> = new Set(
	Object.keys(RULE_BY_PROVIDER).filter((id) => id !== "openai"),
)

export function reasoningEffortRuleFor(providerId: string): ReasoningEffortRule {
	const rule = RULE_BY_PROVIDER[providerId]
	if (rule) {
		return rule
	}
	return GENERIC_SETTINGS_PROVIDER_IDS.has(providerId) ? "reasoning" : "always"
}

export interface ReasoningEffortModel {
	providerId: string
	modelId?: string
	supportsReasoning?: boolean
}

/** The effort levels the model takes, or undefined when it takes none. */
export function reasoningEffortLevels(model: ReasoningEffortModel): readonly OpenaiReasoningEffort[] | undefined {
	return takesReasoningEffort(model) ? OPENAI_REASONING_EFFORT_OPTIONS : undefined
}

export function takesReasoningEffort(model: ReasoningEffortModel): boolean {
	switch (reasoningEffortRuleFor(model.providerId)) {
		case "adaptive-or-reasoning":
			return isClaudeOpusAdaptiveThinkingModel(model.modelId) || model.supportsReasoning === true
		case "model-id":
			return supportsReasoningEffortForModel(model.modelId)
		case "reasoning":
			return model.supportsReasoning === true
		case "always":
			return true
		case "none":
			return false
	}
}

/**
 * What the provider's own settings store keeps for an effort, or undefined for a provider that keeps
 * it only in the mode's effort field (OpenAI's own models). Written beside the mode's effort field.
 */
export function providerReasoningPatch(
	providerId: string,
	effort: OpenaiReasoningEffort,
): { reasoning: { enabled: boolean; effort?: string } } | undefined {
	const rule = reasoningEffortRuleFor(providerId)
	if (rule === "model-id" || rule === "none") {
		return undefined
	}
	if (providerId === "anthropic") {
		// Anthropic's settings have always stored the chosen level as it is, "none" included.
		return { reasoning: { enabled: effort !== "none", effort } }
	}
	return { reasoning: { enabled: effort !== "none", effort: effort !== "none" ? effort : undefined } }
}

/**
 * The display name of an effort level, the same in Settings, the composer and the Remote Control page:
 * "none" shows as "No Effort", the others capitalized ("xhigh" shows as "Xhigh").
 */
export function reasoningEffortLabel(effort: OpenaiReasoningEffort): string {
	return effort === "none" ? "No Effort" : effort.charAt(0).toUpperCase() + effort.slice(1)
}
