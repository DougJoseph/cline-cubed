import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import NoticeRow from "./NoticeRow"

describe("NoticeRow", () => {
	it("draws a notice as quiet gray text, with nothing of an error about it", () => {
		render(<NoticeRow text="3 always-remembered file(s) are being sent to a remote model endpoint on every request." />)
		const row = screen.getByTestId("chat-notice")
		expect(row.textContent).toContain("remote model endpoint")
		expect(row.className).toContain("text-description")
		expect(row.className).not.toContain("error")
		expect(row.querySelector(".codicon-error")).toBeNull()
	})
})
