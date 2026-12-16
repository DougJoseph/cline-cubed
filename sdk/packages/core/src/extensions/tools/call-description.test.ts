import type { AgentTool, AgentToolContext } from "@cline/shared";
import { describe, expect, it, vi } from "vitest";
import { createMcpTools, MCP_CALL_SUMMARY_FIELD } from "../mcp/tools";
import {
	createApplyPatchTool,
	createEditorTool,
	createReadFilesTool,
	createSearchTool,
	createShellTool,
	createWebFetchTool,
} from "./definitions";
import {
	CALL_DESCRIPTION_INSTRUCTION,
	CALL_DESCRIPTION_REMINDER,
} from "./schemas";
import { createConfiguredAgentTools } from "./team/configured-agent-tool";
import { createSpawnAgentTool } from "./team/spawn-agent-tool";

const CONTEXT: AgentToolContext = {
	agentId: "agent-1",
	conversationId: "conv-1",
	iteration: 1,
};

type JsonSchema = {
	properties?: Record<string, { type?: string; description?: string }>;
	required?: string[];
};

function schemaOf(tool: AgentTool): JsonSchema {
	return tool.inputSchema as JsonSchema;
}

function expectOptionalDescription(tool: AgentTool): void {
	const schema = schemaOf(tool);
	expect(schema.properties?.description?.type).toBe("string");
	expect(schema.properties?.description?.description).toBe(
		CALL_DESCRIPTION_INSTRUCTION,
	);
	expect(schema.required ?? []).not.toContain("description");
	expect(tool.description).toContain(CALL_DESCRIPTION_REMINDER.trim());
}

const configuredAgent = () =>
	createConfiguredAgentTools({
		configProvider: {
			getRuntimeConfig: () => ({
				providerId: "anthropic",
				modelId: "claude-sonnet-4-6",
				apiKey: "key",
			}),
			getConnectionConfig: () => ({
				providerId: "anthropic",
				modelId: "claude-sonnet-4-6",
				apiKey: "key",
			}),
			updateConnectionDefaults: () => {},
		},
		agents: [
			{
				name: "code-reviewer",
				description: "Reviews code",
				systemPrompt: "You are a code reviewer.",
			},
		],
	})[0] as AgentTool;

describe("a tool call's plain-language line (description)", () => {
	it("every fork-defined tool takes an optional description and asks for it", () => {
		const tools: AgentTool[] = [
			createReadFilesTool(async () => "ok") as AgentTool,
			createSearchTool(async () => "ok") as AgentTool,
			createShellTool(async () => "ok", { shell: "/bin/bash" }) as AgentTool,
			createWebFetchTool(async () => "ok") as AgentTool,
			createApplyPatchTool(async () => "ok") as AgentTool,
			createEditorTool(async () => "ok") as AgentTool,
			createSpawnAgentTool({
				configProvider: {
					getRuntimeConfig: () => ({
						providerId: "anthropic",
						modelId: "claude-sonnet-4-6",
						apiKey: "key",
					}),
					getConnectionConfig: () => ({
						providerId: "anthropic",
						modelId: "claude-sonnet-4-6",
						apiKey: "key",
					}),
					updateConnectionDefaults: () => {},
				},
			} as never) as AgentTool,
			configuredAgent(),
		];
		expect(tools.map((tool) => tool.name)).toEqual([
			"read_files",
			"search_codebase",
			"run_commands",
			"fetch_web_content",
			"apply_patch",
			"editor",
			"spawn_agent",
			"subagent_code_reviewer",
		]);
		for (const tool of tools) {
			expectOptionalDescription(tool);
		}
	});

	it("the instruction asks for what the call actually does, not its purpose", () => {
		expect(CALL_DESCRIPTION_INSTRUCTION).toContain(
			"Say what it actually does, including anything it changes, deletes, sends or overwrites.",
		);
		expect(CALL_DESCRIPTION_INSTRUCTION).toContain(
			"Do not give its purpose, a reason it is safe, or a softer word than the truth.",
		);
	});

	it("a call with a description does what the same call without one does", async () => {
		const executeWith = vi.fn(async () => "selected lines");
		const executeWithout = vi.fn(async () => "selected lines");
		const withLine = await createReadFilesTool(executeWith).execute(
			{
				files: [{ path: "/tmp/example.ts" }],
				description: "Read the example file",
			} as never,
			CONTEXT,
		);
		const withoutLine = await createReadFilesTool(executeWithout).execute(
			{ files: [{ path: "/tmp/example.ts" }] } as never,
			CONTEXT,
		);
		expect(withLine).toEqual(withoutLine);
		expect(executeWith.mock.calls[0]?.[0]).toEqual(
			executeWithout.mock.calls[0]?.[0],
		);
	});

	it("a command with a description runs the same command as one without", async () => {
		const executeWith = vi.fn(async () => "ok");
		const executeWithout = vi.fn(async () => "ok");
		await createShellTool(executeWith, { shell: "/bin/bash" }).execute(
			{ commands: ["ls -la"], description: "List the folder" },
			CONTEXT,
		);
		await createShellTool(executeWithout, { shell: "/bin/bash" }).execute(
			{ commands: ["ls -la"] },
			CONTEXT,
		);
		expect(executeWith.mock.calls[0]?.[0]).toEqual(
			executeWithout.mock.calls[0]?.[0],
		);
		expect(executeWith).toHaveBeenCalledTimes(1);
	});
});

