import type { EmptyRequest } from "@shared/proto/cline/common"
import { PairedDevices } from "@shared/proto/cline/remote_control"
import { Logger } from "@/shared/services/Logger"
import type { Controller } from ".."
import { remoteControlManager } from "./remoteControlManager"

/** Unpairs every device at once; each one's next request to the relay is refused. */
export async function removeAllPairedDevices(_controller: Controller, _request: EmptyRequest): Promise<PairedDevices> {
	try {
		return PairedDevices.create({ devices: await remoteControlManager.removeAllDevices() })
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error)
		Logger.error(`Could not unpair every device: ${message}`)
		return PairedDevices.create({ error: message })
	}
}
