import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { notifyLink, showChatBanner, windowsToastScript } from "@/hosts/vscode/chatBanner"
import { ChatNotifier, COMMAND_RUNNING_MS } from "./chatNotifier"

function setup(overrides: { enabled?: boolean; focused?: boolean; onScreen?: boolean; name?: string } = {}) {
	const state = { enabled: true, focused: false, onScreen: false, name: "Fix the relay retry", ...overrides }
	const show = vi.fn().mockResolvedValue(undefined)
	const toDevices = vi.fn().mockResolvedValue(undefined)
	const logFailure = vi.fn()
	const notifier = new ChatNotifier({
		enabled: () => state.enabled,
		windowFocused: () => state.focused,
		onScreen: () => state.onScreen,
		chatName: async () => state.name,
		show,
		toDevices,
		logFailure,
	})
	return { notifier, show, toDevices, logFailure, state }
}

describe("ChatNotifier", () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it("announces the five events by name and the chat's name only", async () => {
		const { notifier, show } = setup()
		notifier.phaseChanged("c1", "awaiting_approval", 10)
		notifier.phaseChanged("c1", "streaming")
		notifier.phaseChanged("c1", "awaiting_followup", 20)
		notifier.phaseChanged("c1", "streaming")
		notifier.phaseChanged("c1", "completed")
		notifier.phaseChanged("c1", "streaming")
		notifier.phaseChanged("c1", "error")
		notifier.phaseChanged("c1", "streaming")
		notifier.messagesAdded("c1", [{ ts: 30, type: "say", say: "command", text: "npm test\nOutput:", partial: true }])
		await vi.advanceTimersByTimeAsync(COMMAND_RUNNING_MS)
		expect(show.mock.calls.map((call) => call[1])).toEqual([
			"Approval needed: Fix the relay retry",
			"Question for you: Fix the relay retry",
			"Finished: Fix the relay retry",
			"Stopped on an error: Fix the relay retry",
			"Command still running after 30 seconds: Fix the relay retry",
		])
		for (const call of show.mock.calls) {
			expect(call[0]).toBe("Cline Cubed")
			expect(call[1]).not.toContain("npm test")
		}
	})

	it("a turn that ends waiting without a question is announced as finished", async () => {
		const { notifier, show } = setup()
		notifier.phaseChanged("c1", "awaiting_followup")
		await vi.advanceTimersByTimeAsync(0)
		expect(show).toHaveBeenCalledWith("Cline Cubed", "Finished: Fix the relay retry")
	})

	it("says nothing while VS Code is in front and the chat is on screen", async () => {
		const { notifier, show } = setup({ focused: true, onScreen: true })
		notifier.phaseChanged("c1", "awaiting_approval", 10)
		await vi.advanceTimersByTimeAsync(0)
		expect(show).not.toHaveBeenCalled()
	})

	it("announces when VS Code is in front but the chat is not on screen, and when the chat is on screen but VS Code is not in front", async () => {
		const offScreen = setup({ focused: true, onScreen: false })
		offScreen.notifier.phaseChanged("c1", "completed")
		const unfocused = setup({ focused: false, onScreen: true })
		unfocused.notifier.phaseChanged("c1", "completed")
		await vi.advanceTimersByTimeAsync(0)
		expect(offScreen.show).toHaveBeenCalledTimes(1)
		expect(unfocused.show).toHaveBeenCalledTimes(1)
	})

	it("says nothing with the setting off", async () => {
		const { notifier, show } = setup({ enabled: false })
		notifier.phaseChanged("c1", "completed")
		await vi.advanceTimersByTimeAsync(0)
		expect(show).not.toHaveBeenCalled()
	})

	it("announces each event once: the same phase about the same message is not repeated, a new question is", async () => {
		const { notifier, show } = setup()
		notifier.phaseChanged("c1", "awaiting_approval", 10)
		notifier.phaseChanged("c1", "awaiting_approval", 10)
		notifier.phaseChanged("c1", "awaiting_followup", 20)
		notifier.phaseChanged("c1", "awaiting_followup", 21)
		notifier.phaseChanged("c1", "completed")
		notifier.phaseChanged("c1", "completed")
		await vi.advanceTimersByTimeAsync(0)
		expect(show).toHaveBeenCalledTimes(4)
	})

	it("never announces a phase that names no chat (a chat opened from history)", async () => {
		const { notifier, show } = setup()
		notifier.phaseChanged(undefined, "completed", 5)
		await vi.advanceTimersByTimeAsync(0)
		expect(show).not.toHaveBeenCalled()
	})

	it("a command that finishes, or stops for an approval, inside 30 seconds is not announced", async () => {
		const { notifier, show } = setup()
		notifier.messagesAdded("c1", [{ ts: 30, type: "say", say: "command", text: "a", partial: true }])
		await vi.advanceTimersByTimeAsync(COMMAND_RUNNING_MS - 1)
		notifier.messagesAdded("c1", [{ ts: 30, type: "say", say: "command", text: "a", partial: false, commandCompleted: true }])
		notifier.messagesAdded("c1", [{ ts: 40, type: "say", say: "command", text: "b", partial: true }])
		notifier.phaseChanged("c1", "awaiting_approval", 41)
		await vi.advanceTimersByTimeAsync(COMMAND_RUNNING_MS * 2)
		// The approval is announced as an approval; neither command as still running.
		expect(show.mock.calls.map((call) => call[1])).toEqual(["Approval needed: Fix the relay retry"])
	})

	it("shortens a long chat name", async () => {
		const { notifier, show } = setup({ name: "B".repeat(80) })
		notifier.phaseChanged("c1", "completed")
		await vi.advanceTimersByTimeAsync(0)
		expect(show).toHaveBeenCalledWith("Cline Cubed", `Finished: ${"B".repeat(59)}…`)
	})

	it("a banner that cannot be shown is logged and goes no further", async () => {
		const { notifier, show, logFailure } = setup()
		show.mockRejectedValueOnce(new Error("no display"))
		notifier.phaseChanged("c1", "completed")
		await vi.advanceTimersByTimeAsync(0)
		expect(logFailure).toHaveBeenCalledWith(expect.stringContaining("no display"))
	})

	describe("to paired devices", () => {
		it("sends each of the five events with the chat's id, the event and the chat's name, never its content", async () => {
			const { notifier, toDevices } = setup()
			notifier.phaseChanged("c1", "awaiting_approval", 10)
			notifier.phaseChanged("c1", "streaming")
			notifier.phaseChanged("c1", "awaiting_followup", 20)
			notifier.phaseChanged("c1", "streaming")
			notifier.phaseChanged("c1", "completed")
			notifier.phaseChanged("c1", "streaming")
			notifier.phaseChanged("c1", "error")
			notifier.phaseChanged("c1", "streaming")
			notifier.messagesAdded("c1", [{ ts: 30, type: "say", say: "command", text: "npm test\nOutput:", partial: true }])
			await vi.advanceTimersByTimeAsync(COMMAND_RUNNING_MS)
			expect(toDevices.mock.calls).toEqual([
				["c1", "approval", "Fix the relay retry"],
				["c1", "question", "Fix the relay retry"],
				["c1", "finished", "Fix the relay retry"],
				["c1", "error", "Fix the relay retry"],
				["c1", "commandRunning", "Fix the relay retry"],
			])
		})

		it("sends while VS Code is in front with the chat on screen, when no banner is shown here", async () => {
			const { notifier, show, toDevices } = setup({ focused: true, onScreen: true })
			notifier.phaseChanged("c1", "completed")
			await vi.advanceTimersByTimeAsync(0)
			expect(toDevices).toHaveBeenCalledWith("c1", "finished", "Fix the relay retry")
			expect(show).not.toHaveBeenCalled()
		})

		it("sends nothing with the setting off", async () => {
			const { notifier, toDevices } = setup({ enabled: false })
			notifier.phaseChanged("c1", "completed")
			notifier.phaseChanged("c1", "awaiting_approval", 10)
			await vi.advanceTimersByTimeAsync(0)
			expect(toDevices).not.toHaveBeenCalled()
		})

		it("logs a send that fails, and still shows the banner here", async () => {
			const { notifier, show, toDevices, logFailure } = setup()
			toDevices.mockRejectedValueOnce(new Error("relay down"))
			notifier.phaseChanged("c1", "completed")
			await vi.advanceTimersByTimeAsync(0)
			expect(logFailure).toHaveBeenCalledWith("A notice could not be sent to paired devices (finished): relay down")
			expect(show).toHaveBeenCalledWith("Cline Cubed", "Finished: Fix the relay retry")
		})
	})
})

