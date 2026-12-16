import { String } from "@shared/proto/cline/common"
import { PlanActMode } from "@shared/proto/cline/state"
import { NewTaskRequest } from "@shared/proto/cline/task"
import { Settings } from "@shared/storage/state-keys"
import { convertProtoToApiProvider } from "@/shared/proto-conversions/models/api-configuration-conversion"
import { Logger } from "@/shared/services/Logger"
import { DEFAULT_BROWSER_SETTINGS } from "../../../shared/BrowserSettings"
import { attachBridgeSubmissionToSession, currentBridgeSubmission } from "../../bridge/bridgeDebug"
import { interceptImagesForNonVisionModel } from "../../bridge/interceptImages"
import { Controller } from ".."
import { normalizeOpenaiReasoningEffort } from "../state/reasoningEffort"

/**
 * Creates a new task with the given text and optional images
 * @param controller The controller instance
 * @param request The new task request containing text and optional images, and optional task settings
 * @returns Empty response
 */
export async function newTask(controller: Controller, request: NewTaskRequest): Promise<String> {
	const convertPlanActMode = (mode: PlanActMode): string => {
		return mode === PlanActMode.PLAN ? "plan" : "act"
	}

	const filteredTaskSettings: Partial<Settings> = Object.fromEntries(
		Object.entries({
			...request.taskSettings,
			...(request.taskSettings?.autoApprovalSettings && {
				autoApprovalSettings: (() => {
					// Merge with global settings to ensure complete settings for new task
					const globalSettings = controller.stateManager.getGlobalSettingsKey("autoApprovalSettings")
					const incomingSettings = request.taskSettings.autoApprovalSettings
					return {
						...globalSettings,
						...(incomingSettings.version !== undefined && { version: incomingSettings.version }),
						...(incomingSettings.enableNotifications !== undefined && {
							enableNotifications: incomingSettings.enableNotifications,
						}),
						actions: {
							...globalSettings.actions,
							...(incomingSettings.actions
								? Object.fromEntries(Object.entries(incomingSettings.actions).filter(([_, v]) => v !== undefined))
								: {}),
						},
					}
				})(),
			}),
			...(request.taskSettings?.browserSettings && {
				browserSettings: {
					viewport: request.taskSettings.browserSettings.viewport || DEFAULT_BROWSER_SETTINGS.viewport,
					remoteBrowserHost: request.taskSettings.browserSettings.remoteBrowserHost,
					remoteBrowserEnabled: request.taskSettings.browserSettings.remoteBrowserEnabled,
					chromeExecutablePath: request.taskSettings.browserSettings.chromeExecutablePath,
					disableToolUse: request.taskSettings.browserSettings.disableToolUse,
					customArgs: request.taskSettings.browserSettings.customArgs,
				},
			}),
			...(request.taskSettings?.planModeReasoningEffort !== undefined && {
				planModeReasoningEffort: normalizeOpenaiReasoningEffort(request.taskSettings.planModeReasoningEffort),
			}),
			...(request.taskSettings?.actModeReasoningEffort !== undefined && {
				actModeReasoningEffort: normalizeOpenaiReasoningEffort(request.taskSettings.actModeReasoningEffort),
			}),
			...(request.taskSettings?.mode !== undefined && {
				mode: convertPlanActMode(request.taskSettings.mode),
			}),
			...(request.taskSettings?.planModeApiProvider !== undefined && {
				planModeApiProvider: convertProtoToApiProvider(request.taskSettings.planModeApiProvider),
			}),
			...(request.taskSettings?.actModeApiProvider !== undefined && {
				actModeApiProvider: convertProtoToApiProvider(request.taskSettings.actModeApiProvider),
			}),
		}).filter(([_, value]) => value !== undefined),
	)

	// Cline Cubed: bridge images to text before the message reaches the model.
	// Any interception failure degrades to the original passthrough — the
	// image bridge must never break task creation.
	let intercepted: { text: string; images: string[] } = {
		text: request.text,
		images: request.images,
	}
	// Cline Cubed: the profile chosen in this chat's tab before its first message, if any.
	const chosenProfileName = request.chatProfile?.trim()
	const chosenProfile = chosenProfileName
		? { name: chosenProfileName, effort: request.chatProfileEffort?.trim() || undefined }
		: undefined
	try {
		// The chat about to start: the mode its panel chose, else the mode a new chat starts with.
		const startMode =
			filteredTaskSettings.mode === "plan" || filteredTaskSettings.mode === "act"
				? filteredTaskSettings.mode
				: controller.getNewChatModeState().mode
		intercepted = await interceptImagesForNonVisionModel({
			text: request.text,
			images: request.images,
			apiConfiguration: controller.stateManager.getApiConfiguration(),
			providerConfigStore: controller.getProviderConfigStore(),
			mode: startMode,
			debugEnabled: controller.stateManager.getGlobalSettingsKey("debugLoggingEnabled"),
			// The profile the chat is about to start on decides whether its images are bridged.
			profile: (await controller.startChatProfiles(startMode, chosenProfile)).profile,
		})
	} catch (error) {
		Logger.warn("Image bridge interception skipped:", error)
	}

	// Cline Cubed: the bridge ran before this chat existed, so its lines have no chat yet. Name it
	// now, guarded by the run number captured before initTask — if another submission has begun in
	// the meantime, this claim is stale and is ignored rather than relabelling someone else's lines.
	const bridgeSubmission = currentBridgeSubmission()
	const taskId = await controller.initTask(
		intercepted.text,
		intercepted.images,
		request.files,
		undefined,
		filteredTaskSettings,
		chosenProfile,
	)
	if (taskId) {
		attachBridgeSubmissionToSession(taskId, bridgeSubmission)
	}
	return String.create({ value: taskId || "" })
}
