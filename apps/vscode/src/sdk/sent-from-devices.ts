import type { ClineMessage } from "@shared/ExtensionMessage"

/**
 * Cline Cubed: which paired device sent each Remote Control message, kept in the chat's own stored
 * record so it survives a reload.
 *
 * A message from a paired device is marked with the device's name as it passes through the chat
 * (`SdkMessageCoordinator.markSentFrom`), but that mark lives only in memory: a chat rebuilt from its
 * stored messages has no device on any row. So the device is also written to the session's metadata,
 * under `sentFromDevices`, with the message's text and the time it arrived. When the chat is rebuilt,
 * each user message gets the device of the stored entry with the same text whose time is nearest its
 * own stored time, within a minute. The stored time is not known when the message arrives (the SDK
 * writes it moments later), which is why the arrival time and the text are kept together.
 */

export const SENT_FROM_DEVICES_KEY = "sentFromDevices"

/** How far apart a message's arrival and its stored time may be and still be the same message. */
const SAME_MESSAGE_MS = 60_000

/** The most entries kept per chat; the oldest go first. */
const MAX_ENTRIES = 500

export interface SentFromEntry {
	/** The message's text, trimmed, as it was handed to the chat. */
	text: string
	/** When the message arrived from the device, in Unix milliseconds. */
	at: number
	/** The paired device's name. */
	device: string
}

/** The entries stored on a chat, read leniently: anything not shaped like an entry is left out. */
export function readSentFromEntries(stored: unknown): SentFromEntry[] {
	if (!Array.isArray(stored)) {
		return []
	}
	return stored.filter(
		(entry): entry is SentFromEntry =>
			!!entry &&
			typeof entry === "object" &&
			typeof (entry as SentFromEntry).text === "string" &&
			typeof (entry as SentFromEntry).at === "number" &&
			typeof (entry as SentFromEntry).device === "string" &&
			(entry as SentFromEntry).device !== "",
	)
}

/** The stored entries with one more added at the end, keeping at most the newest `MAX_ENTRIES`. */
export function withSentFromEntry(stored: unknown, entry: SentFromEntry): SentFromEntry[] {
	return [...readSentFromEntries(stored), entry].slice(-MAX_ENTRIES)
}

/**
 * Puts the stored devices back on a rebuilt chat's user messages, in place. A row is matched to the
 * stored entry with the same text whose arrival time is nearest the row's stored time, within a
 * minute; each entry is used once. A row that already names a device, or that no entry matches (a
 * message typed in VS Code), is left as it is.
 */
export function applyStoredSentFrom(messages: ClineMessage[], stored: unknown): ClineMessage[] {
	const entries = readSentFromEntries(stored)
	if (entries.length === 0) {
		return messages
	}
	const used = new Set<number>()
	for (const message of messages) {
		if (message.type !== "say" || message.say !== "user_feedback" || message.sentFrom || message.createdAt === undefined) {
			continue
		}
		const text = (message.text ?? "").trim()
		let best = -1
		let bestGap = SAME_MESSAGE_MS + 1
		entries.forEach((entry, index) => {
			if (used.has(index) || entry.text !== text) {
				return
			}
			const gap = Math.abs(entry.at - (message.createdAt as number))
			if (gap <= SAME_MESSAGE_MS && gap < bestGap) {
				best = index
				bestGap = gap
			}
		})
		if (best !== -1) {
			used.add(best)
			message.sentFrom = entries[best].device
		}
	}
	return messages
}
