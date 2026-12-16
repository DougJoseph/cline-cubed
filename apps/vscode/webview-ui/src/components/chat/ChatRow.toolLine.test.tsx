import type { ClineMessage } from "@shared/ExtensionMessage"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatRowContent } from "./ChatRow"
import { NO_SUMMARY_NOTE, toolHeaderText, withNoSummaryNote } from "./toolHeader"

/**
 * Cline Cubed: the model's plain-language line for a tool call, in place of the row's fixed header; a
 * row without one says so; command rows Folded, Preview or Full, an approval and a row with no line
 * never folded.
 */

const extensionState = vi.hoisted(() => ({
	value: {
		backgroundEditEnabled: false,
		mcpServers: [] as unknown[],
		vscodeTerminalExecutionMode: "vscodeTerminal",
		clineMessages: [] as unknown[],
		showFeatureTips: false,
		enableCheckpointsSetting: false,
		commandRows: "folded" as "folded" | "preview" | "full",
	},
}))
vi.mock("@/context/ExtensionStateContext", () => ({ useExtensionState: () => extensionState.value }))
vi.mock("../common/CodeBlock", async (importOriginal) => ({
	...(await importOriginal<typeof import("../common/CodeBlock")>()),
	default: ({ source }: { source: string }) => <pre>{source}</pre>,
}))

function row(message: Partial<ClineMessage>, isLast = false) {
	return render(
		<ChatRowContent
			isExpanded={false}
			isLast={isLast}
			message={{ ts: 1, partial: false, ...message } as ClineMessage}
			onSetQuote={vi.fn()}
			onToggleExpand={vi.fn()}
		/>,
	)
}

const header = () => screen.getByTestId("tool-row-header").textContent
const tool = (fields: Record<string, unknown>) => JSON.stringify(fields)

beforeEach(() => {
	extensionState.value.commandRows = "folded"
})

describe("toolHeaderText", () => {
	it("is the model's line where it gave one", () => {
		expect(toolHeaderText("Cline wants to edit this file:", "Change a to b")).toBe("Change a to b")
	})
	it("names the missing line, before the colon, where it gave none or an empty one", () => {
		expect(toolHeaderText("Cline wants to edit this file:", undefined)).toBe(
			"Cline wants to edit this file (no summary description given by the AI):",
		)
		expect(toolHeaderText("Cline wants to edit this file:", "  ")).toBe(withNoSummaryNote("Cline wants to edit this file:"))
	})
})

describe("each tool row's header, with a line and without", () => {
	const cases: Array<{ name: string; message: Partial<ClineMessage>; fixed: string }> = [
		{ name: "command", message: { type: "say", say: "command", text: "ls" }, fixed: "Cline wants to execute this command:" },
		{
			name: "edit",
			message: { type: "ask", ask: "tool", text: tool({ tool: "editedExistingFile", path: "a.ts", content: "x" }) },
			fixed: "Cline wants to edit this file:",
		},
		{
			name: "create",
			message: { type: "ask", ask: "tool", text: tool({ tool: "newFileCreated", path: "a.ts", content: "x" }) },
			fixed: "Cline wants to create a new file:",
		},
		{
			name: "delete",
			message: { type: "ask", ask: "tool", text: tool({ tool: "fileDeleted", path: "a.ts", content: "" }) },
			fixed: "Cline wants to delete this file:",
		},
		{
			name: "read",
			message: { type: "say", say: "tool", text: tool({ tool: "readFile", path: "a.ts", content: "/x/a.ts" }) },
			fixed: "Cline wants to read this file:",
		},
		{
			name: "list (asking)",
			message: { type: "ask", ask: "tool", text: tool({ tool: "listFilesTopLevel", path: "src", content: "a" }) },
			fixed: "Cline wants to view the top level files in this directory:",
		},
		{
			name: "list (done)",
			message: { type: "say", say: "tool", text: tool({ tool: "listFilesTopLevel", path: "src", content: "a" }) },
			fixed: "Cline viewed the top level files in this directory:",
		},
		{
			name: "list recursive (done)",
			message: { type: "say", say: "tool", text: tool({ tool: "listFilesRecursive", path: "src", content: "a" }) },
			fixed: "Cline recursively viewed all files in this directory:",
		},
		{
			name: "definition names (asking)",
			message: { type: "ask", ask: "tool", text: tool({ tool: "listCodeDefinitionNames", path: "src", content: "a" }) },
			fixed: "Cline wants to view source code definition names used in this directory:",
		},
		{
			name: "definition names (done)",
			message: { type: "say", say: "tool", text: tool({ tool: "listCodeDefinitionNames", path: "src", content: "a" }) },
			fixed: "Cline viewed source code definition names used in this directory:",
		},
		{
			name: "fetch (asking)",
			message: { type: "ask", ask: "tool", text: tool({ tool: "webFetch", path: "https://example.com" }) },
			fixed: "Cline wants to fetch content from this URL:",
		},
		{
			name: "fetch (done)",
			message: { type: "say", say: "tool", text: tool({ tool: "webFetch", path: "https://example.com" }) },
			fixed: "Cline fetched content from this URL:",
		},
		{
			name: "web search (asking)",
			message: { type: "ask", ask: "tool", text: tool({ tool: "webSearch", path: "cats" }) },
			fixed: "Cline wants to search the web for:",
		},
		{
			name: "web search (done)",
			message: { type: "say", say: "tool", text: tool({ tool: "webSearch", path: "cats" }) },
			fixed: "Cline searched the web for:",
		},
	]

	for (const { name, message, fixed } of cases) {
		it(`${name}: the line in place of the header`, () => {
			row({ ...message, toolSummary: "The model's line" })
			expect(header()).toBe("The model's line")
		})
		it(`${name}: without a line, the header names the missing line`, () => {
			row(message)
			expect(header()).toBe(withNoSummaryNote(fixed))
		})
	}

	it("search: the line, with the pattern kept under it; without a line, the pattern in the header", () => {
		const message = {
			type: "ask",
			ask: "tool",
			text: tool({ tool: "searchFiles", path: "src", regex: "foo.*bar", content: "" }),
		} as const
		const withLine = row({ ...message, toolSummary: "Find foo then bar" })
		expect(header()).toBe("Find foo then bar")
		expect(screen.getByTestId("tool-row-pattern").textContent).toContain("foo.*bar")
		withLine.unmount()
		row(message)
		expect(header()).toBe(`Cline wants to search this directory for foo.*bar ${NO_SUMMARY_NOTE}:`)
	})

	it("an MCP call: the line, or the server named with the missing line named", () => {
		const text = JSON.stringify({ type: "use_mcp_tool", serverName: "github", toolName: "create_issue", arguments: "{}" })
		const withLine = row({ type: "ask", ask: "use_mcp_server", text, toolSummary: "Open an issue named Bug" })
		expect(header()).toBe("Open an issue named Bug")
		withLine.unmount()
		row({ type: "ask", ask: "use_mcp_server", text })
		expect(header()).toBe(`Cline wants to use a tool on the github MCP server ${NO_SUMMARY_NOTE}:`)
	})
})

