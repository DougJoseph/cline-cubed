import type { EmptyRequest } from "@shared/proto/cline/common"
import type { RemoteControlStatus } from "@shared/proto/cline/remote_control"
import type { Controller } from ".."
import { remoteControlManager } from "./remoteControlManager"

/** The person cleared the Remote Control popover's notes: a wrong pair code, a device removed because nobody paired it by hand. */
export async function clearRelayNotes(_controller: Controller, _request: EmptyRequest): Promise<RemoteControlStatus> {
	return remoteControlManager.clearRelayNotes()
}
