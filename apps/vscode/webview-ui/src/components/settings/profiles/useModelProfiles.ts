import {
	ModelProfileNameRequest,
	type ModelProfileSummary,
	ModelProfilesRequest,
	type ModelProfilesResponse,
	RenameModelProfileRequest,
	SaveModelProfileRequest,
} from "@shared/proto/cline/models"
import { isOpenaiReasoningEffort } from "@shared/storage/types"
import { useCallback, useEffect, useState } from "react"
import { getHeldChatProfile, setHeldChatProfile } from "@/components/chat/heldChatProfile"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { ModelsServiceClient } from "@/services/grpc-client"

export type ProfileMode = "plan" | "act"

export interface ModelProfilesState {
	names: string[]
	activeName: string
	activeEdited: boolean
	error: string
	/** The default's profile for the mode, "" when the default matches no saved profile. */
	defaultName: string
	/** Whether the profile named active is the asking chat's own, not the default. */
	activeIsChatsOwn: boolean
	summaries: ModelProfileSummary[]
}

const EMPTY: ModelProfilesState = {
	names: [],
	activeName: "",
	activeEdited: false,
	error: "",
	defaultName: "",
	activeIsChatsOwn: false,
	summaries: [],
}

function toState(response: ModelProfilesResponse): ModelProfilesState {
	return {
		names: response.profiles.map((profile) => profile.name),
		activeName: response.activeName,
		activeEdited: response.activeEdited,
		error: response.error,
		defaultName: response.defaultName,
		activeIsChatsOwn: response.activeIsChatsOwn,
		summaries: response.profiles,
	}
}

/**
 * Cline Cubed: the saved model profiles for a mode, and the actions on them. Re-read whenever the
 * extension pushes a new configuration, so "(edited)" follows a change made by hand in Settings.
 *
 * With `forChat`, the profile named active is this panel's chat's own, when it has one, and a switch
 * changes that chat only. In a panel with no chat yet a switch writes nothing: the choice is held for
 * the panel, and the chat its first message starts takes it. Without `forChat` (Settings), the
 * profiles are read and switched for the default.
 */
export function useModelProfiles(mode: ProfileMode, forChat = false) {
	const { apiConfiguration, planActSeparateModelsSetting, surfaceBoundTaskId, chatProfile } = useExtensionState()
	const sessionId = forChat ? (surfaceBoundTaskId ?? undefined) : undefined
	const [state, setState] = useState<ModelProfilesState>(EMPTY)

	const take = useCallback((response: ModelProfilesResponse) => {
		// A failed action keeps the list it had, and shows the error.
		if (response.error) {
			setState((previous) => ({ ...previous, error: response.error }))
		} else {
			setState(toState(response))
		}
		return response
	}, [])

	const refresh = useCallback(async () => {
		try {
			take(await ModelsServiceClient.listModelProfiles(ModelProfilesRequest.create({ mode, sessionId })))
		} catch (error) {
			console.error("Failed to read model profiles:", error)
		}
	}, [mode, sessionId, take])

	// biome-ignore lint/correctness/useExhaustiveDependencies: re-read on every pushed configuration, and when the chat's own profile changes
	useEffect(() => {
		void refresh()
	}, [refresh, apiConfiguration, planActSeparateModelsSetting, chatProfile?.name])

	const save = useCallback(
		async (name: string, replace: boolean) =>
			take(await ModelsServiceClient.saveModelProfile(SaveModelProfileRequest.create({ name, mode, replace }))),
		[mode, take],
	)
	const apply = useCallback(
		async (name: string) => {
			if (forChat && !sessionId) {
				// No chat yet: hold the choice for this panel. Nothing is written.
				const summary = state.summaries.find((profile) => profile.name === name)
				if (summary) {
					const effortLevels = summary.effortLevels.filter(isOpenaiReasoningEffort)
					const effort =
						isOpenaiReasoningEffort(summary.reasoningEffort) && effortLevels.includes(summary.reasoningEffort)
							? summary.reasoningEffort
							: undefined
					setHeldChatProfile({
						name,
						modelId: summary.modelId,
						supportsImages: summary.supportsImages,
						...(effort ? { effort } : {}),
						...(effortLevels.length > 0 ? { effortLevels } : {}),
					})
				}
				return undefined
			}
			return take(await ModelsServiceClient.applyModelProfile(ModelProfileNameRequest.create({ name, mode, sessionId })))
		},
		[forChat, mode, sessionId, state.summaries, take],
	)
	const rename = useCallback(
		async (oldName: string, newName: string) => {
			const response = take(
				await ModelsServiceClient.renameModelProfile(RenameModelProfileRequest.create({ oldName, newName, mode })),
			)
			const held = getHeldChatProfile()
			if (!response.error && !response.nameExists && held?.name === oldName) {
				setHeldChatProfile({ ...held, name: newName.trim() })
			}
			if (sessionId) {
				await refresh()
			}
			return response
		},
		[mode, refresh, sessionId, take],
	)
	const remove = useCallback(
		async (name: string) => {
			const response = take(await ModelsServiceClient.deleteModelProfile(ModelProfileNameRequest.create({ name, mode })))
			if (!response.error && getHeldChatProfile()?.name === name) {
				setHeldChatProfile(undefined)
			}
			if (sessionId) {
				await refresh()
			}
			return response
		},
		[mode, refresh, sessionId, take],
	)

	/** A rename for the profile list: resolves to the error to show, or "" when done. */
	const renameInList = useCallback(
		async (oldName: string, newName: string) => {
			const response = await rename(oldName, newName)
			return response.nameExists ? `A profile named ${newName} is already saved.` : response.error
		},
		[rename],
	)

	return { ...state, refresh, save, apply, rename, renameInList, remove }
}
