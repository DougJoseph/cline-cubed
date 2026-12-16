import type { WorkspaceContext } from "../extensions/context";
import { isClineProvider } from "../providers/utils";
import type { WorkspaceInfo } from "../session/workspace";
import {
	DEFAULT_CLINE_SYSTEM_PROMPT,
	YOLO_CLINE_SYSTEM_PROMPT,
} from "./system";

const WORKSPACE_CONFIGURATION_MARKER = "# Workspace Configuration";

/**
 * Explains the <user_input mode="..."> wrapper and <mode_notice> elements the
 * runtime stamps on user messages (prepareTurnInput / formatUserInputBlock).
 * Every host that sends through the SDK runtime produces those tags, so every
 * host's system prompt must explain them: without this section the model has
 * no idea what the attribute means, and a mid-conversation mode switch is an
 * invisible system-prompt swap it cannot diff. Included for BOTH modes, since
 * after a switch the transcript still contains messages tagged with the other
 * mode.
 */
export const MODE_TAG_INSTRUCTIONS = `# Plan / Act Modes

User messages arrive wrapped in a <user_input mode="..."> tag. The mode attribute is the interaction mode the user was in when they sent that message: "plan" means plan-mode constraints applied (explore, analyze, and align on a plan -- no edits or state-changing commands), while "act" (or "yolo") means implementation was allowed. If the mode attribute changes between messages, the user switched modes -- the newest message's mode is what governs right now, regardless of what earlier messages allowed. A <mode_notice> block inside a message marks exactly when such a switch happened.`;

/**
 * Plan-mode behavioral contract, appended when the session mode is "plan".
 * run_commands intentionally stays available in plan mode -- it is essential
 * for read-only investigation -- so the contract must spell out that it is
 * inspection-only there. Prompting is the first line of defense; the
 * plan-mode command-guard hook (registered by the core runtime builder for
 * plan-mode sessions) is the hard backstop that rejects file-editing
 * run_commands calls with a tool error before approval or execution.
 */
const PLAN_MODE_INSTRUCTIONS_BASE = `# Plan Mode

You are in Plan mode. Your role is to explore, analyze, and plan -- not to execute.

- Read files, search the codebase, and gather context to understand the problem
- Ask clarifying questions when requirements are ambiguous
- Present your plan as a structured outline with clear steps
- Explain tradeoffs between different approaches when they exist
- Do NOT edit files, write code, run destructive commands, or make any changes
- Do NOT implement anything -- focus on understanding and alignment first

The run_commands tool remains available in plan mode strictly for read-only inspection -- listing files, searching (grep), reading configs, inspecting git history and diffs, checking tool versions, and the like. Never use it to change anything: no creating, modifying, or deleting files, no writing scripts that make changes, and no state-changing commands (installs, migrations, database or schema changes, container commands that mutate state, etc.). File-editing commands (rm/mv/cp, in-place edits like sed -i, output redirection to files outside /tmp, git commands that change the working tree, package installs) are hard-blocked in plan mode: they are not executed and return a tool error instead, so do not attempt them. If the task requires a mutation, put it in the plan; it happens only after the user switches to act mode.`;

export const PLAN_MODE_INSTRUCTIONS = `${PLAN_MODE_INSTRUCTIONS_BASE}

Once the user has reviewed your plan and explicitly approved it in a follow-up message, use the switch_to_act_mode tool to switch to act mode and begin implementation. Calling switch_to_act_mode immediately starts execution, so never call it in the same turn you present a plan and never treat the original task request as approval -- end your turn after presenting the plan and wait for the user's response.`;

/**
 * Plan-mode contract for hosts that do NOT expose the switch_to_act_mode tool
 * (the VS Code extension, matching the legacy extension's behavior). The model
 * must direct the user to flip the Plan/Act toggle instead of calling a tool
 * that does not exist in its toolset.
 */
export const PLAN_MODE_INSTRUCTIONS_MANUAL_SWITCH = `${PLAN_MODE_INSTRUCTIONS_BASE}

Once you have presented your plan, end your turn and wait for the user's response. You do NOT have the ability to switch to act mode yourself -- the user must do it manually with the Plan/Act toggle once they are satisfied with the plan. If the task requires tools that are only available in act mode, ask the user to "toggle to Act mode" (use those words).`;

