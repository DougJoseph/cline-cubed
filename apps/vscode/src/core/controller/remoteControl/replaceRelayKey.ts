import { readRelaySettingsGlobally } from "@cline/core"
import type { EmptyRequest } from "@shared/proto/cline/common"
import type { RelaySettings } from "@shared/proto/cline/remote_control"
import { Logger } from "@/shared/services/Logger"
import { describeRelaySettings } from "../../relay/relaySettingsView"
import type { Controller } from ".."
import { remoteControlManager } from "./remoteControlManager"

/**
 * Gives the relay a new key and stores it in Settings. The old key stays in force until the new one
 * is confirmed, so a failure leaves whichever key the relay accepts stored. Answers with the relay
 * settings as they now stand, the new key shown only by its last four characters.
 */
export async function replaceRelayKey(controller: Controller, _request: EmptyRequest): Promise<RelaySettings> {
	try {
		await remoteControlManager.replaceRelayKey()
		await controller.postStateToWebview()
		return describeRelaySettings(readRelaySettingsGlobally())
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error)
		Logger.error(`Could not replace the relay key: ${message}`)
		return { ...describeRelaySettings(readRelaySettingsGlobally()), error: message }
	}
}
