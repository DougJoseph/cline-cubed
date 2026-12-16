import { describe, expect, it, vi } from "vitest"
import { describeDrop } from "./describeDrop"

const file = (name: string, size: number, type: string, path?: string) => {
	const text = vi.fn()
	return { name, size, type, path, text, arrayBuffer: vi.fn(), stream: vi.fn() }
}

describe("describeDrop", () => {
	it("names the types and each file's name, size, type and path", () => {
		const notes = file("notes.txt", 12, "text/plain", "/Users/someone/notes.txt")
		const line = JSON.parse(describeDrop({ types: ["Files"], files: [notes] }))
		expect(line).toEqual({
			types: ["Files"],
			files: [{ name: "notes.txt", size: 12, type: "text/plain", path: "/Users/someone/notes.txt" }],
			uriList: null,
		})
	})

	it("gives a null path when the drop carries none", () => {
		const line = JSON.parse(describeDrop({ types: ["Files"], files: [file("a.txt", 3, "text/plain")] }))
		expect(line.files[0].path).toBeNull()
	})

	it("never reads a file's contents", () => {
		const notes = file("notes.txt", 12, "text/plain")
		describeDrop({ types: ["Files"], files: [notes] })
		expect(notes.text).not.toHaveBeenCalled()
		expect(notes.arrayBuffer).not.toHaveBeenCalled()
		expect(notes.stream).not.toHaveBeenCalled()
	})

	it("reads text/uri-list and no other data", () => {
		const getData = vi.fn((format: string) => (format === "text/uri-list" ? "file:///Users/someone/notes.txt" : "secret"))
		const line = JSON.parse(describeDrop({ types: ["text/uri-list", "text/plain"], files: [], getData }))
		expect(line.uriList).toBe("file:///Users/someone/notes.txt")
		expect(getData).toHaveBeenCalledTimes(1)
		expect(getData).toHaveBeenCalledWith("text/uri-list")
	})

	it("describes a drag with no file list, as a drag-enter has", () => {
		const line = JSON.parse(describeDrop({ types: ["Files"] }))
		expect(line).toEqual({ types: ["Files"], files: [], uriList: null })
	})
})
