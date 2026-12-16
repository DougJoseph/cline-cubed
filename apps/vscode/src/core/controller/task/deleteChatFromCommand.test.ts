import { beforeEach, describe, expect, it, vi } from "vitest"

const showMessage = vi.fn()
vi.mock("@/hosts/host-provider", () => ({
	HostProvider: { window: { showMessage: (request: unknown) => showMessage(request) } },
}))

let sharedChats: string[] = []
vi.mock("@cline/core", () => ({
	readRemoteSharedChatsGlobally: () => sharedChats,
}))

const evictSessionFromItsSurface = vi.fn()
let openChats: string[] = []
vi.mock("@core/controller/chat-surfaces", () => ({
	chatSurfaceForSession: (id: string) => (openChats.includes(id) ? "surface-1" : undefined),
	evictSessionFromItsSurface: (id: string) => evictSessionFromItsSurface(id),
}))

vi.mock("@/shared/services/Logger", () => ({
	Logger: { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() },
}))

import { deleteChatFromCommand } from "./deleteChatFromCommand"
import { deleteTasksWithIds } from "./deleteTasksWithIds"

function makeController(options: { running?: string[]; live?: string[]; names?: Record<string, string> } = {}) {
	return {
		liveSessionIds: vi.fn(() => options.live ?? options.running ?? []),
		isSessionRunning: vi.fn((id: string) => (options.running ?? []).includes(id)),
		getRemoteChatName: vi.fn(async (id: string) =>
			options.names?.[id] !== undefined ? { title: options.names[id], isActive: false } : undefined,
		),
		addChatNotice: vi.fn(),
		closeSession: vi.fn().mockResolvedValue(undefined),
		deleteTaskFromState: vi.fn().mockResolvedValue(undefined),
		postStateToWebview: vi.fn().mockResolvedValue(undefined),
	}
}

describe("/delete, decided by the extension", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		sharedChats = []
		openChats = []
		showMessage.mockResolvedValue({ selectedOption: "Delete" })
	})

	it("with no chat open, says there is no chat to delete and deletes nothing", async () => {
		const controller = makeController()
		await deleteChatFromCommand(controller as any, { key: "", value: "" } as any)
		expect(showMessage).toHaveBeenCalledTimes(1)
		expect(showMessage.mock.calls[0][0]).toMatchObject({ message: "There is no chat to delete." })
		expect(showMessage.mock.calls[0][0].options?.modal).toBeFalsy()
		expect(controller.deleteTaskFromState).not.toHaveBeenCalled()
		expect(controller.addChatNotice).not.toHaveBeenCalled()
	})

	it("refuses a running chat with a line in the chat, and deletes nothing", async () => {
		const controller = makeController({ running: ["chat-1"] })
		await deleteChatFromCommand(controller as any, { key: "chat-1", value: "" } as any)
		expect(controller.addChatNotice).toHaveBeenCalledWith("chat-1", "This chat is running. Stop it, then type /delete again.")
		expect(showMessage).not.toHaveBeenCalled()
		expect(controller.closeSession).not.toHaveBeenCalled()
		expect(controller.deleteTaskFromState).not.toHaveBeenCalled()
	})

	it("refuses a chat shared to Remote Control with a line in the chat, and deletes nothing", async () => {
		sharedChats = ["chat-1"]
		const controller = makeController()
		await deleteChatFromCommand(controller as any, { key: "chat-1", value: "" } as any)
		expect(controller.addChatNotice).toHaveBeenCalledWith(
			"chat-1",
			"This chat is shared with your devices. Stop sharing it with /remote-control, then type /delete again.",
		)
		expect(showMessage).not.toHaveBeenCalled()
		expect(controller.deleteTaskFromState).not.toHaveBeenCalled()
	})

	it("otherwise asks once, naming the chat, and deletes it on Delete", async () => {
		openChats = ["chat-1"]
		const controller = makeController({ names: { "chat-1": "Fix the relay retry" } })
		await deleteChatFromCommand(controller as any, { key: "chat-1", value: "" } as any)
		expect(showMessage).toHaveBeenCalledTimes(1)
		expect(showMessage.mock.calls[0][0]).toMatchObject({
			message: "Delete 'Fix the relay retry'? This action cannot be undone. This chat is open — deleting it will close it.",
			options: { modal: true, items: ["Delete"] },
		})
		expect(evictSessionFromItsSurface).toHaveBeenCalledWith("chat-1")
		expect(controller.closeSession).toHaveBeenCalledWith("chat-1", { awaitStop: true })
		expect(controller.deleteTaskFromState).toHaveBeenCalledWith("chat-1")
		expect(controller.addChatNotice).not.toHaveBeenCalled()
	})

	it("with text after the command, says to type it on its own with a line in the chat, and deletes nothing", async () => {
		openChats = ["chat-1"]
		const controller = makeController({ names: { "chat-1": "Fix the relay retry" } })
		await deleteChatFromCommand(controller as any, { key: "chat-1", value: "old one" } as any)
		expect(controller.addChatNotice).toHaveBeenCalledWith("chat-1", "Type /delete on its own to delete this chat.")
		expect(showMessage).not.toHaveBeenCalled()
		expect(controller.closeSession).not.toHaveBeenCalled()
		expect(controller.deleteTaskFromState).not.toHaveBeenCalled()
	})

	it("with text after the command and no chat in this panel, says there is no chat to delete", async () => {
		const controller = makeController()
		await deleteChatFromCommand(controller as any, { key: "", value: "old one" } as any)
		expect(showMessage.mock.calls[0][0]).toMatchObject({ message: "There is no chat to delete." })
		expect(controller.addChatNotice).not.toHaveBeenCalled()
		expect(controller.deleteTaskFromState).not.toHaveBeenCalled()
	})

	it("deletes nothing on Cancel", async () => {
		showMessage.mockResolvedValue({ selectedOption: undefined })
		const controller = makeController({ names: { "chat-1": "Fix the relay retry" } })
		await deleteChatFromCommand(controller as any, { key: "chat-1", value: "" } as any)
		expect(showMessage).toHaveBeenCalledTimes(1)
		expect(controller.closeSession).not.toHaveBeenCalled()
		expect(controller.deleteTaskFromState).not.toHaveBeenCalled()
	})
})

