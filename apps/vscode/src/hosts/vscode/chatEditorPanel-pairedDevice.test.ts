/**
 * Cline Cubed: a new chat asked for from a paired device (Remote Control's "+ New Cline Cubed Session")
 * opens as any new chat does: in front, with focus, and as the chat being worked in. Commands such as
 * Add to Chat go to the chat being worked in, so a tab that opened behind while being marked as that chat
 * would send them somewhere the person cannot see.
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
		controller: { showTaskWithId: vi.fn().mockResolvedValue(undefined) },
	}
}

beforeEach(() => {
	vi.clearAllMocks()
})

describe("openChatPanelForPairedDevice — a new chat from the phone comes to the front", () => {
	it("opens the tab with focus and makes it the chat being worked in", async () => {
		const vscode = await import("vscode")
		const surfaces = await import("@core/controller/chat-surfaces")
		vi.mocked(vscode.window.createWebviewPanel).mockReturnValue(newPanel() as never)
		const { openChatPanelForPairedDevice } = await import("./chatEditorPanel")

		openChatPanelForPairedDevice({ extensionUri: { fsPath: EXTENSION_DIR } as never }, provider() as never)

		const [, , showOptions] = vi.mocked(vscode.window.createWebviewPanel).mock.calls[0]
		expect(showOptions).toMatchObject({ preserveFocus: false })
		expect(surfaces.setActiveChatSurface).toHaveBeenCalledWith("editor-panel-9")
	})

	it("locks a brand-new column it opens in, as any new chat tab does", async () => {
		const vscode = await import("vscode")
		vi.mocked(vscode.window.createWebviewPanel).mockReturnValue(newPanel() as never)
		const { openChatPanelForPairedDevice } = await import("./chatEditorPanel")

		openChatPanelForPairedDevice({ extensionUri: { fsPath: EXTENSION_DIR } as never }, provider() as never)

		expect(vscode.commands.executeCommand).toHaveBeenCalledWith("workbench.action.lockEditorGroup")
	})
})
