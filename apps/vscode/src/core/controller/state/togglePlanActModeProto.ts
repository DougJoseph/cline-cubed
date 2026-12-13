import { Boolean } from "@shared/proto/cline/common"
import { PlanActMode, TogglePlanActModeRequest } from "@shared/proto/cline/state"
import { Mode } from "@shared/storage/types"
import { Logger } from "@/shared/services/Logger"
import { Controller } from ".."

/**
 * Toggles between Plan and Act modes
 * @param controller The controller instance
 * @param request The request containing the chat settings and optional chat content
 * @returns Whether the typed message was sent
 *
 * Cline Cubed: each chat has its own mode. `taskId` names the chat to switch; without it, only the
 * mode a new chat starts with is set (a panel with no chat yet), and no chat is switched.
 */
export async function togglePlanActModeProto(controller: Controller, request: TogglePlanActModeRequest): Promise<Boolean> {
	try {
		let mode: Mode
		if (request.mode === PlanActMode.PLAN) {
			mode = "plan"
		} else if (request.mode === PlanActMode.ACT) {
			mode = "act"
		} else {
			throw new Error(`Invalid mode value: ${request.mode}`)
		}
		const chatContent = request.chatContent

		const taskId = request.taskId?.trim()
		if (!taskId) {
			await controller.setNewChatModeState({ ...controller.getNewChatModeState(), mode })
			return Boolean.create({ value: false })
		}
		const sentMessage = await controller.togglePlanActMode(mode, chatContent, taskId)

		return Boolean.create({
			value: sentMessage,
		})
	} catch (error) {
		Logger.error("Failed to toggle Plan/Act mode:", error)
		throw error
	}
}
