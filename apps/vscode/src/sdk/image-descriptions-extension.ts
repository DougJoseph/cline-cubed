import { join } from "node:path"
import type { CoreSessionConfig } from "@cline/core"
import { createTool } from "@cline/shared"
import { resolveSessionDataDir } from "@cline/shared/storage"
import type { ModelProfile } from "@shared/model-profiles"
import type { Mode } from "@shared/storage/types"
import { bridgeImage } from "@/core/bridge/imageBridge"
import { activeModelImageSupport, profileImageSupport, resolveImageModeBridge } from "@/core/bridge/interceptImages"
import { resolveActiveModelIdFromApiConfiguration } from "@/core/controller/models/taskApiModel"
import type { StateManager } from "@/core/storage/StateManager"
import { Logger } from "@/shared/services/Logger"
import { extractImageDescriptions, IMAGE_DESCRIPTION_RULE } from "./image-description-marker"
import {
	CARRIED_IMAGE_DESCRIPTION_PROMPT,
	chooseDescriberOrder,
	type DescribeResult,
	type EarlierImagesMode,
	type ImageDescriberOrder,
	ImageDescriptions,
	imageLimitsFromMegabytes,
} from "./image-descriptions"
import type { ProviderConfigStore } from "./model-catalog/contracts"
import { buildApiHandler, buildProfileApiHandler } from "./sdk-api-handler"

interface ImageBlock {
	type: "image"
	data: string
	mediaType: string
}

export interface ImageDescriberDeps {
	order: () => ImageDescriberOrder
	/** The Image Mode model, or undefined when none is set. */
	imageMode: () => { provider: string; modelId: string } | undefined
	mainModelSeesImages: () => "yes" | "no" | "unknown"
	mainModelName: () => string
	describeWithImageMode: (image: ImageBlock) => Promise<string>
	describeWithMainModel: (image: ImageBlock) => Promise<string>
}

/**
 * Describes one image with the user's first choice of model, falling back to the other when the
 * first is not set, cannot see images, or fails. Answers undefined when no model can.
 */
export function createImageDescriber(deps: ImageDescriberDeps): (image: ImageBlock) => Promise<DescribeResult | undefined> {
	return async (image) => {
		const imageMode = deps.imageMode()
		const order = chooseDescriberOrder(deps.order(), {
			imageMode: imageMode !== undefined,
			mainModel: deps.mainModelSeesImages() === "yes",
		})
		for (const describer of order) {
			try {
				if (describer === "imageMode" && imageMode) {
					const description = await deps.describeWithImageMode(image)
					return { description, describedBy: `the Image Mode model (${imageMode.modelId})` }
				}
				if (describer === "mainModel") {
					const description = await deps.describeWithMainModel(image)
					return { description, describedBy: `the main model (${deps.mainModelName()})` }
				}
			} catch (error) {
				Logger.error(
					`Image description by ${describer === "imageMode" ? "the Image Mode model" : "the main model"} failed:`,
					error,
				)
			}
		}
		return undefined
	}
}

/**
 * Cline Cubed: whether the main model writes the chat's image descriptions inside its own reply:
 * earlier images go as descriptions, and the describer the user's order picks first is the main model.
 */
export function mainModelDescribesInReply(input: {
	earlierImages: EarlierImagesMode
	order: ImageDescriberOrder
	imageModeSet: boolean
	mainModelSeesImages: "yes" | "no" | "unknown"
}): boolean {
	if (input.earlierImages !== "descriptions") {
		return false
	}
	const order = chooseDescriberOrder(input.order, {
		imageMode: input.imageModeSet,
		mainModel: input.mainModelSeesImages === "yes",
	})
	return order[0] === "mainModel"
}

/** Whether the main model describes the chat's pictures in its reply, from the current settings. */
export function describesInReplyNow(
	stateManager: StateManager,
	providerConfigStore?: ProviderConfigStore,
	mode: Mode = currentMode(stateManager),
	/** Cline Cubed: the chat's own profile for the mode; its image settings and its model then apply. */
	profile?: ModelProfile,
): boolean {
	return mainModelDescribesInReply({
		earlierImages: profile
			? profile.images.earlierImages
			: (stateManager.getGlobalSettingsKey("earlierImages") ?? "pictures"),
		order: profile
			? profile.images.imageDescriber
			: (stateManager.getGlobalSettingsKey("imageDescriber") ?? "imageModeFirst"),
		imageModeSet: resolveImageModeBridge(stateManager.getApiConfiguration(), providerConfigStore) !== undefined,
		mainModelSeesImages: profile
			? profileImageSupport(profile)
			: activeModelImageSupport(stateManager.getApiConfiguration(), providerConfigStore, mode),
	})
}

export interface ImageDescriptionsExtensionOptions {
	stateManager: StateManager
	providerConfigStore?: ProviderConfigStore
	/** Shows a notice in one chat. */
	emitNotice: (text: string, sessionId: string | undefined) => void
	/** Cline Cubed: Plan or Act for the chat this session belongs to (each chat has its own). */
	mode?: Mode
	/**
	 * Cline Cubed: the profile the chat's session was built from, when the chat has its own. Its image
	 * settings and its model's Supports Images then apply to this chat, not the shared setup's.
	 */
	profile?: ModelProfile
}

/** The stored mode; used where no chat's own mode was given. */
function currentMode(stateManager: StateManager): Mode {
	return stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
}

/**
 * The separate describing request to the main model, now used only for an image that cannot go to
 * it as a picture (over the limits). Cline Cubed: it follows the main model's own reasoning setting.
 */
/**
 * Asks the chat's main model to describe a picture: the chat's own profile's model when it has one,
 * else the shared setup's.
 */
