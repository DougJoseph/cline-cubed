/**
 * Cline Cubed: a chat's own profiles, by name: the profile it runs on in Plan and the one it runs on
 * in Act, each with the effort the chat itself was given for it, if any. Kept in the chat's stored
 * record under `chatProfiles`, so the chat keeps them after a reload and when it is reopened from
 * history. A mode with no name follows the default: the shared setup.
 */
export const CHAT_PROFILES_KEY = "chatProfiles"

/** A chat's Plan and Act profile names, and its own effort for each; with no effort, the profile's applies. */
export interface ChatProfileNames {
	plan?: string
	act?: string
	planEffort?: string
	actEffort?: string
}

/** The names stored on a chat, read leniently: anything not a non-empty string reads as none. */
export function readChatProfilesRecord(value: unknown): ChatProfileNames | undefined {
	if (!value || typeof value !== "object") {
		return undefined
	}
	const record = value as Record<string, unknown>
	const names: ChatProfileNames = {}
	for (const key of ["plan", "act", "planEffort", "actEffort"] as const) {
		const stored = record[key]
		if (typeof stored === "string" && stored.trim()) {
			names[key] = stored
		}
	}
	// An effort belongs to the chat's own profile: without a name it means nothing.
	if (!names.plan) delete names.planEffort
	if (!names.act) delete names.actEffort
	return names
}

/** The value written to the chat's record. Anything not set is written as null, so it replaces a stored one. */
export function chatProfilesRecordValue(names: ChatProfileNames): Record<keyof ChatProfileNames, string | null> {
	return {
		plan: names.plan ?? null,
		act: names.act ?? null,
		planEffort: names.planEffort ?? null,
		actEffort: names.actEffort ?? null,
	}
}
