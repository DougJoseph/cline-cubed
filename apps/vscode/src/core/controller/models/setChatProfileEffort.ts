import { BooleanResponse } from "@/shared/proto/cline/common"
import type { ChatProfileEffortRequest } from "@/shared/proto/cline/models"
import { Logger } from "@/shared/services/Logger"
import { parseProfileMode } from "../../profiles/modelProfiles"
import type { Controller } from ".."

/**
 * Cline Cubed: sets the effort of one chat that runs on its own profile. Only that chat changes; the
 * shared setup and every other chat are left alone. Answers false for a chat that follows the default,
 * which the effort control then changes the way it always has.
 */
export async function setChatProfileEffort(controller: Controller, request: ChatProfileEffortRequest): Promise<BooleanResponse> {
	try {
		const sessionId = request.sessionId.trim()
		if (!sessionId) {
			return BooleanResponse.create({ value: false })
		}
		const changed = await controller.setChatProfileEffort(sessionId, parseProfileMode(request.mode), request.effort)
		return BooleanResponse.create({ value: changed })
	} catch (error) {
		Logger.error("Could not set a chat's own effort:", error)
		return BooleanResponse.create({ value: false })
	}
}
