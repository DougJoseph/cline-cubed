import { randomUUID } from "node:crypto"

/** Where a window's ID is kept: the extension wires this to `context.workspaceState`. */
export interface WindowIdStore {
	get(): string | undefined
	set(id: string): void
}

/**
 * The ID a window puts on the chats it owns on the relay. VS Code gives a window a new `env.sessionId` on
 * every reload, which left a chat's record naming a window that no longer existed. This ID is made once
 * per workspace and kept in its storage, so a reloaded window keeps the claims it made.
 */
export function windowIdFrom(store: WindowIdStore): string {
	const stored = store.get()
	if (typeof stored === "string" && stored !== "") {
		return stored
	}
	const id = randomUUID()
	store.set(id)
	return id
}