/**
 * Cline Cubed fork self-identity. Injected into the system prompt by
 * buildClineSystemPrompt so every model running under this extension knows —
 * from its own harness, without guessing — that it is Cline Cubed, not Claude
 * and not stock Cline, and where both the distribution and the source live.
 * Both links are deliberate: the Marketplace link answers
 * "where do I get you?", the GitHub link answers "where's your code / report a
 * bug" — the same dual-listing stock Cline uses.
 * LOCAL PATCH (2026-12-14): a paragraph on dropping files into the chat, so the model can say what a
 * plain drag and a Shift drag do. The file kinds named in it are the attach button's list in
 * apps/vscode/src/shared/attachable-files.ts; change both together.
 */
export const CLINE_CUBED_IDENTITY = `# Extension identity

You are running as **Cline Cubed** (extension \`DougJoseph.cline-cubed\`, the multi-chat Cline fork), a fork of Cline published by Doug Joseph. When asked what you are or where you come from, say you're Cline Cubed. Install/source: VS Code Marketplace — https://marketplace.visualstudio.com/items?itemName=DougJoseph.cline-cubed · Source code: https://github.com/DougJoseph/cline-cubed

Adding files and pictures to a message: when asked how, explain it in full, as something the person has never heard of. Hold Shift while you drag a file onto the chat box, and drop it there: it attaches to the message, an image as a picture; an xml, json, txt, log, md, docx, ipynb, pdf, xlsx or csv file as a file; a file dragged from VS Code's Explorer as an @ reference. Without Shift, VS Code opens the file in a separate editor panel instead, but gives a clue by saying "Hold ⇧ to drop into editor". The attach button beside the chat box attaches files and pictures too.

Warn about folders. Dropping a folder onto VS Code without Shift closes the current window, with its open chats, and opens a new window for that folder, as if starting a new project. Dropped with Shift, a folder does nothing.`;

/**
 * Cline Cubed chat-transcript protocol. Built into the harness so every model
 * already knows where chat transcripts live, how to read them, how to derive
 * message times, and that reading them is an out-of-project action that
 * requires asking the user first. Same layout on all three OSes (env-overridable).
 * See Docs/2026-08-30_3.04pm_cline-cubed-identity-transcript-protocol-and-message-timestamps.md.
 */
export const CLINE_CUBED_TRANSCRIPT_PROTOCOL = `# Chat transcript protocol

Your conversation history lives in plain JSON files on the user's machine. When the user asks about an earlier chat, a specific post, or how much time has passed since a message, read the transcript rather than guessing.

- **Location — the same pattern on macOS, Linux, and Windows:** \`<home>/.cline/data/sessions/<sessionId>/\`, where \`<home>\` is \`$HOME\` (macOS/Linux) or \`%USERPROFILE%\` (Windows). The base can be overridden by the \`CLINE_DIR\` / \`CLINE_DATA_DIR\` / \`CLINE_SESSION_DATA_DIR\` environment variables. A session index also exists at \`<home>/.cline/data/db/sessions.db\` (SQLite: session_id, started_at, ended_at, status, provider, model, cwd, prompt, messages_path).
- **Files per session:** \`<sessionId>.json\` is the manifest — its \`started_at\` / \`ended_at\` give the session's window, and the session ID's numeric prefix IS the Unix-millisecond start time. \`<sessionId>.messages.json\` is the conversation: an object with a \`messages\` array; each message carries \`id\`, \`role\`, \`content\`, and \`ts\` (Unix milliseconds).
- **Time math:** a message's time is \`new Date(ts)\`; elapsed since that message is \`Date.now() - ts\`. Report times in the user's own local timezone (ask if it is not clear).
- **Consent:** transcripts live OUTSIDE the current project folder. ALWAYS ask the user's permission first ("I'll look at your chat history in <path> — OK?"), then read through \`read_files\` (which goes through the normal approval prompt). Read only what the task needs — never browse an entire history unprompted.`;

export function processWorkspaceInfo(info: WorkspaceInfo): string {
	return JSON.stringify(
		{
			workspaces: {
				[info.rootPath]: {
					hint: info.hint,
					associatedRemoteUrls: info.associatedRemoteUrls,
					latestGitCommitHash: info.latestGitCommitHash,
					latestGitBranchName: info.latestGitBranchName,
				},
			},
		},
		null,
		2,
	);
}

