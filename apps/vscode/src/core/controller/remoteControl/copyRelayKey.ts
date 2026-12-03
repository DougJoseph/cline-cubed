import { readRelaySettingsGlobally } from "@cline/core"
import type { EmptyRequest } from "@shared/proto/cline/common"
import type { RelayKeyCopyResult } from "@shared/proto/cline/remote_control"
import { Logger } from "@/shared/services/Logger"
import { writeTextToClipboard } from "@/utils/env"
import { maskRelayKey } from "../../relay/relaySettingsView"
import type { Controller } from ".."

/**
 * Puts the stored relay key on the system clipboard, for a second VS Code window or another computer
 * using the same relay. The clipboard is written here, in the extension host, and the answer carries
 * only whether it worked and the last four characters: the credential never crosses the RPC wire into
 * the webview, and is never written to a log.
 */
export async function copyRelayKey(_controller: Controller, _request: EmptyRequest): Promise<RelayKeyCopyResult> {
	const { key } = readRelaySettingsGlobally()
	if (!key) {
		return { copied: false, keyMasked: "", error: "relay_key_missing: no relay key is stored" }
	}
	try {
		await writeTextToClipboard(key)
	} catch (error) {
		// The clipboard's own reason, which never contains what was being copied.
		const message = error instanceof Error ? error.message : String(error)
		Logger.error(`Could not copy the relay key to the clipboard: ${message}`)
		return { copied: false, keyMasked: maskRelayKey(key), error: message }
	}
	Logger.info("Relay key copied to the clipboard")
	return { copied: true, keyMasked: maskRelayKey(key), error: "" }
}
