import assert from "node:assert/strict"
import { DEFAULT_AUTO_APPROVAL_SETTINGS } from "@shared/AutoApprovalSettings"
import type { ChatModeState } from "@shared/chat-modes"
import { AutoApprovalSettingsRequest } from "@shared/proto/cline/state"
import { describe, it, vi } from "vitest"
import type { Controller } from ".."
import { updateAutoApprovalSettings } from "./updateAutoApprovalSettings"

const ACTIONS_OFF = { readFiles: false, editFiles: false, executeSafeCommands: false, useBrowser: false, useMcp: false }

function makeController(stored = DEFAULT_AUTO_APPROVAL_SETTINGS) {
	const chats = new Map<string, ChatModeState>([["task-1", { mode: "plan", actions: { ...ACTIONS_OFF } }]])
	let newChat: ChatModeState = { mode: "act", actions: { ...ACTIONS_OFF, readFiles: true } }
	const controller = {
		getChatModeState: vi.fn((id: string) => chats.get(id)),
		getNewChatModeState: vi.fn(() => newChat),
		setChatModeState: vi.fn(async (id: string, next: ChatModeState) => {
			chats.set(id, next)
			newChat = next
		}),
		setNewChatModeState: vi.fn(async (next: ChatModeState) => {
			newChat = next
		}),
		stateManager: {
			getGlobalSettingsKey: vi.fn(() => stored),
			setGlobalState: vi.fn(),
		},
	}
	return { controller: controller as unknown as Controller, fake: controller, chats, newChatState: () => newChat }
}

describe("updateAutoApprovalSettings", () => {
	it("with a task id, changes that chat's options and keeps its mode", async () => {
		const { controller, fake, chats } = makeController()

		await updateAutoApprovalSettings(
			controller,
			AutoApprovalSettingsRequest.create({ taskId: "task-1", actions: { editFiles: true } }),
		)

		assert.equal(fake.setChatModeState.mock.calls.length, 1)
		assert.deepEqual(chats.get("task-1"), { mode: "plan", actions: { ...ACTIONS_OFF, editFiles: true } })
		assert.equal(fake.setNewChatModeState.mock.calls.length, 0)
	})

	it("without a task id, changes only what a new chat starts with", async () => {
		const { controller, fake, chats, newChatState } = makeController()

		await updateAutoApprovalSettings(controller, AutoApprovalSettingsRequest.create({ actions: { useMcp: true } }))

		assert.equal(fake.setChatModeState.mock.calls.length, 0)
		assert.deepEqual(newChatState(), { mode: "act", actions: { ...ACTIONS_OFF, readFiles: true, useMcp: true } })
		assert.deepEqual(chats.get("task-1"), { mode: "plan", actions: { ...ACTIONS_OFF } })
	})

	it("writes the notification switch to the stored settings only when it changed", async () => {
		const stored = { ...DEFAULT_AUTO_APPROVAL_SETTINGS, version: 4, enableNotifications: false }
		const { controller, fake } = makeController(stored)

		await updateAutoApprovalSettings(controller, AutoApprovalSettingsRequest.create({ enableNotifications: false }))
		assert.equal(fake.stateManager.setGlobalState.mock.calls.length, 0)

		await updateAutoApprovalSettings(controller, AutoApprovalSettingsRequest.create({ enableNotifications: true }))
		assert.deepEqual(fake.stateManager.setGlobalState.mock.calls, [
			["autoApprovalSettings", { ...stored, version: 5, enableNotifications: true }],
		])
	})
})