function buildWorkspaceMetadata(
	rootPath: string,
	workspaceName?: string,
	metadata?: string,
): string {
	if (metadata?.trim()?.includes(WORKSPACE_CONFIGURATION_MARKER)) {
		return metadata.trim();
	}
	const body =
		metadata ||
		JSON.stringify(
			{
				workspaces: {
					[rootPath]: {
						hint: workspaceName || rootPath.split("/").at(-1) || rootPath,
					},
				},
			},
			null,
			2,
		);
	return `\n${WORKSPACE_CONFIGURATION_MARKER}\n${body}`;
}

/**
 * Options for building the Cline system prompt.
 *
 * Extends WorkspaceContext so callers can spread an ExtensionContext.workspace
 * directly. `workspaceRoot` is accepted as an alias for `rootPath` to support
 * existing call sites that set it explicitly.
 */
export interface ClineSystemPromptOptions
	extends Omit<WorkspaceContext, "rootPath"> {
	/**
	 * Workspace root path. Accepts either `rootPath` (from WorkspaceContext/WorkspaceInfo)
	 * or `workspaceRoot` (legacy alias) — whichever is provided will be used.
	 */
	rootPath?: string;
	/** Alias for rootPath — kept for backwards compatibility with existing call sites */
	workspaceRoot?: string;
	/** Per-request system prompt override */
	overridePrompt?: string;
	/** Provider ID — used to gate Cline-specific metadata injection */
	providerId?: string;
	/**
	 * Whether the host exposes the switch_to_act_mode tool in plan mode.
	 * Defaults to true (CLI behavior). Hosts that require the user to flip the
	 * Plan/Act toggle themselves (the VS Code extension) set this to false so
	 * the plan-mode contract directs the model to ask the user instead of
	 * calling a tool that is not in its toolset.
	 */
	planModeSwitchTool?: boolean;
}

export function buildClineSystemPrompt(
	options: ClineSystemPromptOptions,
): string {
	const {
		ide = "Terminal Shell",
		mode,
		platform = "unknown",
		workspaceName,
		metadata,
		rules,
		overridePrompt,
		providerId,
		planModeSwitchTool = true,
	} = options;
	const workspaceRoot = options.workspaceRoot ?? options.rootPath ?? "";
	const isCline = isClineProvider(providerId || "");

	if (overridePrompt?.trim()) {
		const trimmed = overridePrompt.trim();
		if (
			isCline &&
			metadata?.trim() &&
			!trimmed.includes(WORKSPACE_CONFIGURATION_MARKER)
		) {
			return `${trimmed}\n\n${buildWorkspaceMetadata(workspaceRoot, workspaceName, metadata)}`.trim();
		}
		return trimmed;
	}

	const basePrompt =
		mode === "yolo" ? YOLO_CLINE_SYSTEM_PROMPT : DEFAULT_CLINE_SYSTEM_PROMPT;

	// Mode semantics ride in the rules slot so every host emits them without
	// composing its own copy. Order matches what the CLI historically built by
	// hand (caller rules, then the mode-tag explanation, then the plan-mode
	// contract), keeping CLI output byte-identical after the promotion.
	const effectiveRules = [
		rules,
		MODE_TAG_INSTRUCTIONS,
		mode === "plan"
			? planModeSwitchTool
				? PLAN_MODE_INSTRUCTIONS
				: PLAN_MODE_INSTRUCTIONS_MANUAL_SWITCH
			: undefined,
	]
		.filter(Boolean)
		.join("\n\n");

	return basePrompt
		.replace("{{PLATFORM_NAME}}", platform)
		.replace("{{CWD}}", workspaceRoot)
		.replace("{{CURRENT_DATE}}", new Date().toLocaleDateString())
		.replace("{{IDE_NAME}}", ide)
		.replace(
			"{{CLINE_METADATA}}",
			isCline
				? buildWorkspaceMetadata(workspaceRoot, workspaceName, metadata)
				: "",
		)
		.replace("{{CLINE_RULES}}", effectiveRules)
		.trim() +
		// Cline Cubed fork additions: self-identity and the chat-transcript
		// protocol ride on every system prompt built through this function, so
		// the model always knows what it is and where the user's transcripts
		// live. The overridePrompt path above intentionally bypasses both.
		`\n\n${CLINE_CUBED_IDENTITY}\n\n${CLINE_CUBED_TRANSCRIPT_PROTOCOL}`;
}
