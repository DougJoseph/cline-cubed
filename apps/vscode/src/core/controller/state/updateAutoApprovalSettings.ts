import { modeActionsFrom } from "@shared/chat-modes"
import { Empty } from "@shared/proto/cline/common"
import { AutoApprovalSettingsRequest } from "@shared/proto/cline/state"
import { Controller } from ".."

/**
 * Updates the auto approval settings
 * @param controller The controller instance
 * @param request The auto approval settings request
 * @returns Empty response
 *
 * Cline Cubed: each chat has its own five auto-approve options. `taskId` names the chat whose
 * options these are; without it, only the options a new chat starts with are set. A change in any
 * chat also becomes what a new chat starts with. The notification switch is one setting for all.
 */
export async function updateAutoApprovalSettings(controller: Controller, request: AutoApprovalSettingsRequest): Promise<Empty> {
	const stored = controller.stateManager.getGlobalSettingsKey("autoApprovalSettings")
	if (request.enableNotifications !== undefined && request.enableNotifications !== stored.enableNotifications) {
		controller.stateManager.setGlobalState("autoApprovalSettings", {
			...stored,
			version: Math.max(request.version ?? 0, (stored.version ?? 1) + 1),
			enableNotifications: request.enableNotifications,
		})
	}

	const taskId = request.taskId?.trim()
	const current = taskId ? controller.getChatModeState(taskId) : controller.getNewChatModeState()
	const given = request.actions ? Object.fromEntries(Object.entries(request.actions).filter(([_, v]) => v !== undefined)) : {}
	const actions = modeActionsFrom({ ...current.actions, ...given })
	if (taskId) {
		await controller.setChatModeState(taskId, { mode: current.mode, actions })
	} else {
		await controller.setNewChatModeState({ mode: current.mode, actions })
	}

	return Empty.create()
}
