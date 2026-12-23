import * as vscode from "vscode"
import { getActiveChatSurface, setActiveChatSurface } from "@/core/controller/chat-surfaces"

/** True while a chat has the focus. The hotkeys that act on a chat are limited to it in the manifest. */
const CHAT_FOCUSED = "cline.chatFocused"

/** A chat reports that the person is now in it. */
export function chatSurfaceFocused(surfaceId: string): void {
	setActiveChatSurface(surfaceId)
	void vscode.commands.executeCommand("setContext", CHAT_FOCUSED, true)
}

/**
 * A chat reports that it lost the focus. When the person went straight to another chat, that chat may have
 * reported first, and it still has the focus.
 */
export function chatSurfaceBlurred(surfaceId: string): void {
	if (getActiveChatSurface() === surfaceId) {
		void vscode.commands.executeCommand("setContext", CHAT_FOCUSED, false)
	}
}
