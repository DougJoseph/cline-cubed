import type { OpenaiReasoningEffort } from "@shared/storage/types"
import { useSyncExternalStore } from "react"

/**
 * Cline Cubed: the profile chosen in a panel that has no chat yet. Nothing is written for it: it is
 * held for this panel, shown on the profile button, and given to the chat that the panel's first
 * message starts. Each panel is its own page, so one panel's choice never reaches another.
 */
export interface HeldChatProfile {
	name: string
	modelId: string
	/** The effort the new chat starts with: the profile's, or the one picked in this panel since. */
	effort?: OpenaiReasoningEffort
	/** The levels the profile's model takes; absent when it takes no effort. */
	effortLevels?: OpenaiReasoningEffort[]
	/** Whether the profile's model sees images, so the panel allows attaching pictures before the chat starts. */
	supportsImages: boolean
}

let held: HeldChatProfile | undefined
const listeners = new Set<() => void>()

export function getHeldChatProfile(): HeldChatProfile | undefined {
	return held
}

export function setHeldChatProfile(next: HeldChatProfile | undefined): void {
	held = next
	for (const listener of listeners) {
		listener()
	}
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

export function useHeldChatProfile(): HeldChatProfile | undefined {
	return useSyncExternalStore(subscribe, getHeldChatProfile, getHeldChatProfile)
}
