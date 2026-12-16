import type { ModelProfileNameRequest, ModelProfilesResponse } from "@/shared/proto/cline/models"
import {
	applyModelProfile as apply,
	applyModelProfileToChat as applyToChat,
	type ModelProfilesController,
	parseProfileMode,
} from "../../profiles/modelProfiles"
import { profileAction, toModelProfilesResponse } from "./modelProfilesShared"

export async function applyModelProfile(
	controller: ModelProfilesController,
	request: ModelProfileNameRequest,
): Promise<ModelProfilesResponse> {
	// Cline Cubed: a switch that names a chat changes that chat only; with none, the default.
	const sessionId = request.sessionId?.trim()
	return profileAction("switch to the profile", async () =>
		toModelProfilesResponse(
			sessionId
				? await applyToChat(controller, request.name, parseProfileMode(request.mode), sessionId)
				: await apply(controller, request.name, parseProfileMode(request.mode)),
		),
	)
}
