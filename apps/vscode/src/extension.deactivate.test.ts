import { beforeEach, describe, expect, it, vi } from "vitest"

const order = vi.hoisted(() => [] as string[])
const mocks = vi.hoisted(() => ({
	flush: vi.fn(),
	terminateAll: vi.fn(),
	remoteDispose: vi.fn(),
	tearDown: vi.fn(),
	disposeCommentReview: vi.fn(),
	disposeChannel: vi.fn(),
	setShutdownComplete: vi.fn(),
	loggerInfo: vi.fn(),
	loggerError: vi.fn(),
}))

// `extension.ts` imports most of the extension; none of it is exercised here, only `deactivate`.
vi.mock("@/shared/services/Logger", () => ({
	Logger: { info: mocks.loggerInfo, error: mocks.loggerError, setShutdownComplete: mocks.setShutdownComplete },
}))
vi.mock("./core/storage/StateManager", () => ({ StateManager: { get: () => ({ flushPendingState: mocks.flush }) } }))
vi.mock("./core/hooks/HookProcessRegistry", () => ({ HookProcessRegistry: { terminateAll: mocks.terminateAll } }))
vi.mock("./core/controller/remoteControl/remoteControlManager", () => ({
	remoteControlManager: { dispose: mocks.remoteDispose },
}))
vi.mock("./common", () => ({ initialize: vi.fn(), tearDown: mocks.tearDown }))
vi.mock("./hosts/vscode/lifecycle-table", () => ({ recordLifecycleEvent: vi.fn() }))
vi.mock("./hosts/vscode/review/VscodeCommentReviewController", () => ({
	disposeVscodeCommentReviewController: mocks.disposeCommentReview,
	getVscodeCommentReviewController: vi.fn(),
}))
vi.mock("./hosts/vscode/hostbridge/env/debugLog", () => ({
	disposeClineOutputChannel: mocks.disposeChannel,
	registerClineOutputChannel: vi.fn(),
}))
vi.mock("./core/webview", () => ({ WebviewProvider: class {} }))
vi.mock("./exports", () => ({ createClineAPI: vi.fn() }))
vi.mock("./core/controller/chat-surfaces", () => ({}))
vi.mock("./core/controller/commands/addToCline", () => ({}))
vi.mock("./core/controller/commands/explainWithCline", () => ({}))
vi.mock("./core/controller/commands/fixWithCline", () => ({}))
vi.mock("./core/controller/commands/improveWithCline", () => ({}))
vi.mock("./core/controller/models/resolveModelInfo", () => ({}))
vi.mock("./core/controller/remoteControl/remoteChatSettings", () => ({}))
vi.mock("./core/controller/state/getStateToPostToWebview", () => ({}))
vi.mock("./core/controller/state/updateAutoApprovalSettings", () => ({}))
vi.mock("./core/controller/task/askResponse", () => ({}))
vi.mock("./core/controller/ui/subscribeToAccountButtonClicked", () => ({}))
vi.mock("./core/controller/ui/subscribeToAddToInput", () => ({}))
vi.mock("./core/controller/ui/subscribeToCopyFormatted", () => ({}))
vi.mock("./core/controller/ui/subscribeToHistoryButtonClicked", () => ({}))
vi.mock("./core/controller/ui/subscribeToMarketplaceButtonClicked", () => ({}))
vi.mock("./core/controller/ui/subscribeToMcpButtonClicked", () => ({}))
vi.mock("./core/controller/ui/subscribeToSettingsButtonClicked", () => ({}))
vi.mock("./core/controller/ui/subscribeToShowWebview", () => ({}))
vi.mock("./core/controller/ui/subscribeToWorktreesButtonClicked", () => ({}))
vi.mock("./core/hooks/HookDiscoveryCache", () => ({}))
vi.mock("./core/storage/documents-path", () => ({}))
vi.mock("./core/storage/state-migrations", () => ({}))
vi.mock("./core/workspace", () => ({}))
vi.mock("./hosts/vscode/chatEditorPanel", () => ({}))
vi.mock("./hosts/vscode/commandUtils", () => ({}))
vi.mock("./hosts/vscode/commit-message-generator", () => ({}))
vi.mock("./hosts/vscode/editorGroups", () => ({}))
vi.mock("./hosts/vscode/VscodeDiffContentProvider", () => ({}))
vi.mock("./hosts/vscode/VscodeEditPreview", () => ({}))
vi.mock("./hosts/vscode/VscodeSessionsWebviewProvider", () => ({}))
vi.mock("./hosts/vscode/VscodeWebviewProvider", () => ({}))
vi.mock("./hosts/vscode/vscode-to-file-migration", () => ({}))
vi.mock("./hosts/vscode/hostbridge/client/host-grpc-client", () => ({}))
vi.mock("./hosts/vscode/update-check", () => ({}))
vi.mock("./registry", () => ({}))
vi.mock("./sdk/auth-service", () => ({}))
vi.mock("./sdk/legacy-global-folder-carryover", () => ({}))
vi.mock("./sdk/sdk-session-config-builder", () => ({}))
vi.mock("./services/telemetry", () => ({}))
vi.mock("./services/uri/SharedUriHandler", () => ({}))
vi.mock("./shared/storage/storage-context", () => ({}))
vi.mock("./utils/env", () => ({}))
vi.mock("./utils/fs", () => ({}))
vi.mock("./utils/path", () => ({}))

