/**
 * Cline Cubed: the name a forked chat is given.
 *
 * A fork is named after the chat it was forked from, with "(forked N)" after the name, so the two
 * can be told apart wherever chats are listed. A fork of a fork does not stack a second marker: it
 * takes the next number not yet used for that name.
 */

const FORK_MARKER = / \(forked (\d+)\)$/
const NAME_FROM_MESSAGE_LIMIT = 60

/** A chat's name without its fork marker, if it has one. */
export function forkBaseName(name: string): string {
	return name.trim().replace(FORK_MARKER, "").trim()
}

/** The name for a new fork of the chat called `sourceName`, given the names chats already have. */
export function nextForkName(sourceName: string, existingNames: Iterable<string | undefined>): string {
	const base = forkBaseName(sourceName)
	let highest = 0
	for (const existing of existingNames) {
		const name = existing?.trim()
		if (!name) {
			continue
		}
		const marker = FORK_MARKER.exec(name)
		if (marker && forkBaseName(name) === base) {
			highest = Math.max(highest, Number(marker[1]))
		}
	}
	return `${base} (forked ${highest + 1})`
}

/** A name for a chat that has none of its own: its first message as one line, kept short. */
export function nameFromFirstMessage(text: string): string {
	const oneLine = text.replace(/\s+/g, " ").trim()
	if (oneLine.length <= NAME_FROM_MESSAGE_LIMIT) {
		return oneLine
	}
	return `${oneLine.slice(0, NAME_FROM_MESSAGE_LIMIT - 1).trimEnd()}…`
}
