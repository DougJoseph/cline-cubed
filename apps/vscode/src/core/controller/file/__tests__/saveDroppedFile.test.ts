import { afterEach, describe, it } from "bun:test"
import type { Controller } from "@core/controller"
import { isAttachableFileName } from "@shared/attachable-files"
import { SaveDroppedFileRequest } from "@shared/proto/cline/file"
import { expect } from "chai"
import fs from "fs/promises"
import os from "os"
import * as path from "path"
import { DROPPED_FILES_FOLDER, saveDroppedFile } from "../saveDroppedFile"

const controller = {} as Controller
const saved: string[] = []

afterEach(async () => {
	for (const filePath of saved.splice(0)) {
		await fs.rm(path.dirname(filePath), { recursive: true, force: true })
	}
})

describe("saveDroppedFile", () => {
	it("saves the contents under the file's name in a folder of its own and returns the path", async () => {
		const response = await saveDroppedFile(
			controller,
			SaveDroppedFileRequest.create({ name: "test.txt", base64: Buffer.from("test").toString("base64") }),
		)
		saved.push(response.path)
		expect(response.error).to.equal("")
		expect(path.basename(response.path)).to.equal("test.txt")
		expect(path.dirname(path.dirname(response.path))).to.equal(path.join(os.tmpdir(), DROPPED_FILES_FOLDER))
		expect(await fs.readFile(response.path, "utf8")).to.equal("test")
	})

	it("gives two files of the same name two paths", async () => {
		const request = SaveDroppedFileRequest.create({ name: "same.md", base64: Buffer.from("x").toString("base64") })
		const first = await saveDroppedFile(controller, request)
		const second = await saveDroppedFile(controller, request)
		saved.push(first.path, second.path)
		expect(first.path).to.not.equal(second.path)
	})

	it("keeps only the file's own name, never a folder in front of it", async () => {
		const response = await saveDroppedFile(
			controller,
			SaveDroppedFileRequest.create({ name: "../../escape.txt", base64: Buffer.from("x").toString("base64") }),
		)
		saved.push(response.path)
		expect(path.basename(response.path)).to.equal("escape.txt")
		expect(response.path.startsWith(path.join(os.tmpdir(), DROPPED_FILES_FOLDER))).to.equal(true)
	})

	it("refuses a kind of file the attach button does not take, and writes nothing", async () => {
		const response = await saveDroppedFile(
			controller,
			SaveDroppedFileRequest.create({ name: "app.exe", base64: Buffer.from("x").toString("base64") }),
		)
		expect(response.path).to.equal("")
		expect(response.error).to.equal("app.exe is not a kind of file that can be attached.")
	})
})

describe("isAttachableFileName", () => {
	it("accepts the attach button's kinds, in either case, and nothing else", () => {
		expect(isAttachableFileName("notes.TXT")).to.equal(true)
		expect(isAttachableFileName("data.csv")).to.equal(true)
		expect(isAttachableFileName("photo.png")).to.equal(false)
		expect(isAttachableFileName("README")).to.equal(false)
		expect(isAttachableFileName("trailing.")).to.equal(false)
	})
})
