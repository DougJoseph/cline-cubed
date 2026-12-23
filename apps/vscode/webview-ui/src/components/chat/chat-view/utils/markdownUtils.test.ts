import { describe, expect, it } from "vitest"
import { copiedSelectionToMarkdown } from "./markdownUtils"

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"

function fragmentOf(html: string): DocumentFragment {
	const template = document.createElement("template")
	template.innerHTML = html
	return template.content
}

describe("copiedSelectionToMarkdown", () => {
	it("puts a text mention of an attached image on the clipboard, not its base64", () => {
		const md = copiedSelectionToMarkdown(
			fragmentOf(`<p>Here is the DHCP page.</p><div><img alt="Thumbnail image-1" src="${PNG}"></div>`),
		)
		expect(md).not.toContain("data:")
		expect(md).not.toContain("base64")
		expect(md).toContain("Here is the DHCP page.")
		expect(md).toContain("[Image 1]")
	})

	it("numbers the images across several posts in the order they appear", () => {
		const md = copiedSelectionToMarkdown(
			fragmentOf(
				`<div><p>First post</p><img alt="Thumbnail image-1" src="${PNG}"></div>` +
					`<div><p>Second post</p><img alt="Thumbnail image-1" src="${PNG}"><img alt="" src="${PNG}"></div>`,
			),
		)
		expect(md).not.toContain("data:")
		expect(md.indexOf("First post")).toBeLessThan(md.indexOf("[Image 1]"))
		expect(md.indexOf("[Image 1]")).toBeLessThan(md.indexOf("Second post"))
		expect(md.indexOf("Second post")).toBeLessThan(md.indexOf("[Image 2]"))
		expect(md.indexOf("[Image 2]")).toBeLessThan(md.indexOf("[Image 3]"))
	})

	it("keeps an image's description when it has a real one", () => {
		const md = copiedSelectionToMarkdown(fragmentOf(`<p>Look:</p><img alt="Browser screenshot" src="${PNG}">`))
		expect(md).toContain("[Image 1: Browser screenshot]")
		expect(md).not.toContain("data:")
	})

	it("mentions an image from a web address without copying the address", () => {
		const md = copiedSelectionToMarkdown(
			fragmentOf(`<img alt="Image from example.com" src="https://example.com/picture.png">`),
		)
		expect(md).toContain("[Image 1: Image from example.com]")
		expect(md).not.toContain("https://example.com/picture.png")
	})

	it("copies a selection with no images as before", () => {
		const md = copiedSelectionToMarkdown(fragmentOf(`<p>Plain <strong>text</strong> only.</p>`))
		expect(md.trim()).toBe("Plain __text__ only.")
	})

	const LINES = "Two things:\n\n1. fix the login page\n2. test it\n\nThanks"
	const label = (speaker: string) => `<div class="msg-time-label"><span>${speaker}: </span>5:23 PM</div>`

	it("keeps the lines and the empty lines of a message the user typed", () => {
		const md = copiedSelectionToMarkdown(
			fragmentOf(
				`<div>${label("User")}<span data-keep-lines>${LINES}</span></div>` +
					`<div>${label("AI")}<div><p>Done.</p></div></div>`,
			),
		)
		expect(md.trim()).toBe(`User: 5:23 PM\n\n${LINES}\n\nAI: 5:23 PM\n\nDone.`)
	})

	it("keeps the lines when the copy starts partway through the user's message", () => {
		const post = document.createElement("div")
		post.innerHTML = `<div><span data-keep-lines>${LINES}</span></div><div>${label("AI")}<p>Done.</p></div>`
		const range = document.createRange()
		range.setStart(post.querySelector("span")!.firstChild!, LINES.indexOf("fix"))
		range.setEnd(post, post.childNodes.length)
		const md = copiedSelectionToMarkdown(range.cloneContents())
		expect(md.trim()).toBe("fix the login page\n2. test it\n\nThanks\n\nAI: 5:23 PM\n\nDone.")
	})

	it("keeps the lines around a highlighted mention, and Windows line endings as one break each", () => {
		const span = document.createElement("span")
		span.setAttribute("data-keep-lines", "")
		span.append("See\r\n", Object.assign(document.createElement("span"), { textContent: "@/notes.md" }), "\nand reply")
		const fragment = document.createDocumentFragment()
		fragment.append(span)
		expect(copiedSelectionToMarkdown(fragment).trim()).toBe("See\n@/notes.md\nand reply")
	})

	it("leaves no stray asterisks where a post has an icon", () => {
		const md = copiedSelectionToMarkdown(
			fragmentOf(
				`<div><p>Done.</p></div><div><button><i class="codicon codicon-edit"></i></button><p>Next, <i>please</i>.</p></div>`,
			),
		)
		expect(md.trim()).toBe("Done.\n\nNext, *please*.")
	})

	it("leaves out what is marked as not part of the conversation", () => {
		const md = copiedSelectionToMarkdown(
			fragmentOf(`<div><p>First post</p><div data-copy-skip><span>7</span><span>128.0k</span></div></div><p>Done.</p>`),
		)
		expect(md.trim()).toBe("First post\n\nDone.")
	})
})
