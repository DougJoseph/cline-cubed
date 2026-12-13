// Regression test for #13260: auto-approve checkboxes froze after "New Task".
//
// The freeze came from the task-settings overlay: a toggle in an open chat wrote
// autoApprovalSettings into the StateManager's per-task overlay, which shadowed
// the stored settings in getGlobalSettingsKey() and outlived the chat.
//
// Cline Cubed keeps each chat's auto-approve options in the chat's own record
// (ChatModeStore), so the handler must never write the overlay at all. This test
// wires the REAL StateManager and the REAL updateAutoApprovalSettings handler and
// pins that invariant, with and without a chat named on the request.
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { Controller } from "@/core/controller"
import { updateAutoApprovalSettings } from "@/core/controller/state/updateAutoApprovalSettings"
import { StateManager } from "@/core/storage/StateManager"
import { DEFAULT_AUTO_APPROVAL_SETTINGS } from "@/shared/AutoApprovalSettings"
import type { ChatModeState } from "@/shared/chat-modes"
import { AutoApprovalSettingsRequest } from "@/shared/proto/cline/state"
import { createStorageContext } from "@/shared/storage/storage-context"

vi.mock("@/services/logging/distinctId", () => ({
	initializeDistinctId: vi.fn(async () => undefined),
}))

describe("auto-approve toggles never write the task-settings overlay (#13260)", () => {
	let clineDir: string
	let stateManager: StateManager
	let chatState: ChatModeState

	const makeController = () =>
		({
			stateManager,
			getChatModeState: () => chatState,
			getNewChatModeState: () => chatState,
			setChatModeState: async (_id: string, next: ChatModeState) => {
				chatState = next
			},
			setNewChatModeState: async (next: ChatModeState) => {
				chatState = next
			},
		}) as unknown as Controller

	beforeAll(async () => {
		clineDir = await fs.mkdtemp(path.join(os.tmpdir(), "cline-13260-regression-"))
		await StateManager.initialize(createStorageContext({ clineDir, workspacePath: clineDir }))
		stateManager = StateManager.get()
	})

	beforeEach(async () => {
		await stateManager.clearTaskSettings()
		stateManager.setGlobalState("autoApprovalSettings", { ...DEFAULT_AUTO_APPROVAL_SETTINGS })
		chatState = {
			mode: "act",
			actions: { readFiles: true, editFiles: true, executeSafeCommands: true, useBrowser: false, useMcp: false },
		}
	})

	afterAll(async () => {
		await StateManager.get().flushPendingState()
		await StateManager.get().reInitialize()
		await fs.rm(clineDir, { recursive: true, force: true })
	})

	for (const taskId of ["task-1", undefined]) {
		it(`leaves the overlay untouched ${taskId ? "for a named chat" : "with no chat named"}`, async () => {
			const overlay = vi.spyOn(stateManager, "setTaskSettings")

			await updateAutoApprovalSettings(
				makeController(),
				AutoApprovalSettingsRequest.create({ taskId, actions: { editFiles: false } }),
			)

			expect(overlay).not.toHaveBeenCalled()
			expect(chatState.actions.editFiles).toBe(false)
			// What the stored settings say is still what getGlobalSettingsKey reads.
			expect(stateManager.getGlobalSettingsKey("autoApprovalSettings")).toEqual(DEFAULT_AUTO_APPROVAL_SETTINGS)
			overlay.mockRestore()
		})
	}
})
