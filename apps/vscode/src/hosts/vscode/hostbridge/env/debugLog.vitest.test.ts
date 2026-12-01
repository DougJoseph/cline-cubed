import { beforeEach, describe, expect, it, vi } from "vitest"
import type * as vscode from "vscode"

/**
 * Cline Cubed: the "Cline Cubed" output channel is closed by `deactivate` itself, as its last
 * step, and `debugLog` writes only while it is open.
 */
describe("debugLog output channel", () => {
	let channel: { appendLine: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }

	beforeEach(() => {
		vi.resetModules()
		channel = { appendLine: vi.fn(), dispose: vi.fn() }
		vi.doMock("vscode", () => ({ window: { createOutputChannel: () => channel } }))
	})

	it("does not add the channel to the extension's subscriptions", async () => {
		const { registerClineOutputChannel } = await import("./debugLog")
		const context = { subscriptions: [] as unknown[] }
		const returned = registerClineOutputChannel(context as unknown as vscode.ExtensionContext)
		expect(context.subscriptions).toEqual([])
		expect(returned).toBe(channel)
	})

	it("writes to the channel while it is open", async () => {
		const { debugLog } = await import("./debugLog")
		await debugLog({ value: "hello" })
		expect(channel.appendLine).toHaveBeenCalledWith("hello")
	})

	it("does not write once the channel is disposed, and disposes it once", async () => {
		const { debugLog, disposeClineOutputChannel } = await import("./debugLog")
		disposeClineOutputChannel()
		disposeClineOutputChannel()
		await debugLog({ value: "late" })
		expect(channel.appendLine).not.toHaveBeenCalled()
		expect(channel.dispose).toHaveBeenCalledTimes(1)
	})
})
