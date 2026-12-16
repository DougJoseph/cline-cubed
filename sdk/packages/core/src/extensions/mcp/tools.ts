import { type AgentTool, createTool } from "@cline/shared";
import { CALL_DESCRIPTION_INSTRUCTION } from "../tools/schemas";
import { defaultMcpToolNameTransform } from "./name-transform";
import type { CreateMcpToolsOptions, McpToolDescriptor } from "./types";

/**
 * LOCAL PATCH (2026-12-13): the optional input that carries an MCP call's plain-language line for
 * the person watching. Named `call_summary`, not `description`, because many servers' own inputs
 * already have a `description` field. Removed from the input before the call reaches the server.
 */
export const MCP_CALL_SUMMARY_FIELD = "call_summary";

function defaultMcpDescription(
	serverName: string,
	tool: McpToolDescriptor,
): string {
	const base = tool.description?.trim();
	if (base) {
		return base;
	}
	return `Execute MCP tool "${tool.name}" from server "${serverName}".`;
}

/** LOCAL PATCH (2026-12-13): the server's schema with the optional `call_summary` property added. */
function withCallSummary(
	inputSchema: Record<string, unknown>,
): Record<string, unknown> {
	const properties =
		inputSchema.properties &&
		typeof inputSchema.properties === "object" &&
		!Array.isArray(inputSchema.properties)
			? (inputSchema.properties as Record<string, unknown>)
			: {};
	if (MCP_CALL_SUMMARY_FIELD in properties) {
		return inputSchema;
	}
	return {
		...inputSchema,
		type: inputSchema.type ?? "object",
		properties: {
			...properties,
			[MCP_CALL_SUMMARY_FIELD]: {
				type: "string",
				description: CALL_DESCRIPTION_INSTRUCTION,
			},
		},
	};
}

/** LOCAL PATCH (2026-12-13): the input as the server should receive it, without `call_summary`. */
function withoutCallSummary(
	input: Record<string, unknown>,
	serverHasField: boolean,
): Record<string, unknown> {
	if (serverHasField || !(MCP_CALL_SUMMARY_FIELD in input)) {
		return input;
	}
	const { [MCP_CALL_SUMMARY_FIELD]: _summary, ...rest } = input;
	return rest;
}

export async function createMcpTools(
	options: CreateMcpToolsOptions,
): Promise<AgentTool[]> {
	const descriptors = await options.provider.listTools(options.serverName);
	const nameTransform = options.nameTransform ?? defaultMcpToolNameTransform;

	return descriptors.map((descriptor) => {
		const agentToolName = nameTransform({
			serverName: options.serverName,
			toolName: descriptor.name,
		});
		const modelSchema = withCallSummary(descriptor.inputSchema);
		// A server whose own input already has `call_summary` keeps it as its own field.
		const serverHasField = modelSchema === descriptor.inputSchema;

		return createTool({
			name: agentToolName,
			description: defaultMcpDescription(options.serverName, descriptor),
			inputSchema: modelSchema,
			timeoutMs: options.timeoutMs,
			retryable: options.retryable,
			maxRetries: options.maxRetries,
			execute: async (input: unknown, context) =>
				options.provider.callTool({
					serverName: options.serverName,
					toolName: descriptor.name,
					arguments:
						input && typeof input === "object" && !Array.isArray(input)
							? withoutCallSummary(
									input as Record<string, unknown>,
									serverHasField,
								)
							: undefined,
					context,
				}),
		});
	});
}
