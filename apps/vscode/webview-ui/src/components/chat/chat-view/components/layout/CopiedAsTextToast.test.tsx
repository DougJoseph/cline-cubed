import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CopiedAsTextToast } from "./CopiedAsTextToast"

let platform = "darwin"
let copiedAsTextToastHidden = false
vi.mock("@/context/ExtensionStateContext", () => ({ useExtensionState: () => ({ platform, copiedAsTextToastHidden }) }))
const updateSetting = vi.fn()
vi.mock("@/components/settings/utils/settingsHandlers", () => ({
	updateSetting: (...args: unknown[]) => updateSetting(...args),
}))

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

describe("CopiedAsTextToast", () => {
	beforeEach(() => {
		platform = "darwin"
		copiedAsTextToastHidden = false
		updateSetting.mockClear()
		vi.useFakeTimers()
	})
	afterEach(() => vi.useRealTimers())

	it("shows nothing until posts are copied as text", () => {
		render(<CopiedAsTextToast copies={0} />)
		expect(screen.queryByRole("status")).toBeNull()
	})

	it("names the hotkey and the right-click item, then goes away on its own", () => {
		render(<CopiedAsTextToast copies={1} />)
		const toast = screen.getByRole("status").textContent
		expect(toast).toContain("Cline Cubed - Copied as text.")
		expect(toast).toContain("Copy Formatted with Images: press Control+Cmd+C")
		expect(toast).toContain("right-click the selection")
		wait(5900)
		expect(screen.queryByRole("status")).not.toBeNull()
		wait(200)
		expect(screen.queryByRole("status")).toBeNull()
	})

	it("stays its full time after the latest copy", () => {
		const { rerender } = render(<CopiedAsTextToast copies={1} />)
		wait(5000)
		rerender(<CopiedAsTextToast copies={2} />)
		wait(5000)
		expect(screen.queryByRole("status")).not.toBeNull()
		wait(1100)
		expect(screen.queryByRole("status")).toBeNull()
	})

	it("turns itself off for good from its link, which is the only part that takes clicks", () => {
		const { rerender } = render(<CopiedAsTextToast copies={1} />)
		expect(screen.getByRole("status").className).toContain("pointer-events-none")
		const link = screen.getByRole("button", { name: "Don't show this again" })
		expect(link.className).toContain("pointer-events-auto")
		fireEvent.click(link)
		expect(screen.queryByRole("status")).toBeNull()
		expect(updateSetting).toHaveBeenCalledExactlyOnceWith("copiedAsTextToastHidden", true)
		// A copy made before the saved setting comes back shows nothing either.
		rerender(<CopiedAsTextToast copies={2} />)
		expect(screen.queryByRole("status")).toBeNull()
	})

	it("shows nothing after a copy when it has been turned off", () => {
		copiedAsTextToastHidden = true
		render(<CopiedAsTextToast copies={1} />)
		expect(screen.queryByRole("status")).toBeNull()
		expect(updateSetting).not.toHaveBeenCalled()
	})

	it("stays while the pointer is on the link, then its full time after the pointer leaves", () => {
		render(<CopiedAsTextToast copies={1} />)
		wait(5000)
		const link = screen.getByRole("button", { name: "Don't show this again" })
		fireEvent.mouseEnter(link)
		wait(20000)
		expect(screen.queryByRole("status")).not.toBeNull()
		fireEvent.mouseLeave(link)
		wait(5900)
		expect(screen.queryByRole("status")).not.toBeNull()
		wait(200)
		expect(screen.queryByRole("status")).toBeNull()
	})

	it("names the Windows and Linux hotkey there", () => {
		platform = "win32"
		render(<CopiedAsTextToast copies={1} />)
		expect(screen.getByRole("status").textContent).toContain("press Ctrl+Alt+Shift+F")
	})
})
