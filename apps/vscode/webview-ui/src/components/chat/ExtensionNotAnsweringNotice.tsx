import { useExtensionNotAnswering } from "@/utils/extensionAnswers"

/** Says that the extension is not answering this chat, so a message sent from it was not delivered. */
export const ExtensionNotAnsweringNotice = () => {
	if (!useExtensionNotAnswering()) {
		return null
	}
	return (
		<div
			className="mx-3.5 mt-2 rounded-xs border border-error px-2 py-1 text-xs text-error"
			data-testid="extension-not-answering"
			role="alert">
			Cline Cubed has not answered this chat since you sent, so your message was most likely not delivered. This happens
			when VS Code's extension host has restarted. Your text is back in the box: reload the window (Developer: Reload
			Window), then send it again. This notice goes away if Cline Cubed answers.
		</div>
	)
}
