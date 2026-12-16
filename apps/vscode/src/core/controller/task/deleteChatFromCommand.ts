import { readRemoteSharedChatsGlobally } from "@cline/core"
import { Empty, KeyValuePair } from "@shared/proto/cline/common"
import { HostProvider } from "@/hosts/host-provider"
import { ShowMessageType } from "@/shared/proto/host/window"
import { Logger } from "@/shared/services/Logger"
import { Controller } from ".."
import { confirmAndDeleteChats } from "./deleteTasksWithIds"

/**
 * `/delete` typed in a chat. A deletion cannot be undone, so a chat that is running, or shared with
 * paired devices, is not deleted: a line in the chat says why and what to do first. Otherwise the
 * same question and the same delete as the trash button, asked once; the chat's panel is then on
 * the new-chat home, as "+" leaves it. Text typed after the command deletes nothing: a line in the
 * chat says to type the command on its own.
 */
export async function deleteChatFromCommand(controller: Controller, request: KeyValuePair): Promise<Empty> {
	const chatId = request.key?.trim() ?? ""
	const textAfter = request.value?.trim() ?? ""
	try {
		if (!chatId) {
			await HostProvider.window.showMessage({ type: ShowMessageType.INFORMATION, message: "There is no chat to delete." })
			return Empty.create()
		}
		if (textAfter) {
			controller.addChatNotice(chatId, "Type /delete on its own to delete this chat.")
			return Empty.create()
		}
		if (controller.isSessionRunning(chatId)) {
			controller.addChatNotice(chatId, "This chat is running. Stop it, then type /delete again.")
			return Empty.create()
		}
		if (readRemoteSharedChatsGlobally().includes(chatId)) {
			controller.addChatNotice(
				chatId,
				"This chat is shared with your devices. Stop sharing it with /remote-control, then type /delete again.",
			)
			return Empty.create()
		}
		await confirmAndDeleteChats(controller, [chatId])
		return Empty.create()
	} catch (error) {
		Logger.error(`/delete could not delete the chat ${chatId}:`, error)
		throw error
	}
}
