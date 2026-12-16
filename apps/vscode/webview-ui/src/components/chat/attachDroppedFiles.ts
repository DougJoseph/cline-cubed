import { isAttachableFileName, OTHER_ATTACHABLE_FILE_EXTENSIONS } from "@shared/attachable-files"
import { hasImageExtension } from "@shared/image-format"

/**
 * Cline Cubed: attaching files, other than images, that were dropped on the chat box with Shift held.
 * A drop gives the chat box each file's name and contents but not its path, so each file is sent to
 * the extension, which saves it and returns the path to attach, as the attach button attaches a file.
 */

export type SaveDroppedFile = (name: string, base64: string) => Promise<{ path: string; error: string }>

export type DroppedFile = { name: string; type: string; arrayBuffer: () => Promise<ArrayBuffer> }

/** The files in a drop that are not images. */
export function pickOtherFiles<T extends { name: string; type: string }>(files: T[]): T[] {
	return files.filter((file) => !file.type.startsWith("image/") && !hasImageExtension(file.name))
}

/** The text shown when a dropped file is not a kind that can be attached. */
export const UNSUPPORTED_DROP_TEXT = `Only images and ${OTHER_ATTACHABLE_FILE_EXTENSIONS.join(", ")} files can be attached`

function toBase64(bytes: Uint8Array): string {
	let binary = ""
	const chunk = 0x8000
	for (let i = 0; i < bytes.length; i += chunk) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
	}
	return btoa(binary)
}

/**
 * Saves each attachable file and returns the paths to attach, up to `room` of them. A file of a kind
 * that cannot be attached is counted in `unsupported`; a file past the limit, or one that could not be
 * saved, gets a notice naming it.
 */
export async function attachDroppedFiles(
	files: DroppedFile[],
	room: number,
	save: SaveDroppedFile,
): Promise<{ paths: string[]; notices: string[]; unsupported: number }> {
	const paths: string[] = []
	const notices: string[] = []
	let unsupported = 0
	for (const file of files) {
		if (!isAttachableFileName(file.name)) {
			unsupported++
			continue
		}
		if (paths.length >= room) {
			notices.push(`Couldn't attach ${file.name}: this message already has the maximum attachments.`)
			continue
		}
		try {
			const result = await save(file.name, toBase64(new Uint8Array(await file.arrayBuffer())))
			if (result.path) {
				paths.push(result.path)
			} else {
				notices.push(`Couldn't attach ${file.name}: ${result.error || "it could not be saved."}`)
			}
		} catch (error) {
			console.error(`Could not attach the dropped file ${file.name}:`, error)
			notices.push(`Couldn't attach ${file.name}: it could not be read.`)
		}
	}
	return { paths, notices, unsupported }
}
