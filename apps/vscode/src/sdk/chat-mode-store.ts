import type { AutoApprovalSettings } from "@shared/AutoApprovalSettings"
import { autoApprovalWithModeActions, type ChatModeState, modeActionsFrom } from "@shared/chat-modes"
import type { Mode } from "@shared/storage/types"
import { Logger } from "@/shared/services/Logger"

/** What the store reads and writes of the stored settings. */
export interface ChatModeSettings {
	getGlobalSettingsKey(key: "mode"): Mode
	getGlobalSettingsKey(key: "autoApprovalSettings"): AutoApprovalSettings
	setGlobalState(key: "mode", value: Mode): void
	setGlobalState(key: "autoApprovalSettings", value: AutoApprovalSettings): void
}

export interface ChatModeStoreOptions {
	settings: ChatModeSettings
	/** The mode stored in a chat's record, if it has one. */
	readStored: (sessionId: string) => Promise<ChatModeState | undefined>
	/** Keeps a chat's mode in its record. */
	writeStored: (sessionId: string, state: ChatModeState) => Promise<void>
}

/**
 * Cline Cubed: each chat's own mode — Plan or Act, and its five auto-approve options.
 *
 * A chat's mode is held here by session id and kept in the chat's stored record. The stored `mode`
 * and `autoApprovalSettings` settings are the mode a NEW chat starts with: every change made in any
 * chat writes them too, so a new chat starts with the mode most recently chosen. A chat with no mode
 * of its own (made before chats had one) starts with them as well.
 */
export class ChatModeStore {
	private readonly modes = new Map<string, ChatModeState>()

	constructor(private readonly options: ChatModeStoreOptions) {}

	/** The mode a new chat starts with. */
	defaultState(): ChatModeState {
		const settings = this.options.settings
		return {
			mode: settings.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act",
			actions: modeActionsFrom(settings.getGlobalSettingsKey("autoApprovalSettings")?.actions),
		}
	}

	/** The chat's mode; the new-chat mode for a chat that has none yet, or when no chat is named. */
	get(sessionId: string | undefined): ChatModeState {
		const own = sessionId ? this.modes.get(sessionId) : undefined
		return own ? { mode: own.mode, actions: { ...own.actions } } : this.defaultState()
	}

	/** Plan or Act for the chat. */
	getMode(sessionId: string | undefined): "plan" | "act" {
		return this.get(sessionId).mode
	}

	/** The stored auto-approval settings with the chat's own five options in them. */
	autoApprovalFor(sessionId: string | undefined): AutoApprovalSettings {
		const stored = this.options.settings.getGlobalSettingsKey("autoApprovalSettings")
		return { ...stored, actions: { ...stored.actions, ...this.get(sessionId).actions } }
	}

	has(sessionId: string): boolean {
		return this.modes.has(sessionId)
	}

	/**
	 * Brings a chat's stored mode into memory, if it has one and none is held yet. A chat with no
	 * stored mode is given the new-chat mode, held from now on, so a later change to the new-chat
	 * mode made in another chat does not change this one.
	 */
	async load(sessionId: string): Promise<ChatModeState> {
		const held = this.modes.get(sessionId)
		if (held) {
			return { mode: held.mode, actions: { ...held.actions } }
		}
		let stored: ChatModeState | undefined
		try {
			stored = await this.options.readStored(sessionId)
		} catch (error) {
			// UNGATED: the chat opens in the new-chat mode instead of its own.
			Logger.error(`[ChatModeStore] Could not read the stored mode of ${sessionId}:`, error)
		}
		// A change made while the read was out wins over what was read.
		const raced = this.modes.get(sessionId)
		if (raced) {
			return { mode: raced.mode, actions: { ...raced.actions } }
		}
		const state = stored ?? this.defaultState()
		this.modes.set(sessionId, state)
		return { mode: state.mode, actions: { ...state.actions } }
	}

	/**
	 * Sets a chat's mode, keeps it in the chat's record, and makes it the mode a new chat starts with.
	 * With no chat named, only the new-chat mode is set.
	 */
	set(sessionId: string | undefined, state: ChatModeState): void {
		if (sessionId) {
			this.modes.set(sessionId, { mode: state.mode, actions: { ...state.actions } })
			void this.options.writeStored(sessionId, state).catch((error) => {
				// UNGATED: the chat will open in the new-chat mode after a reload instead of its own.
				Logger.error(`[ChatModeStore] Could not keep the mode of ${sessionId}:`, error)
			})
		}
		this.setDefault(state)
	}

	/** Holds a chat's mode in memory only, as it was read or built, without writing anything. */
	hold(sessionId: string, state: ChatModeState): void {
		this.modes.set(sessionId, { mode: state.mode, actions: { ...state.actions } })
	}

	/** Writes the held mode of a chat to its record, once the record exists. */
	persist(sessionId: string): void {
		const held = this.modes.get(sessionId)
		if (!held) {
			return
		}
		void this.options.writeStored(sessionId, held).catch((error) => {
			// UNGATED: the chat will open in the new-chat mode after a reload instead of its own.
			Logger.error(`[ChatModeStore] Could not keep the mode of ${sessionId}:`, error)
		})
	}

	/** A chat that took a new id keeps its mode under the new one. */
	rename(previousSessionId: string, newSessionId: string): void {
		const held = this.modes.get(previousSessionId)
		if (held && !this.modes.has(newSessionId)) {
			this.modes.set(newSessionId, held)
		}
	}

	forget(sessionId: string): void {
		this.modes.delete(sessionId)
	}

	private setDefault(state: ChatModeState): void {
		const settings = this.options.settings
		if (settings.getGlobalSettingsKey("mode") !== state.mode) {
			settings.setGlobalState("mode", state.mode)
		}
		const stored = settings.getGlobalSettingsKey("autoApprovalSettings")
		const current = modeActionsFrom(stored?.actions)
		const changed = (Object.keys(state.actions) as (keyof typeof state.actions)[]).some(
			(action) => current[action] !== state.actions[action],
		)
		if (changed) {
			settings.setGlobalState("autoApprovalSettings", autoApprovalWithModeActions(stored, state.actions))
		}
	}
}
