/**
 * Utility functions for handling markdown conversions and cleanup
 */

import rehypeParse from "rehype-parse"
import rehypeRemark from "rehype-remark"
import remarkStringify from "remark-stringify"
import { unified } from "unified"

/**
 * Clean up markdown escape characters
 */
function cleanupMarkdownEscapes(markdown: string): string {
	return (
		markdown
			// Handle underscores and asterisks (single or multiple)
			.replace(/\\([_*]+)/g, "$1")

			// Handle angle brackets (for generics and XML)
			.replace(/\\([<>])/g, "$1")

			// Handle backticks (for code)
			.replace(/\\(`)/g, "$1")

			// Handle other common markdown special characters
			.replace(/\\([[\]()#.!])/g, "$1")

			// Fix multiple consecutive backslashes
			.replace(/\\{2,}([_*`<>[\]()#.!])/g, "$1")
	)
}

/**
 * Convert HTML to Markdown. Synchronous, so a copy handler can use the result while the copy event is
 * still open.
 */
export function convertHtmlToMarkdown(html: string): string {
	// Process the HTML to Markdown
	const result = unified()
		.use(rehypeParse as any, { fragment: true }) // Parse HTML fragments
		.use(rehypeRemark as any) // Convert HTML to Markdown AST
		.use(remarkStringify as any, {
			// Convert Markdown AST to text
			bullet: "-", // Use - for unordered lists
			emphasis: "*", // Use * for emphasis
			strong: "_", // Use _ for strong
			listItemIndent: "one", // Use one space for list indentation
			rule: "-", // Use - for horizontal rules
			ruleSpaces: false, // No spaces in horizontal rules
			fences: true,
			escape: false,
			entities: false,
		})
		.processSync(html)

	const md = String(result)
	// Apply comprehensive cleanup of escape characters
	return cleanupMarkdownEscapes(md)
}

/**
 * The alt text the chat gives an attached image's thumbnail (`Thumbnails.tsx`). It names no content,
 * so a copied mention leaves it out.
 */
const THUMBNAIL_ALT = /^Thumbnail image-\d+$/

/**
 * Replace every image in a copied selection with a text mention: `[Image N]`, or `[Image N: <alt>]`
 * when the image has a description. An image's source can be the whole picture as base64 text, so
 * copying it would put megabytes of text on the clipboard.
 */
function replaceImagesWithMentions(root: HTMLElement): void {
	const images = Array.from(root.querySelectorAll("img"))
	images.forEach((image, index) => {
		const alt = (image.getAttribute("alt") ?? "").trim()
		const described = alt !== "" && !THUMBNAIL_ALT.test(alt)
		const mention = described ? `[Image ${index + 1}: ${alt}]` : `[Image ${index + 1}]`
		image.replaceWith(document.createTextNode(mention))
	})
}

/**
 * Remove what is on screen but not part of the conversation: elements marked `data-copy-skip`, such as the
 * context bar, and icons, whose empty `<i>` the conversion would write as a line of asterisks.
 */
function removeNonConversation(root: HTMLElement): void {
	for (const element of root.querySelectorAll("[data-copy-skip], i:empty")) {
		element.remove()
	}
}

/**
 * Marks an element whose text the user typed. Its newline characters are its line breaks, shown as lines
 * by CSS alone.
 */
const KEEP_LINES = "[data-keep-lines]"

/** Stands in for a line break during the conversion. A private-use character, so no typed text holds it. */
const LINE_BREAK = "\uE000"

/** Swap the line breaks of the user's own text for `LINE_BREAK`: in HTML a newline counts as a space. */
function holdLineBreaks(root: HTMLElement): void {
	for (const element of root.querySelectorAll(KEEP_LINES)) {
		const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
		while (walker.nextNode()) {
			const text = walker.currentNode as Text
			text.data = text.data.replace(/\r\n?|\n/g, LINE_BREAK)
		}
	}
}

/**
 * Convert a copied selection of the chat to the Markdown put on the clipboard. Images become text
 * mentions (`replaceImagesWithMentions`), and the user's own messages keep their lines.
 */
export function copiedSelectionToMarkdown(fragment: DocumentFragment): string {
	const div = document.createElement("div")
	div.appendChild(fragment)
	removeNonConversation(div)
	replaceImagesWithMentions(div)
	holdLineBreaks(div)
	return convertHtmlToMarkdown(div.innerHTML).replaceAll(LINE_BREAK, "\n")
}
