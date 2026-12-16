import type { McpServer } from "@shared/mcp"
import { describe, expect, it } from "vitest"
import { getMatchingSlashCommands, getMcpPromptCommands, slashCommandRegex, validateSlashCommand } from "../slash-commands"

// Helper to create a mock MCP server
function createMockMcpServer(overrides: Partial<McpServer> = {}): McpServer {
	return {
		name: "test-server",
		status: "connected",
		config: "{}",
		prompts: [],
		tools: [],
		resources: [],
		resourceTemplates: [],
		...overrides,
	}
}

describe("slash-commands", () => {
	describe("getMcpPromptCommands", () => {
		it("should return empty array when no servers provided", () => {
			const result = getMcpPromptCommands([])
			expect(result).toEqual([])
		})

		it("should return empty array when servers have no prompts", () => {
			const servers = [createMockMcpServer({ prompts: [] })]
			const result = getMcpPromptCommands(servers)
			expect(result).toEqual([])
		})

		it("should skip disconnected servers", () => {
			const servers = [
				createMockMcpServer({
					status: "disconnected",
					prompts: [{ name: "test-prompt", description: "A test prompt" }],
				}),
			]
			const result = getMcpPromptCommands(servers)
			expect(result).toEqual([])
		})

		it("should skip servers with connecting status", () => {
			const servers = [
				createMockMcpServer({
					status: "connecting",
					prompts: [{ name: "test-prompt", description: "A test prompt" }],
				}),
			]
			const result = getMcpPromptCommands(servers)
			expect(result).toEqual([])
		})

		it("should generate commands for connected servers with prompts", () => {
			const servers = [
				createMockMcpServer({
					name: "my-server",
					prompts: [{ name: "summarize", description: "Summarize text" }],
				}),
			]
			const result = getMcpPromptCommands(servers)
			expect(result).toEqual([
				{
					name: "mcp:my-server:summarize",
					description: "Summarize text",
					section: "mcp",
				},
			])
		})

		it("should use title as fallback description", () => {
			const servers = [
				createMockMcpServer({
					name: "server",
					prompts: [{ name: "prompt", title: "My Prompt Title" }],
				}),
			]
			const result = getMcpPromptCommands(servers)
			expect(result[0].description).toBe("My Prompt Title")
		})

		it("should use default description when no description or title", () => {
			const servers = [
				createMockMcpServer({
					name: "server",
					prompts: [{ name: "prompt" }],
				}),
			]
			const result = getMcpPromptCommands(servers)
			expect(result[0].description).toBe("MCP prompt from server")
		})

		it("should handle multiple prompts from single server", () => {
			const servers = [
				createMockMcpServer({
					name: "multi-server",
					prompts: [
						{ name: "prompt1", description: "First prompt" },
						{ name: "prompt2", description: "Second prompt" },
						{ name: "prompt3", description: "Third prompt" },
					],
				}),
			]
			const result = getMcpPromptCommands(servers)
			expect(result).toHaveLength(3)
			expect(result.map((c) => c.name)).toEqual([
				"mcp:multi-server:prompt1",
				"mcp:multi-server:prompt2",
				"mcp:multi-server:prompt3",
			])
		})

		it("should handle multiple servers with prompts", () => {
			const servers = [
				createMockMcpServer({
					name: "server-a",
					prompts: [{ name: "promptA", description: "From A" }],
				}),
				createMockMcpServer({
					name: "server-b",
					prompts: [{ name: "promptB", description: "From B" }],
				}),
			]
			const result = getMcpPromptCommands(servers)
			expect(result).toHaveLength(2)
			expect(result[0].name).toBe("mcp:server-a:promptA")
			expect(result[1].name).toBe("mcp:server-b:promptB")
		})

		it("should skip servers with undefined prompts", () => {
			const servers = [
				createMockMcpServer({
					name: "server",
					prompts: undefined,
				}),
			]
			const result = getMcpPromptCommands(servers)
			expect(result).toEqual([])
		})
	})

	describe("getMatchingSlashCommands with default commands", () => {
		it("shows /compact for the comp prefix", () => {
			const result = getMatchingSlashCommands("comp")

			expect(result).toContainEqual({
				name: "compact",
				description: "Condenses your current context window",
				section: "default",
				cliCompatible: true,
			})
		})
	})

	describe("getMatchingSlashCommands with MCP servers", () => {
		const mcpServers = [
			createMockMcpServer({
				name: "test-server",
				prompts: [
					{ name: "summarize", description: "Summarize content" },
					{ name: "translate", description: "Translate text" },
				],
			}),
		]

		it("should include MCP commands in results when no query", () => {
			const result = getMatchingSlashCommands("", {}, {}, undefined, undefined, mcpServers)
			const mcpCommands = result.filter((cmd) => cmd.section === "mcp")
			expect(mcpCommands).toHaveLength(2)
		})

		it("should filter MCP commands by query prefix", () => {
			const result = getMatchingSlashCommands("mcp:test", {}, {}, undefined, undefined, mcpServers)
			const mcpCommands = result.filter((cmd) => cmd.section === "mcp")
			expect(mcpCommands).toHaveLength(2)
		})

		it("should filter to specific MCP prompt", () => {
			const result = getMatchingSlashCommands("mcp:test-server:sum", {}, {}, undefined, undefined, mcpServers)
			expect(result).toHaveLength(1)
			expect(result[0].name).toBe("mcp:test-server:summarize")
		})

		it("should return empty for non-matching MCP query", () => {
			const result = getMatchingSlashCommands("mcp:nonexistent", {}, {}, undefined, undefined, mcpServers)
			expect(result).toHaveLength(0)
		})
	})

	describe("validateSlashCommand with MCP servers", () => {
		const mcpServers = [
			createMockMcpServer({
				name: "server",
				prompts: [{ name: "prompt", description: "Test" }],
			}),
		]

		it("should return full for exact MCP command match", () => {
			const result = validateSlashCommand("mcp:server:prompt", {}, {}, undefined, undefined, mcpServers)
			expect(result).toBe("full")
		})

		it("should return partial for partial MCP command match", () => {
			const result = validateSlashCommand("mcp:server:pro", {}, {}, undefined, undefined, mcpServers)
			expect(result).toBe("partial")
		})

		it("should return partial for server prefix only", () => {
			const result = validateSlashCommand("mcp:serv", {}, {}, undefined, undefined, mcpServers)
			expect(result).toBe("partial")
		})

		it("should return null for non-matching MCP command", () => {
			const result = validateSlashCommand("mcp:unknown:cmd", {}, {}, undefined, undefined, mcpServers)
			expect(result).toBe(null)
		})
	})

	describe("slashCommandRegex with MCP format", () => {
		it("should match MCP command format with colons", () => {
			const text = "/mcp:server:prompt"
			const match = text.match(slashCommandRegex)
			expect(match).not.toBeNull()
			expect(match![2]).toBe("/mcp:server:prompt")
		})

		it("should match MCP command in middle of text", () => {
			const text = "Please run /mcp:server:prompt now"
			const match = text.match(slashCommandRegex)
			expect(match).not.toBeNull()
			expect(match![2]).toBe("/mcp:server:prompt")
		})

		it("should not match MCP-like pattern in URL", () => {
			const text = "http://example.com/mcp:test"
			const match = text.match(slashCommandRegex)
			// Should not match because / is not preceded by whitespace or start
			expect(match).toBeNull()
		})
	})

	describe("/new, /delete and /newtask in the menu", () => {
		it("lists /new and /delete with their descriptions, and /newtask as the alias of /compact it is", () => {
			const named = Object.fromEntries(getMatchingSlashCommands("").map((cmd) => [cmd.name, cmd.description]))
			expect(named.new).toBe("Starts a new chat")
			expect(named.delete).toBe("Deletes this chat and starts a new one")
			expect(named.newtask).toBe("Alias for /compact: condenses this chat and continues in it")
		})
	})

	describe("the menu's order", () => {
		const names = (commands: { name: string }[]) => commands.map((cmd) => cmd.name)
		const workflows = { "/w/n": true, "/w/nightly.md": true }
		const mcpServers = [createMockMcpServer({ name: "s", prompts: [{ name: "p", description: "A prompt" }] })]
		const everything = () => getMatchingSlashCommands("", workflows, {}, undefined, undefined, mcpServers)

		it("typing any command's full name puts that command first, for every command the menu offers", () => {
			for (const command of everything()) {
				const result = getMatchingSlashCommands(command.name, workflows, {}, undefined, undefined, mcpServers)
				expect(result[0]?.name, `typing "${command.name}"`).toBe(command.name)
			}
		})

		it("an exact match is first regardless of case", () => {
			expect(getMatchingSlashCommands("NEW")[0]?.name).toBe("new")
		})

		it("after an exact match or without one: the shortest name first, ties alphabetical", () => {
			const result = names(getMatchingSlashCommands("n"))
			const lengths = result.map((name) => name.length)
			expect(lengths).toEqual([...lengths].sort((a, b) => a - b))
			for (let i = 1; i < result.length; i++) {
				if (result[i].length === result[i - 1].length) {
					expect(result[i - 1] < result[i], `${result[i - 1]} before ${result[i]}`).toBe(true)
				}
			}
			expect(result.indexOf("notify")).toBeLessThan(result.indexOf("notifications"))
			expect(result.indexOf("new")).toBeLessThan(result.indexOf("newtask"))
			expect(names(getMatchingSlashCommands("newt"))).toContain("newtask")
		})

		it("with nothing typed, each section is alphabetical and the sections keep their order", () => {
			const all = everything()
			const sections = all.map((cmd) => cmd.section ?? "default")
			expect(sections).toEqual(
				[...sections].sort((a, b) => ["default", "custom", "mcp"].indexOf(a) - ["default", "custom", "mcp"].indexOf(b)),
			)
			for (const section of ["default", "custom", "mcp"]) {
				const inSection = names(all.filter((cmd) => (cmd.section ?? "default") === section))
				expect(inSection).toEqual([...inSection].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())))
			}
		})

		it("an exact match that is a workflow brings its section to the top", () => {
			const result = getMatchingSlashCommands("n", workflows, {}, undefined, undefined, mcpServers)
			expect(result[0]).toMatchObject({ name: "n", section: "custom" })
			expect(result.findIndex((cmd) => cmd.section !== "custom")).toBeGreaterThan(
				result.filter((cmd) => cmd.section === "custom").length - 1,
			)
		})

		it("each section's commands sit together, so the menu's rows match the list Enter reads", () => {
			for (const query of ["", "n", "new", "c", "mcp"]) {
				const sections = getMatchingSlashCommands(query, workflows, {}, undefined, undefined, mcpServers).map(
					(cmd) => cmd.section ?? "default",
				)
				const changes = sections.filter((section, i) => i > 0 && section !== sections[i - 1]).length
				expect(changes, `query "${query}"`).toBe(new Set(sections).size - (sections.length ? 1 : 0))
			}
		})
	})
})
