import { CheckpointExistsForMessageRequest } from "@shared/proto/cline/checkpoints"
import { Boolean } from "@shared/proto/cline/common"
import { Controller } from ".."

/**
 * Reports whether a workspace checkpoint exists for the user message with the given ts, in the
 * chat the request names. The webview asks when a message is opened for editing, so the answer
 * covers the checkpoints that exist at that moment.
 */
export async function checkpointExistsForMessage(
	controller: Controller,
	request: CheckpointExistsForMessageRequest,
): Promise<Boolean> {
	const sdkHasWorkspaceCheckpointForMessage = (
		controller as Controller & {
			hasWorkspaceCheckpointForMessage?: (messageTs: number, sessionId?: string) => Promise<boolean>
		}
	).hasWorkspaceCheckpointForMessage
	if (sdkHasWorkspaceCheckpointForMessage) {
		return Boolean.create({
			value: await sdkHasWorkspaceCheckpointForMessage.call(controller, request.messageTs, request.sessionId || undefined),
		})
	}
	return Boolean.create({ value: false })
}
