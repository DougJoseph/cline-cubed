/**
 * Cline Cubed: a tab that moves on to another chat gives up the chat it showed before. After Fork Chat the
 * tab shows the forked chat, and opening the original from the chats list must open the original in a tab
 * of its own, not bring up the tab that now shows the fork.
 */

import { beforeEach, describe, expect, it, vi } from "vitest"

const EXTENSION_DIR = "/Applications/exts/DougJoseph.cline-cubed-4.1.36"

vi.mock("vscode", () => {
	class Uri {
		constructor(public fsPath: string) {}
		static file(fsPath: string) {
			return new Uri(fsPath)
		}
		static joinPath(base: Uri, ...parts: string[]) {
			return new Uri([base.fsPath, ...parts].join("/"))
		}
		toString() {
			return this.fsPath
		}
	}
	return {
		Uri,
		ViewColumn: { Active: -1, Beside: -2, One: 1 },
		window: {
			createWebviewPanel: vi.fn(),
			onDidChangeActiveTextEditor: vi.fn(() => ({ dispose: vi.fn() })),
			tabGroups: { all: [] },
		},
		commands: { executeCommand: vi.fn() },
		workspace: { getConfiguration: vi.fn(() => ({ get: vi.fn() })) },
	}
})

vi.mock("@/hosts/host-provider", () => ({
	HostProvider: { get: () => ({ extensionFsPath: EXTENSION_DIR }) },
}))

vi.mock("@core/controller/chat-surfaces", () => ({
	bindChatSurfaceToSession: vi.fn(),
	chatSurfaceForSession: vi.fn(),
	clearSessionRestoring: vi.fn(),
	markSessionRestoring: vi.fn(),
	onChatTitleChanged: vi.fn(() => vi.fn()),
	registerChatSurface: vi.fn(),
	sessionForChatSurface: vi.fn(),
	setActiveChatSurface: vi.fn(),
	setChatSurfaceEvictionNotifier: vi.fn(),
	setChatSurfaceVisibilityProbe: vi.fn(),
	unregisterChatSurface: vi.fn(),
}))

vi.mock("@core/webview/WebviewProvider", () => ({ mintSurfaceId: vi.fn(() => "editor-panel-9") }))
vi.mock("@hosts/vscode/lifecycle-table", () => ({ recordLifecycleEvent: vi.fn() }))
vi.mock("@/core/controller/grpc-handler", () => ({ handleGrpcRequest: vi.fn(), handleGrpcRequestCancel: vi.fn() }))
vi.mock("@/registry", () => ({ ExtensionRegistryInfo: { id: "DougJoseph.cline-cubed", commands: {} } }))
vi.mock("@/shared/services/Logger", () => ({
	Logger: { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() },
}))
vi.mock("./VscodeWebviewProvider", () => ({ VscodeWebviewProvider: class {} }))

function newPanel() {
	return {
		webview: {
			options: {},
			html: "",
			cspSource: "vscode-webview:",
			asWebviewUri: (uri: { fsPath: string }) => ({ toString: () => `webview://${uri.fsPath}` }),
			onDidReceiveMessage: vi.fn(() => ({ dispose: vi.fn() })),
			postMessage: vi.fn(),
		},
		viewColumn: 1,
		title: "Cline Cubed",
		iconPath: undefined as unknown,
		visible: true,
		active: true,
		onDidDispose: vi.fn(() => ({ dispose: vi.fn() })),
		onDidChangeViewState: vi.fn(() => ({ dispose: vi.fn() })),
		reveal: vi.fn(),
		dispose: vi.fn(),
	}
}

function provider() {
	return {
		getHtmlContent: vi.fn(() => "<html>…</html>"),
		controller: {
			getChatDisplayTitle: vi.fn().mockResolvedValue(undefined),
			postStateToWebview: vi.fn().mockResolvedValue(undefined),
		},
	}
}

beforeEach(() => {
	vi.clearAllMocks()
})

describe("a tab that moves to another chat", () => {
	it("no longer answers for the chat it showed before", async () => {
		const vscode = await import("vscode")
		const forkedTab = newPanel()
		const originalTab = newPanel()
		vi.mocked(vscode.window.createWebviewPanel)
			.mockReturnValueOnce(forkedTab as never)
			.mockReturnValueOnce(originalTab as never)
		const { openChatInEditorPanel } = await import("./chatEditorPanel")
		const context = { extensionUri: { fsPath: EXTENSION_DIR } as never }
		const chats = provider()

		// The tab opens on the original chat, then its webview reports that it now shows the fork.
		expect(openChatInEditorPanel(context, chats as never, { taskId: "original-chat" })).toBe(forkedTab)
		const onMessage = forkedTab.webview.onDidReceiveMessage.mock.calls[0] as unknown as [
			(message: { type: string; sessionId: string }) => Promise<void>,
		]
		await onMessage[0]({ type: "bindSurfaceSession", sessionId: "forked-chat" })

		// Opening the original again gives it a tab of its own.
		const opened = openChatInEditorPanel(context, chats as never, { taskId: "original-chat" })
		expect(opened).toBe(originalTab)
		expect(forkedTab.reveal).not.toHaveBeenCalled()
		// And the fork is still found in the tab that shows it.
		expect(openChatInEditorPanel(context, chats as never, { taskId: "forked-chat" })).toBe(forkedTab)
	})
})
