import type { BooleanRequest } from "@shared/proto/cline/common"
import type { RemoteControlStatus } from "@shared/proto/cline/remote_control"
import type { Controller } from ".."
import { remoteControlManager } from "./remoteControlManager"

/** Lets a paired device start new chats in this window, or stops it, and pushes the new state to every surface. */
export async function setNewChatsAllowed(controller: Controller, request: BooleanRequest): Promise<RemoteControlStatus> {
	const status = await remoteControlManager.setNewChatsAllowed(request.value)
	await controller.postStateToWebview()
	return status
}
