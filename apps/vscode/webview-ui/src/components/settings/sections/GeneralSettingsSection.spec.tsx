import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const updateAutoApprovalSettings = vi.hoisted(() => vi.fn(async () => ({})))
const extensionState = vi.hoisted(() => ({
	value: {
		telemetrySetting: "disabled",
		remoteConfigSettings: {},
		debugLoggingEnabled: false,
		autoNameChats: true,
		autoApprovalSettings: { version: 3, enableNotifications: false, actions: {} },
	} as Record<string, unknown>,
}))

vi.mock("@/context/ExtensionStateContext", () => ({ useExtensionState: () => extensionState.value }))
vi.mock("@/services/grpc-client", () => ({ StateServiceClient: { updateAutoApprovalSettings } }))
const updateSetting = vi.hoisted(() => vi.fn())
vi.mock("../utils/settingsHandlers", () => ({ updateSetting }))
vi.mock("../NewChatLocationSetting", () => ({ default: () => null }))
vi.mock("../PreferredLanguageSetting", () => ({ default: () => null }))

import GeneralSettingsSection from "./GeneralSettingsSection"

describe("GeneralSettingsSection: Notify me", () => {
	beforeEach(() => {
		updateAutoApprovalSettings.mockClear()
	})

	it("shows the setting and writes only the notification setting when clicked", () => {
		render(<GeneralSettingsSection renderSectionHeader={() => null} />)
		const box = screen.getByTestId("settings-notify") as HTMLElement & { checked: boolean }
		expect(box.checked).toBe(false)
		expect(screen.getByText(/On Windows it is a Windows notification/)).toBeTruthy()
		fireEvent.click(box)
		expect(updateAutoApprovalSettings).toHaveBeenCalledTimes(1)
		const request = (updateAutoApprovalSettings.mock.calls[0] as unknown[])[0] as Record<string, unknown>
		expect(request).toMatchObject({ enableNotifications: true, version: 4 })
		expect(request.actions).toBeUndefined()
	})

	it("says that a click brings VS Code forward, that on macOS the notifications come from Cline Cubed, and that /notify switches it too", () => {
		const { container } = render(<GeneralSettingsSection renderSectionHeader={() => null} />)
		const paragraph = [...container.querySelectorAll("p")].find((p) =>
			p.textContent?.includes("A notification when a chat waits for an approval"),
		)
		expect(paragraph).toBeTruthy()
		const text = (paragraph?.textContent ?? "").replace(/\s+/g, " ")
		expect(text).toContain("clicking it brings VS Code to the front.")
		expect(text).toContain('On macOS it comes from "Cline Cubed"; the first time, macOS asks whether to allow it.')
		expect(text).not.toContain("Script Editor")
		expect(text).toContain("typing /notify or /notifications in a chat switches it too.")
	})
})

describe("GeneralSettingsSection: Command rows", () => {
	beforeEach(() => {
		updateSetting.mockClear()
		delete extensionState.value.commandRows
	})

	it("shows Folded when nothing is stored, and writes the choice made", () => {
		render(<GeneralSettingsSection renderSectionHeader={() => null} />)
		const select = screen.getByTestId("command-rows-setting") as HTMLSelectElement
		expect(select.value).toBe("folded")
		expect([...select.options].map((option) => option.value)).toEqual(["folded", "preview", "full"])
		fireEvent.change(select, { target: { value: "preview" } })
		expect(updateSetting).toHaveBeenCalledWith("commandRows", "preview")
	})

	it("shows the stored choice", () => {
		extensionState.value.commandRows = "full"
		render(<GeneralSettingsSection renderSectionHeader={() => null} />)
		expect((screen.getByTestId("command-rows-setting") as HTMLSelectElement).value).toBe("full")
	})
})
