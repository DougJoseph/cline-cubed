import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { MessageTimeLabel } from "./UserMessage"

const IPHONE =
	"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
const made = new Date(2026, 10, 30, 5, 25, 59, 123).getTime()

/** The label's text drawn at full size: everything outside the collapsed detail pieces and the copy-only prefix. */
const shown = (label: Element) =>
	Array.from(label.childNodes)
		.filter(
			(node) =>
				!(
					node instanceof HTMLElement &&
					(node.classList.contains("msg-time-detail") || node.classList.contains("msg-copy-only"))
				),
		)
		.map((node) => node.textContent)
		.join("")
		.replace(/\s/g, " ")

describe("MessageTimeLabel — the device a Remote Control message came from", () => {
	it("draws a small device icon right of the time, and names the device in the expanded label", () => {
		const { container } = render(<MessageTimeLabel createdAt={made} sentFrom={IPHONE} speaker="User" />)
		const label = container.querySelector(".msg-time-label") as HTMLElement
		const icon = label.querySelector('[data-testid="msg-time-device"]')
		expect(icon).not.toBeNull()
		expect(icon?.querySelector("svg")).not.toBeNull()
		// The icon is the label's last child, so the time sits left of it.
		expect(label.lastElementChild).toBe(icon)
		// Collapsed: the short time only; the device's name is in a detail piece, drawn at no size until hovered.
		expect(shown(label).trim()).toMatch(/^5:25 AM$/)
		const details = Array.from(label.querySelectorAll(".msg-time-detail")).map((node) => node.textContent)
		expect(details.at(-1)).toBe(" · iPhone · Safari")
		expect(label.textContent?.replace(/\s/g, " ")).toContain("Nov 30, 2026, 5:25:59.123 AM · iPhone · Safari")
	})

	it("draws no device for a message typed in VS Code", () => {
		const { container } = render(<MessageTimeLabel createdAt={made} speaker="User" />)
		const label = container.querySelector(".msg-time-label") as HTMLElement
		expect(label.querySelector('[data-testid="msg-time-device"]')).toBeNull()
		expect(label.textContent).not.toContain("·")
	})
})
