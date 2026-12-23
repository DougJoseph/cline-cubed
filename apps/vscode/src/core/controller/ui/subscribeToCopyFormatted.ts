import { Empty, type EmptyRequest } from "@shared/proto/cline/common"
import { Logger } from "@/shared/services/Logger"
import { requireTargetSurface, streamIsTargeted } from "../chat-surfaces"
import { getRequestRegistry, type StreamingResponseHandler } from "../grpc-handler"
import type { Controller } from "../index"

const activeCopyFormattedSubscriptions = new Set<StreamingResponseHandler<Empty>>()

/** Subscribe one chat to Copy Formatted with Images. */
export async function subscribeToCopyFormatted(
	_controller: Controller,
	_request: EmptyRequest,
	responseStream: StreamingResponseHandler<Empty>,
	requestId?: string,
): Promise<void> {
	activeCopyFormattedSubscriptions.add(responseStream)
	const cleanup = () => {
		activeCopyFormattedSubscriptions.delete(responseStream)
	}
	if (requestId) {
		getRequestRegistry().registerRequest(requestId, cleanup, { type: "copy_formatted_subscription" }, responseStream)
	}
}

/** Have one chat copy its selection with the formatting and pictures. */
export async function sendCopyFormattedEvent(targetSurfaceId?: string): Promise<void> {
	if (!requireTargetSurface("copyFormatted", targetSurfaceId)) {
		return
	}
	await Promise.all(
		Array.from(activeCopyFormattedSubscriptions).map(async (responseStream) => {
			if (!streamIsTargeted(responseStream, targetSurfaceId)) {
				return
			}
			try {
				await responseStream(Empty.create({}), false) // Not the last message
			} catch (error) {
				Logger.error("Error sending copyFormatted event:", error)
				activeCopyFormattedSubscriptions.delete(responseStream)
			}
		}),
	)
}