export async function describeWithMainModel(
	stateManager: StateManager,
	mode: Mode,
	image: ImageBlock,
	profile: ModelProfile | undefined,
): Promise<string> {
	const configuration = stateManager.getApiConfiguration()
	const handler = profile ? buildProfileApiHandler(configuration, mode, profile) : buildApiHandler(configuration, mode)
	let answer = ""
	let failure: string | undefined
	for await (const chunk of handler.createMessage(CARRIED_IMAGE_DESCRIPTION_PROMPT, [
		{ role: "user", content: [image, { type: "text", text: "Describe this image." }] },
	])) {
		if (chunk.type === "text") {
			answer += chunk.text
		} else if (chunk.type === "done" && chunk.success === false) {
			failure = chunk.error
		}
	}
	if (failure) {
		throw new Error(failure)
	}
	if (!answer.trim()) {
		throw new Error("The main model returned no description.")
	}
	return answer.trim()
}

/**
 * Cline Cubed: the session extension that decides how each image goes to the model, as a picture
 * or as its saved description (`image-descriptions.ts`), offers `view_earlier_image`, and, with
 * earlier images sent as descriptions, describes a turn's images in the background when the turn ends.
 */
export function createImageDescriptionsExtension(
	options: ImageDescriptionsExtensionOptions,
): NonNullable<CoreSessionConfig["extensions"]>[number] {
	const { stateManager, providerConfigStore, profile } = options
	const chatMode = (): Mode => options.mode ?? currentMode(stateManager)
	let descriptions: ImageDescriptions | undefined
	const mainModelName = (): string =>
		profile
			? profile.modelId
			: (resolveActiveModelIdFromApiConfiguration(stateManager.getApiConfiguration(), chatMode()) ?? "unknown")

	const describe = createImageDescriber({
		order: () =>
			profile ? profile.images.imageDescriber : (stateManager.getGlobalSettingsKey("imageDescriber") ?? "imageModeFirst"),
		imageMode: () => resolveImageModeBridge(stateManager.getApiConfiguration(), providerConfigStore),
		mainModelSeesImages: () =>
			profile
				? profileImageSupport(profile)
				: activeModelImageSupport(stateManager.getApiConfiguration(), providerConfigStore, chatMode()),
		mainModelName,
		describeWithImageMode: async (image) => {
			const imageMode = resolveImageModeBridge(stateManager.getApiConfiguration(), providerConfigStore)
			if (!imageMode) {
				throw new Error("No Image Mode model is set.")
			}
			return bridgeImage({
				base64: image.data,
				mediaType: image.mediaType,
				...imageMode,
				prompt: CARRIED_IMAGE_DESCRIPTION_PROMPT,
			})
		},
		describeWithMainModel: (image) => describeWithMainModel(stateManager, chatMode(), image, profile),
	})

	const describesInReply = (): boolean => describesInReplyNow(stateManager, providerConfigStore, chatMode(), profile)

	return {
		name: "cline-image-descriptions",
		manifest: { capabilities: ["messageBuilders", "tools", "hooks", "rules"] },
		hooks: {
			afterRun: async ({ result }) => {
				// Cline Cubed: the descriptions the main model wrote in its reply are saved first.
				if (describesInReply()) {
					const found = extractImageDescriptions(result.outputText ?? "")
					if (found.size > 0) {
						descriptions?.applyReplyDescriptions(found, `the main model (${mainModelName()})`)
					}
				}
				// Started, not awaited: the next message should not wait for the describing.
				void descriptions?.describePending()
			},
		},
		setup(api, context) {
			const sessionId = context.session?.sessionId
			const current = new ImageDescriptions({
				filePath: sessionId
					? join(resolveSessionDataDir(), sessionId, `${sessionId}.image-descriptions.json`)
					: undefined,
				limits: () =>
					imageLimitsFromMegabytes(
						profile
							? {
									total: profile.images.imagesTotalLimitMb,
									perImageEncoded: profile.images.imagesPerImageLimitMb,
									perImageDecoded: profile.images.imagesPerImageDecodedLimitMb,
								}
							: {
									total: stateManager.getGlobalSettingsKey("imagesTotalLimitMb") ?? 8,
									perImageEncoded: stateManager.getGlobalSettingsKey("imagesPerImageLimitMb") ?? 5,
									perImageDecoded: stateManager.getGlobalSettingsKey("imagesPerImageDecodedLimitMb") ?? 6,
								},
					),
				earlierImages: () =>
					profile ? profile.images.earlierImages : (stateManager.getGlobalSettingsKey("earlierImages") ?? "pictures"),
				describe,
				describesInReply,
				notify: (text) => options.emitNotice(text, sessionId),
			})
			descriptions = current
			// The system prompt is rebuilt on every message, so a change of describer applies from the next one.
			api.registerRule({
				id: "cline-image-descriptions:rule",
				source: "image-descriptions",
				content: () => (describesInReply() ? IMAGE_DESCRIPTION_RULE : ""),
			})
			api.registerMessageBuilder({
				name: "cline-image-descriptions",
				build: (messages) => current.buildRequest(messages),
			})
			api.registerTool(
				createTool<unknown, unknown>({
					name: "view_earlier_image",
					description:
						"Show an image from an earlier message of this chat again, as a picture. An image sent as a text description names its image_id; use this when you need a detail the description does not give.",
					inputSchema: {
						type: "object",
						properties: { image_id: { type: "integer", description: "The image's id, from its description." } },
						required: ["image_id"],
					},
					execute: async (input) => current.viewEarlierImage(Number((input as { image_id?: unknown }).image_id)),
				}),
			)
		},
	}
}
