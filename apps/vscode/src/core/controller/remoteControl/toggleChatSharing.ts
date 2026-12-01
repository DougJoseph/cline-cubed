import type { StringRequest } from "@shared/proto/cline/common"
import type { ChatShareToggleResult } from "@shared/proto/cline/remote_control"
import type { Controller } from ".."
import { remoteControlManager } from "./remoteControlManager"

/** `/remote-control` in a chat: shares it, or stops sharing it, and pushes the new state to every surface. */
export async function toggleChatSharing(controller: Controller, request: StringRequest): Promise<ChatShareToggleResult> {
	try {
		const result = await remoteControlManager.toggleChatSharing(request.value)
		await controller.postStateToWebview()
		return { ...result, error: "" }
	} catch (error) {
		return { shared: false, needsSetup: false, error: error instanceof Error ? error.message : String(error) }
	}
}
