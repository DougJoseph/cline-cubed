import { Empty, KeyValuePair } from "@shared/proto/cline/common"
import { HostProvider } from "@/hosts/host-provider"
import { ShowMessageType } from "@/shared/proto/host/window"
import { Logger } from "@/shared/services/Logger"
import { Controller } from ".."

/** The line `/notify` or `/notifications` leaves after switching "Notify me", for this computer's system. */
export function notifyCommandLine(on: boolean, platform: NodeJS.Platform): string {
	if (!on) {
		return "Notify me is off for every chat. Turn it on with /notify, the bell in the mode button, or Settings → General."
	}
	const macOS =
		platform === "darwin"
			? " On macOS the notifications come from Script Editor, and show only while Script Editor is allowed in System Settings → Notifications."
			: ""
	return `Notify me is on for every chat.${macOS} Turn it off with /notify, the bell in the mode button, or Settings → General.`
}

/** The line for `/notify` or `/notifications` with text typed after it. */
export const NOTIFY_ON_ITS_OWN = "Type /notify on its own to turn Notify me on or off."

/**
 * `/notify` or `/notifications` typed in a chat: switches "Notify me", one setting for every chat, and
 * says in the chat what it is now. With no chat open the same words show as VS Code's own message.
 * Text typed after the command switches nothing: a line says to type the command on its own.
 */
export async function toggleNotifyFromCommand(controller: Controller, request: KeyValuePair): Promise<Empty> {
	const chatId = request.key?.trim() ?? ""
	const textAfter = request.value?.trim() ?? ""
	const say = async (text: string) => {
		if (chatId) {
			controller.addChatNotice(chatId, text)
		} else {
			await HostProvider.window.showMessage({ type: ShowMessageType.INFORMATION, message: text })
		}
	}
	try {
		if (textAfter) {
			await say(NOTIFY_ON_ITS_OWN)
			return Empty.create()
		}
		const stored = controller.stateManager.getGlobalSettingsKey("autoApprovalSettings")
		const on = stored.enableNotifications !== true
		controller.stateManager.setGlobalState("autoApprovalSettings", {
			...stored,
			version: (stored.version ?? 1) + 1,
			enableNotifications: on,
		})
		await controller.postStateToWebview()
		await say(notifyCommandLine(on, process.platform))
		return Empty.create()
	} catch (error) {
		Logger.error("/notify could not switch Notify me:", error)
		throw error
	}
}
