import { render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { getMatchingSlashCommands } from "@/utils/slash-commands"
import SlashCommandMenu from "./SlashCommandMenu"

/**
 * The menu draws each row at the position of the command Enter runs there: the chat box runs
 * `getMatchingSlashCommands(...)[selectedIndex]`, and the menu marks row `selectedIndex` as chosen.
 */
const workflows = { "/w/n": true, "/w/nightly.md": true }

function rowNames(query: string) {
	const { container, unmount } = render(
		<SlashCommandMenu
			localWorkflowToggles={workflows}
			onMouseDown={vi.fn()}
			onSelect={vi.fn()}
			query={query}
			selectedIndex={0}
			setSelectedIndex={vi.fn()}
		/>,
	)
	const rows = Array.from(container.querySelectorAll<HTMLElement>("[id^='slash-command-menu-item-']"))
	const byPosition = rows
		.map((row) => ({ index: Number(row.id.replace("slash-command-menu-item-", "")), text: row.textContent ?? "" }))
		.sort((a, b) => a.index - b.index)
	const firstRowSelected = rows.find((row) => row.id === "slash-command-menu-item-0")?.getAttribute("aria-selected")
	const domOrder = rows.map((row) => Number(row.id.replace("slash-command-menu-item-", "")))
	unmount()
	return { byPosition, firstRowSelected, domOrder }
}

describe("SlashCommandMenu", () => {
	for (const query of ["new", "n", "", "newt"]) {
		it(`typing "${query}": each row drawn is the command the list holds at that position, in that order`, () => {
			const expected = getMatchingSlashCommands(query, workflows).map((cmd) => cmd.name)
			const { byPosition, domOrder } = rowNames(query)
			expect(byPosition.length).toBe(expected.length)
			byPosition.forEach((row, i) => {
				expect(row.index).toBe(i)
				expect(row.text.startsWith(`/${expected[i]}`), `row ${i} "${row.text}" is /${expected[i]}`).toBe(true)
			})
			expect(domOrder).toEqual([...domOrder].sort((a, b) => a - b))
		})
	}

	it('typing "new": the first row, the one highlighted, is /new', () => {
		const { byPosition, firstRowSelected } = rowNames("new")
		expect(byPosition[0]?.text.startsWith("/new")).toBe(true)
		expect(byPosition[0]?.text.startsWith("/newtask")).toBe(false)
		expect(firstRowSelected).toBe("true")
	})
})