describe("showChatBanner", () => {
	it("macOS: osascript with the title and text as arguments, never inside the script", async () => {
		const run = vi.fn().mockResolvedValue(undefined)
		const vscodeMessage = vi.fn()
		await showChatBanner(deps({ platform: "darwin", run, vscodeMessage }), "Cline Cubed", 'Finished: say "hi"')
		const [file, args] = run.mock.calls[0]
		expect(file).toBe("/usr/bin/osascript")
		expect(args.slice(-2)).toEqual(["Cline Cubed", 'Finished: say "hi"'])
		expect(args.slice(0, -2).join(" ")).not.toContain("hi")
		expect(vscodeMessage).not.toHaveBeenCalled()
	})

	const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
	const deps = (over: Partial<Parameters<typeof showChatBanner>[0]> = {}) => ({
		platform: "linux" as NodeJS.Platform,
		run: vi.fn().mockResolvedValue(undefined),
		waitForClick: vi.fn().mockResolvedValue(""),
		bringForward: vi.fn(),
		clickLink: "vscode://DougJoseph.cline-cubed/notify",
		iconPath: "/ext/assets/icons/icon.png",
		vscodeMessage: vi.fn(),
		...over,
	})

	it("Linux: notify-send waits for a click, named Cline Cubed, title and text as its last arguments", async () => {
		const d = deps()
		await showChatBanner(d, "Cline Cubed", "Finished: x")
		const [file, args] = vi.mocked(d.waitForClick).mock.calls[0]
		expect(file).toBe("notify-send")
		expect(args).toContain("--wait")
		expect(args).toContain("--app-name=Cline Cubed")
		expect(args).toContain("--action=default=Open VS Code")
		expect(args).toContain("--icon=/ext/assets/icons/icon.png")
		expect(args.slice(-2)).toEqual(["Cline Cubed", "Finished: x"])
	})

	it("Linux: a click on the banner or its button brings this window forward; a banner closed unclicked does not", async () => {
		for (const [printed, forward] of [
			["default", true],
			["open", true],
			["", false],
		] as const) {
			const d = deps({ waitForClick: vi.fn().mockResolvedValue(printed) })
			await showChatBanner(d, "Cline Cubed", "Finished: x")
			await flush()
			expect(vi.mocked(d.bringForward)).toHaveBeenCalledTimes(forward ? 1 : 0)
		}
	})

	it("Linux: VS Code's own notification when notify-send is not installed", async () => {
		const d = deps({
			waitForClick: vi.fn().mockRejectedValue(Object.assign(new Error("spawn notify-send ENOENT"), { code: "ENOENT" })),
		})
		await showChatBanner(d, "Cline Cubed", "Finished: x")
		await flush()
		expect(vi.mocked(d.vscodeMessage)).toHaveBeenCalledWith("Cline Cubed: Finished: x")
	})

	it("Linux: a notify-send that refuses --wait shows the banner without it", async () => {
		const d = deps({
			waitForClick: vi.fn().mockRejectedValue(Object.assign(new Error("Unknown option --wait"), { code: 1 })),
		})
		await showChatBanner(d, "Cline Cubed", "Finished: x")
		await flush()
		expect(vi.mocked(d.run)).toHaveBeenCalledWith("notify-send", [
			"--icon=/ext/assets/icons/icon.png",
			"Cline Cubed",
			"Finished: x",
		])
		expect(vi.mocked(d.bringForward)).not.toHaveBeenCalled()
	})

	it("Windows: a toast through Windows PowerShell, its script encoded, whose click opens the extension's link", async () => {
		const d = deps({ platform: "win32" })
		await showChatBanner(d, "Cline Cubed", "Finished: x")
		const [file, args] = vi.mocked(d.run).mock.calls[0]
		expect(file).toBe("powershell.exe")
		expect(args).toContain("-EncodedCommand")
		const script = Buffer.from(args[args.length - 1], "base64").toString("utf16le")
		expect(script).toBe(
			windowsToastScript(
				"Cline Cubed",
				"Finished: x",
				"vscode://DougJoseph.cline-cubed/notify",
				"/ext/assets/icons/icon.png",
			),
		)
		expect(script).toContain('activationType="protocol" launch="vscode://DougJoseph.cline-cubed/notify"')
		expect(script).toContain('scenario="reminder"')
		expect(vi.mocked(d.vscodeMessage)).not.toHaveBeenCalled()
	})

	it("Windows: a chat name with quotes and markup cannot break the script or the toast", () => {
		const script = windowsToastScript(
			"Cline Cubed",
			`Finished: it's <b>"x"</b> & y`,
			"vscode://DougJoseph.cline-cubed/notify",
			"C:\\x\\icon.png",
		)
		expect(script).toContain("Finished: it&apos;s &lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; y")
		expect(script).not.toContain("<b>")
	})

	it("Windows: the toast's logo is Cline Cubed's icon, as a file link", () => {
		const script = windowsToastScript(
			"Cline Cubed",
			"Finished: x",
			"vscode://DougJoseph.cline-cubed/notify",
			"C:\\Users\\me\\ext\\icon.png",
		)
		expect(script).toContain('<image placement="appLogoOverride" src="file:///C:/Users/me/ext/icon.png"/>')
	})

	it("macOS: the banner goes through the Cline Cubed applet, not osascript", async () => {
		const macBanner = vi.fn().mockResolvedValue(undefined)
		const d = deps({ platform: "darwin", macBanner })
		await showChatBanner(d, "Cline Cubed", "Finished: x")
		expect(macBanner).toHaveBeenCalledWith("Cline Cubed", "Finished: x")
		expect(vi.mocked(d.run)).not.toHaveBeenCalled()
	})

	it("macOS: osascript, and a logged line, when the applet cannot be built or started", async () => {
		const logFailure = vi.fn()
		const d = deps({ platform: "darwin", macBanner: vi.fn().mockRejectedValue(new Error("osacompile failed")), logFailure })
		await showChatBanner(d, "Cline Cubed", "Finished: x")
		expect(vi.mocked(d.run).mock.calls[0][0]).toBe("/usr/bin/osascript")
		expect(logFailure).toHaveBeenCalledWith(expect.stringContaining("osacompile failed"))
	})

	it("Windows: VS Code's own notification where PowerShell fails", async () => {
		const d = deps({ platform: "win32", run: vi.fn().mockRejectedValue(new Error("powershell missing")) })
		await showChatBanner(d, "Cline Cubed", "Finished: x")
		expect(vi.mocked(d.vscodeMessage)).toHaveBeenCalledWith("Cline Cubed: Finished: x")
	})

	it("the click link is this VS Code's scheme, this extension, /notify", () => {
		expect(notifyLink("vscode-insiders", "DougJoseph.cline-cubed")).toBe("vscode-insiders://DougJoseph.cline-cubed/notify")
	})
})
