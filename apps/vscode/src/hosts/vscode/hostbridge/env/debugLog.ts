import { Empty, StringRequest } from "@shared/proto/cline/common"
import * as vscode from "vscode"

// Cline Cubed: the channel is named for the fork. Settings → General → Debug logging, the README,
// and the in-chat bridge panel all send people to "Cline Cubed" in View → Output, so creating the
// channel as "Cline" left them looking for a channel that did not exist.
const CLINE_OUTPUT_CHANNEL = vscode.window.createOutputChannel("Cline Cubed")

// Cline Cubed: true once `disposeClineOutputChannel` has run. VS Code throws "Channel has been
// closed" on a write to a disposed channel, so `debugLog` writes only while this is false.
let channelDisposed = false

// Appends a log message to the Cline Cubed output channel while the channel is open.
export async function debugLog(request: StringRequest): Promise<Empty> {
	if (!channelDisposed) {
		CLINE_OUTPUT_CHANNEL.appendLine(request.value)
	}
	return Empty.create({})
}

// Returns the Cline Cubed output channel.
// Cline Cubed: the channel is deliberately NOT added to `context.subscriptions`. VS Code disposes
// everything in that list as soon as `deactivate` begins, without waiting for it to finish, so
// the lines `deactivate` itself logs while shutting down would be written to a closed channel.
// `deactivate` closes the channel itself, as its last step, with `disposeClineOutputChannel`.
export function registerClineOutputChannel(_context: vscode.ExtensionContext): vscode.OutputChannel {
	return CLINE_OUTPUT_CHANNEL
}

// Cline Cubed: closes the channel and records that it is closed, so `debugLog` stops writing to it.
// Called once, as the last step of `deactivate`.
export function disposeClineOutputChannel(): void {
	if (channelDisposed) {
		return
	}
	channelDisposed = true
	CLINE_OUTPUT_CHANNEL.dispose()
}
