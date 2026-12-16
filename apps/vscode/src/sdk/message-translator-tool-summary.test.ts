import type { Message as SdkMessage } from "@cline/llms"
import type { AgentEvent } from "@cline/shared"
import type { ClineMessage } from "@shared/ExtensionMessage"
import { describe, expect, it } from "vitest"
import {
	buildToolApprovalAskMessage,
	callSummaryOf,
	MessageTranslatorState,
	sdkMessagesToClineMessages,
	translateSessionEvent,
} from "./message-translator"

/** Cline Cubed: the model's line for a tool call (`description`, or `call_summary` on MCP) on every row it makes. */

function run(state: MessageTranslatorState, event: Partial<AgentEvent>): ClineMessage[] {
	return translateSessionEvent({ type: "agent_event", payload: { sessionId: "session-1", event: event as AgentEvent } }, state)
		.messages
}

function startAndEnd(toolName: string, input: unknown, output: unknown = "ok"): { start: ClineMessage[]; end: ClineMessage[] } {
	const state = new MessageTranslatorState()
	const start = run(state, { type: "content_start", contentType: "tool", toolName, toolCallId: "call-1", input })
	const end = run(state, { type: "content_end", contentType: "tool", toolName, toolCallId: "call-1", output })
	return { start, end }
}

describe("callSummaryOf", () => {
	it("reads description, trimmed, with its inner spacing joined", () => {
		expect(callSummaryOf("run_commands", { commands: ["ls"], description: "  List the\n folder  " })).toBe("List the folder")
	})

	it("reads call_summary on an MCP call, and ignores the server's own description field there", () => {
		expect(callSummaryOf("github__create_issue", { description: "the issue body", call_summary: "Open an issue" })).toBe(
			"Open an issue",
		)
		expect(callSummaryOf("github__create_issue", { description: "the issue body" })).toBeUndefined()
	})

	it("is undefined when the model gave none, gave an empty one, or gave a non-string", () => {
		expect(callSummaryOf("run_commands", { commands: ["ls"] })).toBeUndefined()
		expect(callSummaryOf("run_commands", { commands: ["ls"], description: "   " })).toBeUndefined()
		expect(callSummaryOf("run_commands", { commands: ["ls"], description: 42 })).toBeUndefined()
	})
})

