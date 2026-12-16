import { VSCodeButton } from "@vscode/webview-ui-toolkit/react"
import { useEffect, useRef, useState } from "react"
import { useClickAway, useWindowSize } from "react-use"
import PopupModalContainer from "@/components/common/PopupModalContainer"
import ModelProfileList from "@/components/settings/profiles/ModelProfileList"
import { useModelProfiles } from "@/components/settings/profiles/useModelProfiles"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { getHeldChatProfile, setHeldChatProfile, useHeldChatProfile } from "./heldChatProfile"
import { profileButtonLabel } from "./mode-button/profileButtonLabel"

interface ModelProfileSwitcherProps {
	/** The model's own name, shown when no profile is active and always in the tooltip. */
	modelName: string
	/** The effort level's name ("High"), when the model takes one and one is stored. */
	effortLabel?: string
}

/**
 * Cline Cubed: the composer's profile button. Its text is the name of the profile this panel's chat
 * uses and the effort ("Qwen Flash High"), or the model's name when no profile is active. It lists the
 * saved profiles and switches this chat alone, for the current mode (both modes when Plan and Act
 * share one model), without opening Settings. A chat with a profile of its own shows that profile, and
 * the tooltip names the default; a chat without one shows the default. In a panel with no chat yet the
 * choice is held for the panel and given to the chat its first message starts. The default is changed,
 * and a profile saved, under Settings, "My Profiles".
 */
const ModelProfileSwitcher = ({ modelName, effortLabel }: ModelProfileSwitcherProps) => {
	const { mode, navigateToSettings, chatProfile, surfaceBoundTaskId } = useExtensionState()
	const profiles = useModelProfiles(mode === "plan" ? "plan" : "act", true)
	const heldChoice = useHeldChatProfile()
	// A held choice belongs to a panel with no chat. Once the panel has a chat, the chat has it.
	useEffect(() => {
		if (surfaceBoundTaskId && getHeldChatProfile()) {
			setHeldChatProfile(undefined)
		}
	}, [surfaceBoundTaskId])
	const own = surfaceBoundTaskId ? chatProfile : heldChoice
	const [isVisible, setIsVisible] = useState(false)
	const buttonRef = useRef<HTMLDivElement>(null)
	const modalRef = useRef<HTMLDivElement>(null)
	const { width: viewportWidth, height: viewportHeight } = useWindowSize()
	const [arrowPosition, setArrowPosition] = useState(0)
	const [menuPosition, setMenuPosition] = useState(0)

	useClickAway(modalRef, () => setIsVisible(false))

	useEffect(() => {
		if (isVisible && buttonRef.current) {
			const buttonRect = buttonRef.current.getBoundingClientRect()
			const buttonCenter = buttonRect.left + buttonRect.width / 2
			setArrowPosition(document.documentElement.clientWidth - buttonCenter - 5)
			setMenuPosition(buttonRect.top + 1)
		}
	}, [isVisible, viewportWidth, viewportHeight])

	// A chat's own profile is what was saved, so it is never "(edited)".
	const label = profileButtonLabel({
		activeName: own ? own.name : profiles.activeName,
		activeEdited: own ? false : profiles.activeEdited,
		modelName: own ? own.modelId : modelName,
		effortLabel,
	})
	const tooltip = own
		? `This chat's profile: ${label.text} · Model: ${own.modelId} · New chats start on: ${profiles.defaultName || modelName}`
		: profiles.activeName
			? `Profile: ${label.text} · Model: ${modelName}`
			: `Model: ${modelName}`
	// The effort and "(edited)" are in the dimmer color, brightened while the pointer is on the button.
	const dim = "font-normal text-(--vscode-descriptionForeground) group-hover:text-(--vscode-foreground)"

	return (
		<div className="inline-flex min-w-0 max-w-full items-center" ref={modalRef}>
			<div className="inline-flex w-full items-center" ref={buttonRef}>
				<Tooltip>
					{!isVisible && <TooltipContent>{tooltip}</TooltipContent>}
					<TooltipTrigger asChild>
						<button
							aria-expanded={isVisible}
							aria-label={isVisible ? "Hide My Profiles" : "Show My Profiles"}
							className="group min-w-0 max-w-full h-5 px-2 rounded-full border-0 bg-(--vscode-toolbar-hoverBackground)/65 hover:bg-(--vscode-toolbar-hoverBackground) text-xs cursor-pointer truncate"
							data-testid="model-profile-switcher"
							data-tooltip={tooltip}
							onClick={() => setIsVisible(!isVisible)}
							type="button">
							<span className="font-bold text-(--vscode-foreground)" data-testid="model-profile-switcher-name">
								{label.name}
							</span>
							{label.edited && (
								<>
									{" "}
									<span className={dim} data-testid="model-profile-switcher-edited">
										(edited)
									</span>
								</>
							)}
							{label.effort && (
								<>
									{" "}
									<span className={dim} data-testid="model-profile-switcher-effort">
										{label.effort}
									</span>
								</>
							)}
						</button>
					</TooltipTrigger>
				</Tooltip>
			</div>

			{isVisible && (
				<PopupModalContainer $arrowPosition={arrowPosition} $menuPosition={menuPosition}>
					<div className="flex-shrink-0 px-3 pt-2">
						<div className="flex justify-between items-center mb-1">
							<div className="m-0 text-sm font-medium">My Profiles</div>
							<VSCodeButton
								appearance="icon"
								aria-label="Name and save this setup in Settings"
								onClick={() => {
									setIsVisible(false)
									navigateToSettings("api-config")
								}}
								title="Name and save this setup in Settings">
								<span className="codicon codicon-gear text-[10px]" />
							</VSCodeButton>
						</div>
						<p className="m-0 mb-2 text-xs text-(--vscode-descriptionForeground)">
							Switches this chat only. New chats start on the profile chosen in Settings → API Configuration.
							{!own && profiles.activeEdited && profiles.activeName ? ` · ${profiles.activeName} (edited)` : ""}
						</p>
					</div>
					<div
						className="flex-1 overflow-y-auto px-1 pb-2"
						data-testid="model-profile-switcher-popover"
						style={{ minHeight: 0 }}>
						<ModelProfileList
							activeName={own ? own.name : profiles.activeName}
							names={profiles.names}
							onChoose={(name) => {
								setIsVisible(false)
								void profiles.apply(name)
							}}
							onDelete={(name) => void profiles.remove(name)}
							onRename={profiles.renameInList}
						/>
						{profiles.error && (
							<div className="px-2 mt-1 text-xs text-(--vscode-errorForeground)" role="alert">
								{profiles.error}
							</div>
						)}
					</div>
				</PopupModalContainer>
			)}
		</div>
	)
}

export default ModelProfileSwitcher
