import type { ModelProfile } from "@shared/model-profiles"
import { Logger } from "@/shared/services/Logger"
import type { ChatProfileNames } from "./chat-profile-record"

export type ChatProfileMode = "plan" | "act"

const effortKey = (mode: ChatProfileMode): "planEffort" | "actEffort" => (mode === "plan" ? "planEffort" : "actEffort")

/** The names with `from` replaced by `to` in each mode; with no `to`, that mode and its effort are dropped. */
function withName(names: ChatProfileNames, from: string, to: string | undefined): ChatProfileNames {
	const next: ChatProfileNames = {}
	for (const mode of ["plan", "act"] as const) {
		const value = names[mode] === from ? to : names[mode]
		if (value) {
			next[mode] = value
			const effort = names[effortKey(mode)]
			if (effort) {
				next[effortKey(mode)] = effort
			}
		}
	}
	return next
}

/**
 * The saved profile `names` gives for `mode`, with the chat's own effort on it. A name no profile has
 * is looked for among the names profiles had before a rename.
 */
export function resolveChatProfile(
	profiles: ModelProfile[],
	names: ChatProfileNames,
	mode: ChatProfileMode,
): { profile?: ModelProfile; renamedTo?: string } {
	const name = names[mode]
	if (!name) {
		return {}
	}
	const exact = profiles.find((profile) => profile.name === name)
	const renamed = exact ? undefined : profiles.find((profile) => profile.previousNames?.includes(name))
	const found = exact ?? renamed
	if (!found) {
		return {}
	}
	const effort = names[effortKey(mode)]
	return {
		profile: effort ? { ...found, reasoningEffort: effort } : found,
		...(renamed ? { renamedTo: renamed.name } : {}),
	}
}

export interface ChatProfileStoreOptions {
	/** The saved profiles. */
	readProfiles: () => ModelProfile[]
	/** The names stored in a chat's record, if it has any. */
	readStored: (sessionId: string) => Promise<ChatProfileNames | undefined>
	/** Keeps a chat's names in its record. */
	writeStored: (sessionId: string, names: ChatProfileNames) => Promise<void>
	/** Called once when a chat's profile is found deleted and the chat falls back to the default. */
	onProfileGone?: (sessionId: string, mode: ChatProfileMode, name: string) => void
}

/**
 * Cline Cubed: each chat's own profiles: the one it runs on in Plan and the one it runs on in Act.
 *
 * A chat's names are held here by session id and kept in the chat's stored record. A chat with no name
 * for a mode follows the default, which is the shared setup Settings shows. Choosing a profile in a
 * chat changes that chat only; nothing here writes a shared setting.
 */
export class ChatProfileStore {
	private readonly names = new Map<string, ChatProfileNames>()

	constructor(private readonly options: ChatProfileStoreOptions) {}

	/** The chat's names as held; none for a chat not loaded yet, or when no chat is named. */
	get(sessionId: string | undefined): ChatProfileNames {
		const held = sessionId ? this.names.get(sessionId) : undefined
		return held ? { ...held } : {}
	}

	/** Brings a chat's stored names into memory, if none are held yet. */
	async load(sessionId: string): Promise<ChatProfileNames> {
		const held = this.names.get(sessionId)
		if (held) {
			return { ...held }
		}
		let stored: ChatProfileNames | undefined
		try {
			stored = await this.options.readStored(sessionId)
		} catch (error) {
			// UNGATED: the chat follows the default instead of its own profile.
			Logger.error(`[ChatProfileStore] Could not read the stored profiles of ${sessionId}:`, error)
		}
		// A choice made while the read was out wins over what was read.
		const raced = this.names.get(sessionId)
		if (raced) {
			return { ...raced }
		}
		const names = stored ?? {}
		this.names.set(sessionId, names)
		return { ...names }
	}

	/**
	 * The profile the chat runs on in `mode`, with the chat's own effort on it when it has one, or
	 * undefined when the chat follows the default. A name whose profile was renamed follows the
	 * rename. A name whose profile was deleted is dropped: the chat follows the default from then on,
	 * and `onProfileGone` is told once.
	 */
	profileFor(sessionId: string | undefined, mode: ChatProfileMode): ModelProfile | undefined {
		if (!sessionId) {
			return undefined
		}
		const held = this.names.get(sessionId)
		const name = held?.[mode]
		if (!held || !name) {
			return undefined
		}
		const found = resolveChatProfile(this.options.readProfiles(), held, mode)
		if (found.renamedTo) {
			this.put(sessionId, withName(held, name, found.renamedTo))
		} else if (!found.profile) {
			this.put(sessionId, withName(held, name, undefined))
			this.options.onProfileGone?.(sessionId, mode, name)
		}
		return found.profile
	}

	/**
	 * Sets the chat's profile for each of `modes`, and keeps it in the chat's record. The chat's own
	 * effort for those modes is dropped: the new profile's applies until the chat is given another.
	 */
	set(sessionId: string, modes: ChatProfileMode[], name: string): void {
		const next = { ...(this.names.get(sessionId) ?? {}) }
		for (const mode of modes) {
			next[mode] = name
			delete next[effortKey(mode)]
		}
		this.put(sessionId, next)
	}

	/** Sets the chat's own effort for each of `modes` that has a profile of the chat's own. */
	setEffort(sessionId: string, modes: ChatProfileMode[], effort: string): void {
		const next = { ...(this.names.get(sessionId) ?? {}) }
		for (const mode of modes) {
			if (next[mode]) {
				next[effortKey(mode)] = effort
			}
		}
		this.put(sessionId, next)
	}

	/** Holds a chat's names in memory only, without writing anything. */
	hold(sessionId: string, names: ChatProfileNames): void {
		this.names.set(sessionId, { ...names })
	}

	/** Writes the held names of a chat to its record, once the record exists. */
	persist(sessionId: string): void {
		const held = this.names.get(sessionId)
		if (!held || (!held.plan && !held.act)) {
			return
		}
		this.write(sessionId, held)
	}

	/** A chat that took a new id keeps its names under the new one. */
	rename(previousSessionId: string, newSessionId: string): void {
		const held = this.names.get(previousSessionId)
		if (held && !this.names.has(newSessionId)) {
			this.names.set(newSessionId, held)
		}
	}

	forget(sessionId: string): void {
		this.names.delete(sessionId)
	}

	/** The loaded chats that run on the named profile in either mode. */
	chatsOn(name: string): string[] {
		return [...this.names.entries()]
			.filter(([, names]) => names.plan === name || names.act === name)
			.map(([sessionId]) => sessionId)
	}

	private put(sessionId: string, names: ChatProfileNames): void {
		this.names.set(sessionId, names)
		this.write(sessionId, names)
	}

	private write(sessionId: string, names: ChatProfileNames): void {
		void this.options.writeStored(sessionId, names).catch((error) => {
			// UNGATED: the chat will follow the default after a reload instead of its own profile.
			Logger.error(`[ChatProfileStore] Could not keep the profiles of ${sessionId}:`, error)
		})
	}
}