describe("toolSummary on the rows a call makes", () => {
	it("a command: the streaming row and the finished row", () => {
		const { start, end } = startAndEnd("run_commands", { commands: ["ls -la"], description: "List the folder" }, "a\nb")
		expect(start.find((m) => m.say === "command")?.toolSummary).toBe("List the folder")
		expect(end.find((m) => m.say === "command")?.toolSummary).toBe("List the folder")
	})

	it("an edit: the streaming row and the finished row", () => {
		const { start, end } = startAndEnd("editor", {
			path: "/src/app.ts",
			old_text: "a",
			new_text: "b",
			description: "Change a to b in app.ts",
		})
		expect(start.find((m) => m.say === "tool")?.toolSummary).toBe("Change a to b in app.ts")
		expect(end.find((m) => m.say === "tool")?.toolSummary).toBe("Change a to b in app.ts")
	})

	it("read_files with several files: every per-file row carries the call's one line", () => {
		const { end } = startAndEnd("read_files", {
			files: [{ path: "/src/a.ts" }, { path: "/src/b.ts" }, { path: "/src/c.ts" }],
			description: "Read the three source files",
		})
		const rows = end.filter((m) => m.say === "tool")
		expect(rows).toHaveLength(3)
		expect(rows.map((m) => m.toolSummary)).toEqual([
			"Read the three source files",
			"Read the three source files",
			"Read the three source files",
		])
	})

	it("apply_patch over several files: every per-file row carries the call's one line", () => {
		const patch = [
			"*** Begin Patch",
			"*** Update File: /src/a.ts",
			"@@",
			"-a",
			"+b",
			"*** Update File: /src/b.ts",
			"@@",
			"-c",
			"+d",
			"*** End Patch",
		].join("\n")
		const { end } = startAndEnd("apply_patch", { input: patch, description: "Swap a for b and c for d" })
		const rows = end.filter((m) => m.say === "tool")
		expect(rows.length).toBeGreaterThan(1)
		for (const row of rows) {
			expect(row.toolSummary).toBe("Swap a for b and c for d")
		}
	})

	it("an MCP call: the use_mcp_server row, and not the server's response row", () => {
		const { start, end } = startAndEnd(
			"github__create_issue",
			{ title: "Bug", call_summary: "Open an issue named Bug" },
			"created",
		)
		expect(start.find((m) => m.say === "use_mcp_server")?.toolSummary).toBe("Open an issue named Bug")
		expect(end.find((m) => m.say === "use_mcp_server")?.toolSummary).toBe("Open an issue named Bug")
		expect(end.find((m) => m.say === "mcp_server_response")?.toolSummary).toBeUndefined()
	})

	it("a subagent: the use_subagents row", () => {
		const { start } = startAndEnd("spawn_agent", {
			systemPrompt: "You review code.",
			task: "Review app.ts",
			description: "Have a subagent review app.ts",
		})
		expect(start.find((m) => m.say === "use_subagents")?.toolSummary).toBe("Have a subagent review app.ts")
	})

	it("a call without a description: no toolSummary on any row", () => {
		const { start, end } = startAndEnd("run_commands", { commands: ["ls"] }, "a")
		for (const message of [...start, ...end]) {
			expect(message.toolSummary).toBeUndefined()
		}
	})

	it("text and reasoning rows never carry one", () => {
		const state = new MessageTranslatorState()
		const text = run(state, { type: "content_start", contentType: "text", text: "hi", accumulated: "hi" })
		expect(text[0]?.toolSummary).toBeUndefined()
	})
})

describe("toolSummary on an approval", () => {
	it("a command, a tool, an MCP call and a subagent each carry the line", () => {
		expect(
			buildToolApprovalAskMessage("run_commands", { commands: ["rm -rf build"], description: "Delete the build folder" }, 1)
				.toolSummary,
		).toBe("Delete the build folder")
		expect(
			buildToolApprovalAskMessage("editor", { path: "/src/a.ts", new_text: "x", description: "Overwrite a.ts with x" }, 2)
				.toolSummary,
		).toBe("Overwrite a.ts with x")
		expect(
			buildToolApprovalAskMessage("github__create_issue", { title: "Bug", call_summary: "Open an issue named Bug" }, 3)
				.toolSummary,
		).toBe("Open an issue named Bug")
		expect(
			buildToolApprovalAskMessage(
				"spawn_agent",
				{ systemPrompt: "s", task: "t", description: "Start a reviewer subagent" },
				4,
			).toolSummary,
		).toBe("Start a reviewer subagent")
	})

	it("an approval without a line carries none", () => {
		expect(buildToolApprovalAskMessage("run_commands", { commands: ["ls"] }, 1).toolSummary).toBeUndefined()
	})
})

describe("toolSummary on a reopened chat", () => {
	it("rows rebuilt from the saved conversation keep the call's line", () => {
		const messages: SdkMessage[] = [
			{ role: "user", content: '<user_input mode="act">list it</user_input>' } as SdkMessage,
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t1",
						name: "run_commands",
						input: { commands: ["ls"], description: "List the folder" },
					},
				],
			} as SdkMessage,
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "a\nb" }] } as SdkMessage,
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "t2", name: "run_commands", input: { commands: ["pwd"] } }],
			} as SdkMessage,
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: "/x" }] } as SdkMessage,
		]
		const rows = sdkMessagesToClineMessages(messages).filter((m) => m.say === "command")
		expect(rows).toHaveLength(2)
		expect(rows[0]?.toolSummary).toBe("List the folder")
		expect(rows[1]?.toolSummary).toBeUndefined()
	})
})
