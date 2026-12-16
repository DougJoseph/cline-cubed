/**
 * Cline Cubed: a one-line description of what a drag or a drop carries, for the debug log. It names
 * the data types, the file list's names, sizes and types, and each file's path where the drop gives
 * one. It never reads a file's contents, and of the data itself it reads only `text/uri-list`, which
 * is a list of addresses.
 */

type DropFile = { name: string; size: number; type: string; path?: unknown }

export type DropLike = {
	types: readonly string[]
	files?: ArrayLike<DropFile> | null
	getData?: (format: string) => string
}

const URI_LIST_LIMIT = 500

export function describeDrop(data: DropLike): string {
	const types = Array.from(data.types ?? [])
	const files = Array.from(data.files ?? []).map((file) => ({
		name: file.name,
		size: file.size,
		type: file.type,
		path: typeof file.path === "string" && file.path !== "" ? file.path : null,
	}))
	let uriList: string | null = null
	if (types.includes("text/uri-list") && data.getData) {
		try {
			uriList = data.getData("text/uri-list").slice(0, URI_LIST_LIMIT)
		} catch {
			uriList = null
		}
	}
	return JSON.stringify({ types, files, uriList })
}
