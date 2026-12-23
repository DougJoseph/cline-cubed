import { String as ProtoString } from "@shared/proto/cline/common"
import { EditMessageAndRegenerateRequest } from "@shared/proto/cline/task"
import { Logger } from "@/shared/services/Logger"
import { Controller } from ".."

/**
 * Edits a previous user message, truncates the conversation after that point,
 * and starts a fresh turn from the edited message.
 *
 * Cline Cubed: answers with the id of the chat the edit started (empty when none was started), so
 * the tab the edit was made in can show that chat.
 */
export async function editMessageAndRegenerate(
	controller: Controller,
	request: EditMessageAndRegenerateRequest,
): Promise<ProtoString> {
	try {
		const startedSessionId = await controller.editMessageAndRegenerate({
			messageTs: request.messageTs,
			text: request.text,
			images: request.images,
			files: request.files,
			restoreWorkspace: request.restoreWorkspace,
			sessionId: request.sessionId || undefined,
		})
		return ProtoString.create({ value: startedSessionId ?? "" })
	} catch (error) {
		Logger.error("Error in editMessageAndRegenerate handler:", error)
		throw error
	}
}