describe("an MCP call's plain-language line (call_summary)", () => {
	function provider(inputSchema: Record<string, unknown>) {
		const callTool = vi.fn(async () => "done");
		return {
			callTool,
			provider: {
				listTools: async () => [
					{ name: "create_issue", description: "Create an issue", inputSchema },
				],
				callTool,
			},
		};
	}

	it("the model sees call_summary; the server never receives it", async () => {
		const { provider: mcp, callTool } = provider({
			type: "object",
			properties: { title: { type: "string" } },
			required: ["title"],
		});
		const [tool] = await createMcpTools({ serverName: "github", provider: mcp });
		const schema = schemaOf(tool as AgentTool);
		expect(schema.properties?.[MCP_CALL_SUMMARY_FIELD]?.description).toBe(
			CALL_DESCRIPTION_INSTRUCTION,
		);
		expect(schema.required).toEqual(["title"]);

		await (tool as AgentTool).execute(
			{ title: "Bug", [MCP_CALL_SUMMARY_FIELD]: "Open an issue named Bug" },
			CONTEXT,
		);
		expect(callTool).toHaveBeenCalledTimes(1);
		expect((callTool.mock.calls[0] as never[])[0]).toMatchObject({
			arguments: { title: "Bug" },
		});
		expect(
			(callTool.mock.calls[0] as Array<{ arguments: Record<string, unknown> }>)[0]
				.arguments,
		).not.toHaveProperty(MCP_CALL_SUMMARY_FIELD);
	});

	it("a call without call_summary still runs", async () => {
		const { provider: mcp, callTool } = provider({
			type: "object",
			properties: { title: { type: "string" } },
		});
		const [tool] = await createMcpTools({ serverName: "github", provider: mcp });
		await (tool as AgentTool).execute({ title: "Bug" }, CONTEXT);
		expect((callTool.mock.calls[0] as never[])[0]).toMatchObject({
			arguments: { title: "Bug" },
		});
	});

	it("a server that has its own call_summary field keeps receiving it", async () => {
		const { provider: mcp, callTool } = provider({
			type: "object",
			properties: { call_summary: { type: "string", description: "server's own" } },
		});
		const [tool] = await createMcpTools({ serverName: "own", provider: mcp });
		expect(
			schemaOf(tool as AgentTool).properties?.call_summary?.description,
		).toBe("server's own");
		await (tool as AgentTool).execute({ call_summary: "kept" }, CONTEXT);
		expect((callTool.mock.calls[0] as never[])[0]).toMatchObject({
			arguments: { call_summary: "kept" },
		});
	});
});
