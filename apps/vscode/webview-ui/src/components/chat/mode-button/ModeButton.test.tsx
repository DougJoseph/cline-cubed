import { CHAT_MODES } from "@shared/chat-modes"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type { ChatMode } from "./useChatMode"

const effort = vi.hoisted(() => ({
	levels: undefined as readonly string[] | undefined,
	selected: undefined as string | undefined,
	setEffort: undefined as unknown as ReturnType<typeof vi.fn>,
}))

vi.mock("./useComposerEffort", () => ({
	useComposerEffort: () => ({
		levels: effort.levels,
		selected: effort.selected,
		label: effort.selected ? effort.selected.charAt(0).toUpperCase() + effort.selected.slice(1) : undefined,
		setEffort: effort.setEffort,
	}),
}))

import ModeButton from "./ModeButton"

const chatMode: ChatMode = {
	state: { mode: "act", actions: { ...CHAT_MODES.acceptEdits.actions! } },
	name: "acceptEdits",
	choosePreset: vi.fn(async () => {}),
	toggleAction: vi.fn(async () => {}),
	cycle: vi.fn(async () => {}),
	notify: false,
	toggleNotify: vi.fn(async () => {}),
}

function openPopup() {
	render(<ModeButton chatMode={chatMode} togglePlanActKeys="⌘⇧A" />)
	fireEvent.click(screen.getByTestId("mode-button"))
	expect(screen.getByTestId("mode-popup")).toBeTruthy()
}

describe("ModeButton", () => {
	it("labels the button with the chat's mode", () => {
		render(<ModeButton chatMode={chatMode} togglePlanActKeys="⌘⇧A" />)
		const button = screen.getByTestId("mode-button")
		expect(button.getAttribute("data-mode")).toBe("acceptEdits")
		expect(button.textContent).toContain("Accept edits")
	})

	it("hides the effort row for a model that takes no reasoning effort", () => {
		effort.levels = undefined
		effort.selected = undefined
		effort.setEffort = vi.fn(async () => {})
		openPopup()
		expect(screen.queryByTestId("mode-effort")).toBeNull()
	})

	it("shows the chosen level beside the word Effort, on one row with no range input", () => {
		effort.levels = ["none", "low", "medium", "high", "xhigh"]
		effort.selected = "high"
		effort.setEffort = vi.fn(async () => {})
		openPopup()
		const row = screen.getByTestId("mode-effort")
		expect(row.textContent).toContain("Effort (High)")
		expect(screen.getByTestId("mode-effort-value").textContent).toBe("High")
		expect(row.querySelector('input[type="range"]')).toBeNull()
		expect(screen.getByTestId("mode-effort-high").getAttribute("aria-checked")).toBe("true")
		expect(screen.getByTestId("mode-effort-low").getAttribute("aria-checked")).toBe("false")
	})

	it("keeps the row against the right edge, the label directly before the dots", () => {
		effort.levels = ["none", "low", "medium", "high", "xhigh"]
		effort.selected = "low"
		effort.setEffort = vi.fn(async () => {})
		openPopup()
		const row = screen.getByTestId("mode-effort")
		expect(row.className).toContain("justify-end")
		const label = screen.getByTestId("mode-effort-label")
		expect(label.className).not.toContain("flex-1")
		expect(label.nextElementSibling?.getAttribute("role")).toBe("radiogroup")
	})

	it("writes the level of the dot that is clicked", () => {
		effort.levels = ["none", "low", "medium", "high", "xhigh"]
		effort.selected = "high"
		effort.setEffort = vi.fn(async () => {})
		openPopup()
		fireEvent.click(screen.getByTestId("mode-effort-low"))
		expect(effort.setEffort).toHaveBeenCalledWith("low")
	})

	it("steps the level with the arrow keys", () => {
		effort.levels = ["none", "low", "medium", "high", "xhigh"]
		effort.selected = "high"
		effort.setEffort = vi.fn(async () => {})
		openPopup()
		const group = screen.getByRole("radiogroup", { name: "Reasoning effort" })
		fireEvent.keyDown(group, { key: "ArrowRight" })
		expect(effort.setEffort).toHaveBeenLastCalledWith("xhigh")
		fireEvent.keyDown(group, { key: "ArrowLeft" })
		expect(effort.setEffort).toHaveBeenLastCalledWith("medium")
	})

	it("draws Notify me after the five auto-approve options, showing the setting and changing it on a click", () => {
		openPopup()
		const notify = screen.getByTestId("mode-notify")
		expect(notify.getAttribute("aria-label")).toBe("Notify me")
		expect(notify.getAttribute("aria-pressed")).toBe("false")
		expect(notify.previousElementSibling?.previousElementSibling?.getAttribute("data-testid")).toBe("mode-action-useMcp")
		fireEvent.click(notify)
		expect(chatMode.toggleNotify).toHaveBeenCalledTimes(1)
		expect(chatMode.toggleAction).not.toHaveBeenCalled()
	})

	it("says in the bell's tooltip that /notify switches it too", async () => {
		// The tooltip measures itself; the test environment has no ResizeObserver.
		vi.stubGlobal(
			"ResizeObserver",
			class ResizeObserver {
				observe() {}
				unobserve() {}
				disconnect() {}
			},
		)
		openPopup()
		fireEvent.focus(screen.getByTestId("mode-notify"))
		const tips = await screen.findAllByText(
			"Notify me when a chat needs me or has finished, while I cannot see it: off. Typing /notify in a chat switches it too.",
		)
		expect(tips.length).toBeGreaterThan(0)
		vi.unstubAllGlobals()
	})

	it("reads Model default when no level is stored", () => {
		effort.levels = ["none", "low", "medium", "high", "xhigh"]
		effort.selected = undefined
		effort.setEffort = vi.fn(async () => {})
		openPopup()
		expect(screen.getByTestId("mode-effort").textContent).toContain("Effort (Model default)")
	})
})
