import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as vscode from "vscode"

const panels = vi.hoisted(() => ({
	open: [] as string[],
	titles: [] as string[],
	opened: [] as string[],
}))

vi.mock("./chatEditorPanel", () => ({
	chatPanelSessionIds: () => [...panels.open],
	ownedChatPanelTitles: () => [...panels.titles],
	isChatPanelTab: (tab: { chat?: boolean }) => tab.chat === true,
	openChatInEditorPanel: (_context: unknown, _provider: unknown, options: { taskId: string }) => {
		panels.opened.push(options.taskId)
		panels.open.push(options.taskId)
	},
}))

vi.mock("@/shared/services/Logger", () => ({
	Logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

import { beginChatPanelRecovery, type PreviousHost, reclaimChatPanels, recordOpenChatPanels } from "./chatPanelRecovery"

function memento(initial: Record<string, unknown> = {}) {
	const values = new Map<string, unknown>(Object.entries(initial))
	return {
		get: <T>(key: string) => values.get(key) as T | undefined,
		update: async (key: string, value: unknown) => {
			if (value === undefined) {
				values.delete(key)
			} else {
				values.set(key, value)
			}
		},
		keys: () => [...values.keys()],
		values,
	}
}

const contextWith = (state: ReturnType<typeof memento>) => ({ workspaceState: state }) as unknown as vscode.ExtensionContext

/** A process id that is not running: a child that has already exited. */
function deadPid(): number {
	const { spawnSync } = require("node:child_process") as typeof import("node:child_process")
	return spawnSync(process.execPath, ["-e", "0"]).pid as number
}

describe("chat tabs after the extension host restarts", () => {
	beforeEach(() => {
		panels.open = []
		panels.titles = []
		panels.opened = []
		;(vscode.window.tabGroups as unknown as { all: unknown[] }).all = []
	})
	afterEach(() => {
		vi.useRealTimers()
		vi.restoreAllMocks()
	})

	const session = vscode.env.sessionId

	it("takes a start in the same window session, after a host that is gone, for a restart after a crash", () => {
		const state = memento({
			clineCubedExtensionHost: { pid: deadPid(), session },
			clineCubedOpenChatPanels: ["chat-1", "chat-2"],
		})
		const previous = beginChatPanelRecovery(contextWith(state))
		expect(previous.crashed).toBe(true)
		expect(previous.openChats).toEqual(["chat-1", "chat-2"])
		expect(state.values.get("clineCubedExtensionHost")).toEqual({ pid: process.pid, session })
	})

	it("does not take a start after a window reload (a new window session) for a crash", () => {
		const state = memento({ clineCubedExtensionHost: { pid: deadPid(), session: "an earlier window session" } })
		expect(beginChatPanelRecovery(contextWith(state)).crashed).toBe(false)
	})

	it("does not take a first start for a crash", () => {
		expect(beginChatPanelRecovery(contextWith(memento({ clineCubedOpenChatPanels: ["chat-1"] }))).crashed).toBe(false)
	})

	it("does not take a host that is still running for a crash", () => {
		const state = memento({ clineCubedExtensionHost: { pid: process.ppid, session } })
		expect(beginChatPanelRecovery(contextWith(state)).crashed).toBe(false)
	})

	it("records the chats shown in editor tabs", () => {
		const state = memento()
		beginChatPanelRecovery(contextWith(state))
		panels.open = ["chat-1", "chat-3"]
		recordOpenChatPanels()
		expect(state.values.get("clineCubedOpenChatPanels")).toEqual(["chat-1", "chat-3"])
	})

	it("after a crash, closes the chat tabs this host was not handed and reopens their chats", async () => {
		vi.useFakeTimers()
		const state = memento()
		beginChatPanelRecovery(contextWith(state))
		const orphan = { chat: true, label: "Old chat" }
		const owned = { chat: true, label: "Revived chat" }
		const other = { chat: false, label: "notes.md" }
		;(vscode.window.tabGroups as unknown as { all: unknown[] }).all = [{ tabs: [orphan, owned, other] }]
		panels.titles = ["Revived chat"]
		panels.open = ["chat-2"]
		const close = vi.spyOn(vscode.window.tabGroups, "close")
		const previous: PreviousHost = { crashed: true, pid: 1, openChats: ["chat-1", "chat-2"] }

		const done = reclaimChatPanels({ extensionUri: {} as vscode.Uri }, {} as never, previous)
		await vi.runAllTimersAsync()
		await done

		expect(close).toHaveBeenCalledWith([orphan], true)
		expect(panels.opened).toEqual(["chat-1"])
		expect(state.values.get("clineCubedOpenChatPanels")).toEqual(["chat-2", "chat-1"])
	})

	it("changes nothing after a normal start", async () => {
		;(vscode.window.tabGroups as unknown as { all: unknown[] }).all = [{ tabs: [{ chat: true, label: "Hidden chat" }] }]
		const close = vi.spyOn(vscode.window.tabGroups, "close")
		await reclaimChatPanels({ extensionUri: {} as vscode.Uri }, {} as never, { crashed: false, openChats: ["chat-1"] })
		expect(close).not.toHaveBeenCalled()
		expect(panels.opened).toEqual([])
	})
})
