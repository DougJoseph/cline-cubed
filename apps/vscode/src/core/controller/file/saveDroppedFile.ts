import { isAttachableFileName } from "@shared/attachable-files"
import { SaveDroppedFileRequest, SaveDroppedFileResponse } from "@shared/proto/cline/file"
import { randomUUID } from "crypto"
import fs from "fs/promises"
import os from "os"
import * as path from "path"
import { Logger } from "@/shared/services/Logger"
import type { Controller } from ".."

/** Cline Cubed: the folder, under the system's temporary folder, that dropped files are saved in. */
export const DROPPED_FILES_FOLDER = "cline-cubed-dropped-files"

/**
 * Cline Cubed: saves a file dropped on the chat box, which arrives as its contents with no path, and
 * returns the path it was saved at, so the chat box can attach it as the attach button attaches a
 * file. Each drop gets a folder of its own, so two files of the same name never replace each other.
 * Only the kinds of file the attach button offers are saved.
 */
export async function saveDroppedFile(
	_controller: Controller,
	request: SaveDroppedFileRequest,
): Promise<SaveDroppedFileResponse> {
	const name = path.basename(request.name)
	if (!name || name === "." || name === ".." || !isAttachableFileName(name)) {
		return SaveDroppedFileResponse.create({ path: "", error: `${request.name} is not a kind of file that can be attached.` })
	}
	try {
		const folder = path.join(os.tmpdir(), DROPPED_FILES_FOLDER, randomUUID())
		await fs.mkdir(folder, { recursive: true, mode: 0o700 })
		const filePath = path.join(folder, name)
		await fs.writeFile(filePath, Buffer.from(request.base64, "base64"), { mode: 0o600 })
		return SaveDroppedFileResponse.create({ path: filePath, error: "" })
	} catch (error) {
		Logger.error(`Could not save the dropped file ${name}:`, error)
		return SaveDroppedFileResponse.create({ path: "", error: `${name} could not be saved for attaching.` })
	}
}
