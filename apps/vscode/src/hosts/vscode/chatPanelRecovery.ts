/**
 * Cline Cubed: chat tabs after the extension host restarts.
 *
 * When the extension host exits without shutting down (a crash), VS Code starts a new one in the same
 * window. The chat tabs stay on screen, but their webviews belonged to the host that is gone: VS Code
 * does not hand them to the new host, so they keep showing the old turn, and a message sent from one
 * reaches nothing. A window reload brings them back; this does the same for those tabs alone.
 *
 * - Each start records its process id and VS Code's window session id in the window's state. The
 *   window session id changes when the window reloads and stays the same when only the extension host
 *   restarts, so a start that finds the same window session, under another process that is gone,
 *   follows a host that ended while the window stayed open. Nothing is written at shutdown, which VS
 *   Code may cancel.
 * - The chats shown in editor tabs are recorded whenever the tabs change, so a new host knows which
 *   chats the old host's tabs held.
 * - After such a start, the chat tabs this host was not handed are closed and their chats reopened.
 *
 * A normal start, a window reload included, finds no id left behind and changes nothing.
 */

import * as vscode from "vscode"
import { Logger } from "@/shared/services/Logger"
import { chatPanelSessionIds, isChatPanelTab, openChatInEditorPanel, ownedChatPanelTitles } from "./chatEditorPanel"
import type { VscodeWebviewProvider } from "./VscodeWebviewProvider"

const HOST_KEY = "clineCubedExtensionHost"
const OPEN_CHATS_KEY = "clineCubedOpenChatPanels"
/** How long a restarted host waits for VS Code to hand it any chat tab before it takes the rest back. */
const SETTLE_MS = 1500

let state: vscode.Memento | undefined

/** What the previous extension host left: whether it ended while the window stayed open, and the chats its tabs showed. */
export interface PreviousHost {
	crashed: boolean
	pid?: number
	openChats: string[]
}

function processIsAlive(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch (error) {
		// EPERM: the process exists but belongs to someone else.
		return (error as NodeJS.ErrnoException).code === "EPERM"
	}
}

/**
 * Reads what the previous host left, then records this one. Call it before anything records the open
 * chats, or the list the previous host left is overwritten by this host's empty one.
 */
export function beginChatPanelRecovery(context: vscode.ExtensionContext): PreviousHost {
	state = context.workspaceState
	const left = state.get<{ pid?: number; session?: string }>(HOST_KEY)
	const openChats = state.get<string[]>(OPEN_CHATS_KEY) ?? []
	const pid = typeof left?.pid === "number" ? left.pid : undefined
	const session = vscode.env.sessionId
	const crashed =
		pid !== undefined &&
		typeof session === "string" &&
		left?.session === session &&
		pid !== process.pid &&
		!processIsAlive(pid)
	Logger.info(
		`[chat tabs] extension host process ${process.pid}, window session ${session}; the previous host: ` +
			(left ? `process ${pid}, window session ${left.session}` : "none recorded") +
			(crashed ? "; it ended while the window stayed open" : ""),
	)
	void state.update(HOST_KEY, { pid: process.pid, session })
	return { crashed, pid, openChats: Array.isArray(openChats) ? openChats.filter((id) => typeof id === "string") : [] }
}

/** Records the chats shown in editor tabs now. */
export function recordOpenChatPanels(): void {
	void state?.update(OPEN_CHATS_KEY, chatPanelSessionIds())
}

/**
 * After a start that follows a crash: closes the chat tabs this host was not handed, and reopens each
 * chat the previous host showed in a tab that is not open here.
 */
export async function reclaimChatPanels(
	context: { extensionUri: vscode.Uri },
	provider: VscodeWebviewProvider,
	previous: PreviousHost,
): Promise<void> {
	if (!previous.crashed) {
		return
	}
	await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))
	const owned = ownedChatPanelTitles()
	const orphaned: vscode.Tab[] = []
	for (const group of vscode.window.tabGroups.all) {
		for (const tab of group.tabs) {
			if (!isChatPanelTab(tab)) {
				continue
			}
			const at = owned.indexOf(tab.label)
			if (at !== -1) {
				owned.splice(at, 1)
			} else {
				orphaned.push(tab)
			}
		}
	}
	Logger.info(
		`[chat tabs] the previous extension host (process ${previous.pid}) ended while the window stayed open; ` +
			`${orphaned.length} chat tab(s) left from it are closed and ${previous.openChats.length} chat(s) reopened`,
	)
	if (orphaned.length > 0) {
		await vscode.window.tabGroups.close(orphaned, true).then(undefined, (error) => {
			Logger.error(`[chat tabs] could not close the chat tabs left by the previous extension host: ${String(error)}`)
		})
	}
	const openHere = new Set(chatPanelSessionIds())
	for (const sessionId of previous.openChats) {
		if (openHere.has(sessionId)) {
			continue
		}
		try {
			openChatInEditorPanel(context, provider, { taskId: sessionId })
		} catch (error) {
			Logger.error(`[chat tabs] could not reopen chat ${sessionId}: ${String(error)}`)
		}
	}
	recordOpenChatPanels()
}