describe("a subagent call's row", () => {
	const prompts = JSON.stringify({ prompts: ["Review app.ts"] })

	it("the line in place of the header, with the task the model wrote still under it", () => {
		row({ type: "ask", ask: "use_subagents", text: prompts, toolSummary: "Have a subagent review app.ts" })
		expect(header()).toBe("Have a subagent review app.ts")
		expect(document.body.textContent).toContain("Review app.ts")
	})

	it("without a line, the header names the missing line", () => {
		row({ type: "ask", ask: "use_subagents", text: prompts })
		expect(header()).toBe(withNoSummaryNote("Cline wants to use a subagent:"))
	})
})

describe("a command row: Folded, Preview and Full", () => {
	const finished = (toolSummary?: string): Partial<ClineMessage> => ({
		type: "say",
		say: "command",
		text: "npm test\nOutput:\nfirst output line\nsecond output line",
		commandCompleted: true,
		toolSummary,
	})

	it("Folded (the default): the line only, the command and output one click away", () => {
		row(finished("Run the tests"))
		expect(header()).toBe("Run the tests")
		expect(screen.queryByTestId("command-row-command")).toBeNull()
		fireEvent.click(screen.getByTestId("command-row-unfold"))
		expect(screen.getByTestId("command-row-command").textContent).toContain("npm test")
		expect(document.body.textContent).toContain("second output line")
	})

	it("Preview: the line, the command and only the first line of output", () => {
		extensionState.value.commandRows = "preview"
		row(finished("Run the tests"))
		expect(screen.getByTestId("command-row-command").textContent).toContain("npm test")
		expect(screen.getByTestId("command-row-preview").textContent).toContain("first output line")
		expect(document.body.textContent).not.toContain("second output line")
	})

	it("Full: the line, the command and all the output", () => {
		extensionState.value.commandRows = "full"
		row(finished("Run the tests"))
		expect(screen.getByTestId("command-row-command").textContent).toContain("npm test")
		expect(document.body.textContent).toContain("second output line")
		expect(screen.queryByTestId("command-row-unfold")).toBeNull()
	})

	it("a row with no line is never folded: the fallback header and the command show", () => {
		row(finished(undefined))
		expect(header()).toBe(withNoSummaryNote("Cline wants to execute this command:"))
		expect(screen.getByTestId("command-row-command").textContent).toContain("npm test")
		expect(screen.queryByTestId("command-row-unfold")).toBeNull()
	})

	it("a command waiting for approval is never folded: the line and the exact command show", () => {
		row({ type: "ask", ask: "command", text: "rm -rf build", toolSummary: "Delete the build folder" }, true)
		expect(header()).toBe("Delete the build folder")
		expect(screen.getByTestId("command-row-command").textContent).toContain("rm -rf build")
		expect(screen.queryByTestId("command-row-unfold")).toBeNull()
	})

	it("an approval already answered folds like any other row with a line", () => {
		row({ type: "ask", ask: "command", text: "rm -rf build", toolSummary: "Delete the build folder" }, false)
		expect(header()).toBe("Delete the build folder")
		expect(screen.queryByTestId("command-row-command")).toBeNull()
		expect(screen.getByTestId("command-row-unfold")).toBeTruthy()
	})
})
