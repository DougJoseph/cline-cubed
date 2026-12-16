import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const showMessage = vi.fn()
vi.mock("@/hosts/host-provider", () => ({
	HostProvider: { window: { showMessage: (request: unknown) => showMessage(request) } },
}))

vi.mock("@/shared/services/Logger", () => ({
	Logger: { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() },
}))

import { NOTIFY_ON_ITS_OWN, notifyCommandLine, toggleNotifyFromCommand } from "./toggleNotifyFromCommand"

const SCRIPT_EDITOR =
	"On macOS the notifications come from Script Editor, and show only while Script Editor is allowed in System Settings → Notifications."

function makeController(enableNotifications: boolean | undefined) {
	let stored: Record<string, unknown> = { version: 4, enableNotifications, actions: { readFiles: true } }
	return {
		stateManager: {
			getGlobalSettingsKey: vi.fn(() => stored),
			setGlobalState: vi.fn((_key: string, value: Record<string, unknown>) => {
				stored = value
			}),
		},
		stored: () => stored,
		addChatNotice: vi.fn(),
		postStateToWebview: vi.fn().mockResolvedValue(undefined),
	}
}

const realPlatform = Object.getOwnPropertyDescriptor(process, "platform")
function setPlatform(platform: NodeJS.Platform) {
	Object.defineProperty(process, "platform", { value: platform, configurable: true })
}

describe("/notify and /notifications, decided by the extension", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		showMessage.mockResolvedValue(undefined)
	})
	afterEach(() => {
		if (realPlatform) {
			Object.defineProperty(process, "platform", realPlatform)
		}
	})

	it("turns Notify me on, keeps the rest of the setting, and says so in the chat", async () => {
		setPlatform("linux")
		const controller = makeController(false)
		await toggleNotifyFromCommand(controller as any, { key: "chat-1", value: "" } as any)
		expect(controller.stateManager.setGlobalState).toHaveBeenCalledTimes(1)
		expect(controller.stored()).toEqual({ version: 5, enableNotifications: true, actions: { readFiles: true } })
		expect(controller.postStateToWebview).toHaveBeenCalledTimes(1)
		expect(controller.addChatNotice).toHaveBeenCalledWith(
			"chat-1",
			"Notify me is on for every chat. Turn it off with /notify, the bell in the mode button, or Settings → General.",
		)
		expect(showMessage).not.toHaveBeenCalled()
	})

	it("treats a setting never set as off, so the first /notify turns it on", async () => {
		setPlatform("linux")
		const controller = makeController(undefined)
		await toggleNotifyFromCommand(controller as any, { key: "chat-1", value: "" } as any)
		expect(controller.stored().enableNotifications).toBe(true)
	})

	it("turns Notify me off and says so in the chat", async () => {
		setPlatform("darwin")
		const controller = makeController(true)
		await toggleNotifyFromCommand(controller as any, { key: "chat-1", value: "" } as any)
		expect(controller.stored().enableNotifications).toBe(false)
		expect(controller.addChatNotice).toHaveBeenCalledWith(
			"chat-1",
			"Notify me is off for every chat. Turn it on with /notify, the bell in the mode button, or Settings → General.",
		)
	})

	it("on macOS, the line for on says the notifications come from Script Editor", async () => {
		setPlatform("darwin")
		const controller = makeController(false)
		await toggleNotifyFromCommand(controller as any, { key: "chat-1", value: "" } as any)
		expect(controller.addChatNotice).toHaveBeenCalledWith(
			"chat-1",
			`Notify me is on for every chat. ${SCRIPT_EDITOR} Turn it off with /notify, the bell in the mode button, or Settings → General.`,
		)
	})

	it("only macOS gets the Script Editor sentence", () => {
		expect(notifyCommandLine(true, "darwin")).toContain(SCRIPT_EDITOR)
		expect(notifyCommandLine(true, "linux")).not.toContain("Script Editor")
		expect(notifyCommandLine(true, "win32")).not.toContain("Script Editor")
		expect(notifyCommandLine(false, "darwin")).not.toContain("Script Editor")
	})

	it("with no chat open, switches the setting and says so in VS Code's own message", async () => {
		setPlatform("linux")
		const controller = makeController(false)
		await toggleNotifyFromCommand(controller as any, { key: "", value: "" } as any)
		expect(controller.stored().enableNotifications).toBe(true)
		expect(controller.addChatNotice).not.toHaveBeenCalled()
		expect(showMessage).toHaveBeenCalledTimes(1)
		expect(showMessage.mock.calls[0][0]).toMatchObject({ message: notifyCommandLine(true, "linux") })
	})

	it("with text after it, switches nothing and says to type the command on its own", async () => {
		const controller = makeController(false)
		await toggleNotifyFromCommand(controller as any, { key: "chat-1", value: "me later" } as any)
		expect(controller.stateManager.setGlobalState).not.toHaveBeenCalled()
		expect(controller.postStateToWebview).not.toHaveBeenCalled()
		expect(controller.addChatNotice).toHaveBeenCalledWith("chat-1", NOTIFY_ON_ITS_OWN)
		expect(NOTIFY_ON_ITS_OWN).toBe("Type /notify on its own to turn Notify me on or off.")
	})
})