describe("the trash button's delete names the chat", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		sharedChats = []
		openChats = []
		showMessage.mockResolvedValue({ selectedOption: undefined })
	})

	it("names one chat in its question, shortening a long name", async () => {
		const long = "A".repeat(100)
		const controller = makeController({ names: { "chat-1": long } })
		await deleteTasksWithIds(controller as any, { value: ["chat-1"] } as any)
		expect(showMessage.mock.calls[0][0].message).toBe(`Delete '${"A".repeat(59)}…'? This action cannot be undone.`)
	})

	it("keeps the plain question when the chat has no name", async () => {
		const controller = makeController({ names: { "chat-1": "" } })
		await deleteTasksWithIds(controller as any, { value: ["chat-1"] } as any)
		expect(showMessage.mock.calls[0][0].message).toBe(
			"Are you sure you want to delete this chat? This action cannot be undone.",
		)
	})

	it("calls an open chat with no turn in progress open, not running", async () => {
		openChats = ["chat-1"]
		const controller = makeController({ live: ["chat-1"], names: { "chat-1": "Fix the relay retry" } })
		await deleteTasksWithIds(controller as any, { value: ["chat-1"] } as any)
		expect(showMessage.mock.calls[0][0].message).toBe(
			"Delete 'Fix the relay retry'? This action cannot be undone. This chat is open — deleting it will close it.",
		)
	})

	it("calls an open chat with a turn in progress running", async () => {
		openChats = ["chat-1"]
		const controller = makeController({ running: ["chat-1"], names: { "chat-1": "Fix the relay retry" } })
		await deleteTasksWithIds(controller as any, { value: ["chat-1"] } as any)
		expect(showMessage.mock.calls[0][0].message).toBe(
			"Delete 'Fix the relay retry'? This action cannot be undone. This chat is open and currently running — deleting it will stop the run and close it.",
		)
	})

	it("counts only chats with a turn in progress as running, among several", async () => {
		openChats = ["a", "b"]
		const controller = makeController({ running: ["a"], live: ["a", "b"], names: { a: "One", b: "Two" } })
		await deleteTasksWithIds(controller as any, { value: ["a", "b"] } as any)
		expect(showMessage.mock.calls[0][0].message).toBe(
			"Are you sure you want to delete these 2 chats? This action cannot be undone. Of these chats, 2 are open and will be closed; 1 is running and will be stopped.",
		)
	})

	it("keeps the count for several chats", async () => {
		const controller = makeController({ names: { a: "One", b: "Two" } })
		await deleteTasksWithIds(controller as any, { value: ["a", "b"] } as any)
		expect(showMessage.mock.calls[0][0].message).toBe(
			"Are you sure you want to delete these 2 chats? This action cannot be undone.",
		)
	})
})
