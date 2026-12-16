import { describe, expect, it, vi } from "vitest"
import { attachDroppedFiles, pickOtherFiles, UNSUPPORTED_DROP_TEXT } from "./attachDroppedFiles"

const dropped = (name: string, text: string, type = "text/plain") => ({
	name,
	type,
	arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
})

describe("pickOtherFiles", () => {
	it("keeps the files that are not images", () => {
		const files = [dropped("a.txt", "x"), dropped("b.png", "x", "image/png"), dropped("c.jpg", "x", "")]
		expect(pickOtherFiles(files).map((file) => file.name)).toEqual(["a.txt"])
	})
})

describe("attachDroppedFiles", () => {
	it("sends a dropped file's name and contents, and attaches the path the extension returns", async () => {
		const save = vi.fn(async (name: string) => ({ path: `/tmp/drop/${name}`, error: "" }))
		const result = await attachDroppedFiles([dropped("test.txt", "test")], 20, save)
		expect(save).toHaveBeenCalledWith("test.txt", btoa("test"))
		expect(result).toEqual({ paths: ["/tmp/drop/test.txt"], notices: [], unsupported: 0 })
	})

	it("counts a kind of file the attach button does not take, and saves nothing for it", async () => {
		const save = vi.fn(async () => ({ path: "/tmp/x", error: "" }))
		const result = await attachDroppedFiles([dropped("app.exe", "x", "")], 20, save)
		expect(save).not.toHaveBeenCalled()
		expect(result).toEqual({ paths: [], notices: [], unsupported: 1 })
	})

	it("attaches no more than the room left, and names each file past it", async () => {
		const save = vi.fn(async (name: string) => ({ path: `/tmp/drop/${name}`, error: "" }))
		const result = await attachDroppedFiles([dropped("a.txt", "a"), dropped("b.txt", "b")], 1, save)
		expect(result.paths).toEqual(["/tmp/drop/a.txt"])
		expect(result.notices).toEqual(["Couldn't attach b.txt: this message already has the maximum attachments."])
		expect(save).toHaveBeenCalledTimes(1)
	})

	it("names a file the extension could not save", async () => {
		const save = vi.fn(async () => ({ path: "", error: "notes.md could not be saved for attaching." }))
		const result = await attachDroppedFiles([dropped("notes.md", "n")], 20, save)
		expect(result.paths).toEqual([])
		expect(result.notices).toEqual(["Couldn't attach notes.md: notes.md could not be saved for attaching."])
	})

	it("names the kinds of file that can be attached in its message", () => {
		expect(UNSUPPORTED_DROP_TEXT).toBe(
			"Only images and xml, json, txt, log, md, docx, ipynb, pdf, xlsx, csv files can be attached",
		)
	})
})
