import type { RelaySettings } from "@cline/core"
import type { RelaySettings as ProtoRelaySettings } from "@shared/proto/cline/remote_control"
import { type ComputerIdentity, detectedComputerNow } from "./computerIdentity"

/** Only the tail of the credential is ever shown, and only so a person can tell which key is in force. */
export function maskRelayKey(key: string): string {
	if (!key) {
		return ""
	}
	return `••••${key.slice(-4)}`
}

/**
 * The relay settings as the webview is allowed to see them. The credential itself is not part of the
 * result — a masked tail and a presence flag carry everything the interface needs, and the value stays
 * in the host's settings file.
 */
export function describeRelaySettings(
	settings: RelaySettings,
	computer: ComputerIdentity = detectedComputerNow(),
): ProtoRelaySettings {
	return {
		url: settings.url,
		hasKey: settings.key.length > 0,
		keyMasked: maskRelayKey(settings.key),
		pollIntervalMs: settings.pollIntervalMs,
		autoUpdate: settings.autoUpdate,
		computerName: settings.computerName,
		computerIcon: settings.computerIcon,
		computerNameDetected: computer.name,
		computerKindDetected: computer.kind,
		error: "",
		// Only a save asks the address anything, so a plain read of the settings has nothing to report.
		note: "",
	}
}
