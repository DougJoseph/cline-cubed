/**
 * Cline Cubed: how each turn of a chat ended, kept in the chat's own stored record so a reload draws
 * every turn as it was drawn live.
 *
 * Live, a turn that ends cleanly has its last reply drawn as a card (green "Completed" in Act, the
 * Plan card in Plan), and a turn that fails shows its error. Neither is in the stored messages: the
 * card is a relabel made when the turn ends, and the error is never stored at all. A chat rebuilt
 * from its stored messages could therefore give a card only to its final turn (judged by the chat's
 * stored status) and showed no error anywhere. So each turn's outcome is written to the session's
 * metadata, under `turnOutcomes`, when the turn ends, and the rebuild reads it back
 * (`sdkMessagesToClineMessages`).
 *
 * A turn is named by its number: its place among the chat's user messages that start a turn, counted
 * by `countUserTurns` in `message-translator.ts`, the same function the rebuild walks with, so the two
 * cannot count differently.
 */

export const TURN_OUTCOMES_KEY = "turnOutcomes"

/** The most entries kept per chat; the oldest go first. */
const MAX_ENTRIES = 500

export type TurnOutcomeEntry =
	| {
			/** The turn's number, from 1. */
			turn: number
			outcome: "completed"
			/** The mode the turn's card was drawn in. */
			mode: "act" | "plan"
	  }
	| {
			turn: number
			outcome: "failed"
			/** The error as the chat showed it: the text the error row parses (`reshapeErrorForWebview`). */
			error: string
			/** When the error was shown, in Unix milliseconds. */
			at: number
	  }

/** The entries stored on a chat, read leniently: anything not shaped like an entry is left out. */
export function readTurnOutcomes(stored: unknown): TurnOutcomeEntry[] {
	if (!Array.isArray(stored)) {
		return []
	}
	return stored.filter((entry): entry is TurnOutcomeEntry => {
		if (!entry || typeof entry !== "object") {
			return false
		}
		const e = entry as Record<string, unknown>
		if (typeof e.turn !== "number" || !Number.isInteger(e.turn) || e.turn < 1) {
			return false
		}
		if (e.outcome === "completed") {
			return e.mode === "act" || e.mode === "plan"
		}
		if (e.outcome === "failed") {
			return typeof e.error === "string" && e.error !== "" && typeof e.at === "number"
		}
		return false
	})
}

/** The stored entries with this turn's entry in place of any earlier one for the same turn, oldest
 *  first, keeping at most the newest `MAX_ENTRIES`. */
export function withTurnOutcome(stored: unknown, entry: TurnOutcomeEntry): TurnOutcomeEntry[] {
	const others = readTurnOutcomes(stored).filter((e) => e.turn !== entry.turn)
	return [...others, entry].sort((a, b) => a.turn - b.turn).slice(-MAX_ENTRIES)
}