import { deactivate } from "./extension"

// Cline Cubed: VS Code ends the extension host shortly after a window reload, whether shutdown has
// finished or not, so `deactivate` saves the pending state and ends the hook processes first.
describe("deactivate", () => {
	beforeEach(() => {
		order.length = 0
		for (const mock of Object.values(mocks)) {
			mock.mockReset()
		}
		mocks.flush.mockImplementation(async () => {
			order.push("flush:start")
			await new Promise((resolve) => setTimeout(resolve, 5))
			order.push("flush:end")
		})
		mocks.terminateAll.mockImplementation(async () => {
			order.push("hooks:start")
			await new Promise((resolve) => setTimeout(resolve, 5))
			order.push("hooks:end")
		})
		mocks.loggerInfo.mockImplementation((line: string) => {
			order.push(`log:${line.replace(/\d+ ms/, "N ms")}`)
		})
		mocks.remoteDispose.mockImplementation(async () => {
			order.push("remote:dispose")
		})
		mocks.tearDown.mockImplementation(async () => {
			order.push("tearDown")
		})
	})

	it("starts the flush and the hook shutdown together, and finishes both before Remote Control is disposed", async () => {
		await deactivate()
		expect(order.slice(0, 2).sort()).toEqual(["flush:start", "hooks:start"])
		expect(order.indexOf("remote:dispose")).toBeGreaterThan(order.indexOf("flush:end"))
		expect(order.indexOf("remote:dispose")).toBeGreaterThan(order.indexOf("hooks:end"))
		expect(order.indexOf("tearDown")).toBeGreaterThan(order.indexOf("remote:dispose"))
	})

	it("logs the pending-state save and the hook shutdown, each with its own duration, before Remote Control is disposed", async () => {
		await deactivate()
		const saved = order.indexOf("log:[shutdown] pending state saved (N ms)")
		const ended = order.indexOf("log:[shutdown] hook processes ended (N ms)")
		expect(saved).toBeGreaterThan(-1)
		expect(ended).toBeGreaterThan(saved)
		expect(order.indexOf("remote:dispose")).toBeGreaterThan(ended)
		expect(mocks.loggerInfo.mock.calls[0][0]).toMatch(/^\[shutdown\] pending state saved \(\d+ ms\)$/)
		expect(mocks.loggerInfo.mock.calls[1][0]).toMatch(/^\[shutdown\] hook processes ended \(\d+ ms\)$/)
	})

	it("logs the failure in place of the line when a step is rejected", async () => {
		mocks.flush.mockRejectedValue(new Error("flush failed"))
		await deactivate()
		expect(order.some((line) => line.startsWith("log:[shutdown] pending state saved"))).toBe(false)
		expect(order).toContain("log:[shutdown] hook processes ended (N ms)")
		expect(mocks.loggerError).toHaveBeenCalledTimes(1)
	})

	it("still disposes Remote Control and tears down when the flush or the hook shutdown fails", async () => {
		mocks.flush.mockRejectedValue(new Error("flush failed"))
		mocks.terminateAll.mockRejectedValue(new Error("hooks failed"))
		await deactivate()
		expect(mocks.loggerError).toHaveBeenCalledTimes(2)
		expect(mocks.remoteDispose).toHaveBeenCalledTimes(1)
		expect(mocks.tearDown).toHaveBeenCalledTimes(1)
	})

	it("runs the last step (shut-down line, Logger told, channel closed) when an earlier step throws", async () => {
		mocks.tearDown.mockRejectedValue(new Error("teardown failed"))
		await expect(deactivate()).rejects.toThrow("teardown failed")
		expect(mocks.disposeCommentReview).toHaveBeenCalledTimes(1)
		expect(mocks.loggerInfo).toHaveBeenCalledWith("[lifecycle] Cline Cubed has shut down")
		expect(mocks.setShutdownComplete).toHaveBeenCalledTimes(1)
		expect(mocks.disposeChannel).toHaveBeenCalledTimes(1)
	})

	it("runs the last step when the comment review controller's dispose throws", async () => {
		mocks.disposeCommentReview.mockImplementation(() => {
			throw new Error("dispose failed")
		})
		await expect(deactivate()).rejects.toThrow("dispose failed")
		expect(mocks.setShutdownComplete).toHaveBeenCalledTimes(1)
		expect(mocks.disposeChannel).toHaveBeenCalledTimes(1)
	})
})
