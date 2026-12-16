import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { BASE_SLASH_COMMANDS, VSCODE_ONLY_COMMANDS } from "@shared/slashCommands"
import { describe, it } from "vitest"

// The READMEs' "Slash commands" table lists every built-in slash command. These tests keep that table and
// `slashCommands.ts` in step: a command added to the menu without a row, or a row left for a command that is
// gone, fails here.

const README_PATHS = ["../../../../../../README.md", "../../../../README.md", "../../../../README.marketplace.md"]

function readReadme(relative: string): string {
	return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8")
}

/** The commands in the table under "## Slash commands", in the order they are listed. */
function tableCommands(markdown: string): string[] {
	const start = markdown.indexOf("\n## Slash commands\n")
	if (start < 0) {
		return []
	}
	const next = markdown.indexOf("\n## ", start + 1)
	const section = markdown.slice(start, next < 0 ? undefined : next)
	return [...section.matchAll(/^\| `\/([^`]+)` \|/gm)].map((match) => match[1])
}

/** What is missing from the table, and what it lists that the menu does not have. */
function compare(listed: string[]): { missing: string[]; extra: string[] } {
	const menu = [...BASE_SLASH_COMMANDS, ...VSCODE_ONLY_COMMANDS].map((command) => command.name)
	return {
		missing: menu.filter((name) => !listed.includes(name)),
		extra: listed.filter((name) => !menu.includes(name)),
	}
}

describe("the READMEs' slash command table", () => {
	for (const relative of README_PATHS) {
		it(`lists exactly the built-in commands: ${relative.replace(/^(\.\.\/)+/, "")}`, () => {
			const listed = tableCommands(readReadme(relative))
			assert.ok(listed.length > 0, "no Slash commands table found")
			assert.deepEqual(compare(listed), { missing: [], extra: [] })
			assert.equal(new Set(listed).size, listed.length, "a command is listed twice")
		})
	}

	it("reports a command taken out of the table as missing", () => {
		const markdown = readReadme(README_PATHS[0])
		const row = markdown.split("\n").find((line) => line.startsWith("| `/delete` |"))
		assert.ok(row, "the /delete row was not found")
		const listed = tableCommands(markdown.replace(`${row}\n`, ""))
		assert.deepEqual(compare(listed), { missing: ["delete"], extra: [] })
	})

	it("reports a row for a command the menu does not have", () => {
		const markdown = readReadme(README_PATHS[0]).replace(
			"| `/smol` |",
			"| `/no-such-command` | Not a command | VS Code |\n| `/smol` |",
		)
		assert.deepEqual(compare(tableCommands(markdown)), { missing: [], extra: ["no-such-command"] })
	})
})
