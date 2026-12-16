import {
	applyChatModePreset,
	type ChatModeName,
	type ChatModePreset,
	type ChatModeState,
	chatModeName,
	type ModeAction,
	type ModeActions,
	modeActionsFrom,
	nextChatModePreset,
	withModeAction,
} from "@shared/chat-modes"
import { useCallback, useMemo } from "react"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { StateServiceClient } from "@/services/grpc-client"

export interface ChatMode {
	state: ChatModeState
	name: ChatModeName
	choosePreset: (preset: ChatModePreset) => Promise<void>
	toggleAction: (action: ModeAction) => Promise<void>
	/** "Notify me": one setting for every chat, not part of the chat's mode. */
	notify: boolean
	toggleNotify: () => Promise<void>
	/** Shift+Tab: Manual → Accept edits → Plan → Full auto → Manual. */
	cycle: () => Promise<void>
}

/**
 * Cline Cubed: this panel's chat's mode — Plan or Act and its five auto-approve options — and the
 * changes the mode button, its popup and Shift+Tab make to it. Each chat has its own: a change names
 * the panel's chat, and a panel with no chat yet sets the mode a new chat starts with.
 *
 * `setPlanAct` switches Plan/Act the way the composer always has (it may send the typed message, as
 * leaving Plan with a message typed does).
 */
export function useChatMode(setPlanAct: (mode: "plan" | "act") => Promise<void>): ChatMode {
	const { mode, autoApprovalSettings, getSurfaceBoundTaskId } = useExtensionState()

	const state = useMemo<ChatModeState>(
		() => ({ mode: mode === "plan" ? "plan" : "act", actions: modeActionsFrom(autoApprovalSettings?.actions) }),
		[mode, autoApprovalSettings],
	)

	const writeActions = useCallback(
		async (actions: ModeActions) => {
			try {
				await StateServiceClient.updateAutoApprovalSettings({
					metadata: {},
					version: (autoApprovalSettings?.version ?? 1) + 1,
					actions,
					enableNotifications: autoApprovalSettings?.enableNotifications,
					taskId: getSurfaceBoundTaskId() ?? undefined,
				})
			} catch (error) {
				console.error("Failed to change the chat's auto-approve options:", error)
			}
		},
		[autoApprovalSettings, getSurfaceBoundTaskId],
	)

	const apply = useCallback(
		async (next: ChatModeState) => {
			const actionsChanged = (Object.keys(next.actions) as ModeAction[]).some(
				(action) => next.actions[action] !== state.actions[action],
			)
			if (actionsChanged) {
				await writeActions(next.actions)
			}
			if (next.mode !== state.mode) {
				await setPlanAct(next.mode)
			}
		},
		[state, writeActions, setPlanAct],
	)

	const choosePreset = useCallback((preset: ChatModePreset) => apply(applyChatModePreset(state, preset)), [apply, state])
	const toggleAction = useCallback(
		(action: ModeAction) => apply(withModeAction(state, action, !state.actions[action])),
		[apply, state],
	)
	const cycle = useCallback(() => choosePreset(nextChatModePreset(state)), [choosePreset, state])
	const notify = autoApprovalSettings?.enableNotifications === true
	const toggleNotify = useCallback(async () => {
		try {
			await StateServiceClient.updateAutoApprovalSettings({
				metadata: {},
				version: (autoApprovalSettings?.version ?? 1) + 1,
				enableNotifications: !notify,
				actions: undefined,
				taskId: getSurfaceBoundTaskId() ?? undefined,
			})
		} catch (error) {
			console.error("Failed to change Notify me:", error)
		}
	}, [autoApprovalSettings, notify, getSurfaceBoundTaskId])

	return { state, name: chatModeName(state), choosePreset, toggleAction, cycle, notify, toggleNotify }
}
