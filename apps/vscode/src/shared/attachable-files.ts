/**
 * Cline Cubed: the kinds of file, other than images, that can be attached to a message. The attach
 * button's file picker offers these, and a file dropped on the chat box with Shift held is attached
 * only if it is one of them.
 */
export const OTHER_ATTACHABLE_FILE_EXTENSIONS = ["xml", "json", "txt", "log", "md", "docx", "ipynb", "pdf", "xlsx", "csv"]

/** Whether a file of this name is one of the kinds above, judged by its extension. */
export function isAttachableFileName(name: string): boolean {
	const dot = name.lastIndexOf(".")
	if (dot < 0 || dot === name.length - 1) {
		return false
	}
	return OTHER_ATTACHABLE_FILE_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase())
}
