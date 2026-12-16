import { CHAT_MODE_PRESETS, CHAT_MODES, type ChatModeName, MODE_ACTIONS, type ModeAction } from "@shared/chat-modes"
import { reasoningEffortLabel } from "@shared/reasoning-effort-support"
import type { Mode } from "@shared/storage/types"
import {
	CheckIcon,
	CodeXmlIcon,
	GaugeIcon,
	HandIcon,
	type LucideIcon,
	ScrollTextIcon,
	SlidersHorizontalIcon,
	ZapIcon,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useClickAway, useWindowSize } from "react-use"
import { ACTION_METADATA } from "@/components/chat/auto-approve-menu/constants"
import PopupModalContainer from "@/components/common/PopupModalContainer"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { ChatMode } from "./useChatMode"
import { useComposerEffort } from "./useComposerEffort"

export const CHAT_MODE_ICONS: Record<ChatModeName, LucideIcon> = {
	manual: HandIcon,
	acceptEdits: CodeXmlIcon,
	plan: ScrollTextIcon,
	fullAuto: ZapIcon,
	custom: SlidersHorizontalIcon,
}

const ACTION_INFO: Record<ModeAction, { label: string; icon: string }> = Object.fromEntries(
	ACTION_METADATA.map((action) => [action.id, { label: action.label, icon: action.icon }]),
) as Record<ModeAction, { label: string; icon: string }>

interface ModeButtonProps {
	chatMode: ChatMode
	/** The keys of the Plan/Act toggle shortcut, as the platform shows them. */
	togglePlanActKeys: string
}

/**
 * Cline Cubed: the mode button left of Send. Its label is this chat's mode; its popup holds the
 * presets, the five auto-approve options as icon toggles, and the model's reasoning effort.
 */
const ModeButton = ({ chatMode, togglePlanActKeys }: ModeButtonProps) => {
	const [isVisible, setIsVisible] = useState(false)
	const buttonRef = useRef<HTMLButtonElement>(null)
	const modalRef = useRef<HTMLDivElement>(null)
	const { width: viewportWidth, height: viewportHeight } = useWindowSize()
	const [arrowPosition, setArrowPosition] = useState(0)
	const [menuPosition, setMenuPosition] = useState(0)
	const effort = useComposerEffort(chatMode.state.mode as Mode)

	useClickAway(modalRef, () => setIsVisible(false))

	useEffect(() => {
		if (isVisible && buttonRef.current) {
			const buttonRect = buttonRef.current.getBoundingClientRect()
			const buttonCenter = buttonRect.left + buttonRect.width / 2
			setArrowPosition(document.documentElement.clientWidth - buttonCenter - 5)
			setMenuPosition(buttonRect.top + 1)
		}
	}, [isVisible, viewportWidth, viewportHeight])

	const current = CHAT_MODES[chatMode.name]
	const CurrentIcon = CHAT_MODE_ICONS[chatMode.name]
	const levels = effort.levels
	const selectedIndex = levels && effort.selected ? levels.indexOf(effort.selected) : -1
	const chooseEffort = (level: Parameters<typeof effort.setEffort>[0]) => {
		void effort.setEffort(level).catch((error) => console.error("Failed to set the effort:", error))
	}

	return (
		<div className="inline-flex items-center" ref={modalRef}>
			<Tooltip>
				{!isVisible && (
					<TooltipContent className="text-xs px-2 flex flex-col gap-1" side="top">
						{current.description}
						<p className="text-description/80 text-xs mb-0">
							Shift+Tab to switch · Plan/Act <kbd className="text-muted-foreground mx-1">{togglePlanActKeys}</kbd>
						</p>
					</TooltipContent>
				)}
				<TooltipTrigger asChild>
					<button
						aria-expanded={isVisible}
						aria-label={`Mode: ${current.label}`}
						className="flex items-center gap-1 h-5 px-1.5 rounded-xs border-0 bg-transparent text-xs text-(--vscode-foreground) cursor-pointer hover:bg-(--vscode-toolbar-hoverBackground) whitespace-nowrap"
						data-mode={chatMode.name}
						data-testid="mode-button"
						onClick={() => setIsVisible(!isVisible)}
						ref={buttonRef}
						type="button">
						<CurrentIcon size={12} />
						<span>{current.label}</span>
					</button>
				</TooltipTrigger>
			</Tooltip>

			{isVisible && (
				<PopupModalContainer $arrowPosition={arrowPosition} $menuPosition={menuPosition}>
					<div className="flex-1 overflow-y-auto px-2 pt-2 pb-2" data-testid="mode-popup" style={{ minHeight: 0 }}>
						<div className="flex justify-between items-center px-1 mb-1">
							<div className="m-0 text-sm font-medium">Mode</div>
							<div className="text-xs text-(--vscode-descriptionForeground)">Shift+Tab to switch</div>
						</div>

						{CHAT_MODE_PRESETS.map((preset) => {
							const info = CHAT_MODES[preset]
							const Icon = CHAT_MODE_ICONS[preset]
							const isCurrent = chatMode.name === preset
							return (
								<button
									aria-checked={isCurrent}
									className={cn(
										"w-full flex items-start gap-2 px-1 py-1 rounded-xs border-0 bg-transparent text-left cursor-pointer text-(--vscode-foreground) hover:bg-(--vscode-list-hoverBackground)",
										isCurrent && "bg-(--vscode-list-inactiveSelectionBackground)",
									)}
									data-testid={`mode-preset-${preset}`}
									key={preset}
									onClick={() => {
										setIsVisible(false)
										void chatMode.choosePreset(preset)
									}}
									role="menuitemradio"
									type="button">
									<Icon className="mt-0.5 shrink-0" size={14} />
									<span className="flex-1 min-w-0">
										<span className="block text-xs font-medium">{info.label}</span>
										<span className="block text-xs text-(--vscode-descriptionForeground)">
											{info.description}
										</span>
									</span>
									<span className="w-4 shrink-0">{isCurrent && <CheckIcon size={14} />}</span>
								</button>
							)
						})}

						<div className="mt-2 px-1">
							<div className="text-xs font-medium mb-1">Auto-approve</div>
							<div className="flex items-center gap-1">
								{MODE_ACTIONS.map((action) => {
									const info = ACTION_INFO[action]
									const isOn = chatMode.state.actions[action]
									return (
										<Tooltip key={action}>
											<TooltipContent side="top">{`${info.label}: ${isOn ? "on" : "off"}`}</TooltipContent>
											<TooltipTrigger asChild>
												<button
													aria-label={info.label}
													aria-pressed={isOn}
													className={cn(
														"flex items-center justify-center w-7 h-6 rounded-xs border cursor-pointer",
														isOn
															? "bg-(--vscode-button-background) text-(--vscode-button-foreground) border-(--vscode-button-background)"
															: "bg-transparent text-(--vscode-descriptionForeground) border-(--vscode-editorGroup-border)",
													)}
													data-testid={`mode-action-${action}`}
													onClick={() => void chatMode.toggleAction(action)}
													type="button">
													<span className={cn("codicon", info.icon)} />
												</button>
											</TooltipTrigger>
										</Tooltip>
									)
								})}
								<span aria-hidden="true" className="w-px h-4 mx-1 bg-(--vscode-editorGroup-border)" />
								<Tooltip>
									<TooltipContent side="top">
										{`Notify me when a chat needs me or has finished, while I cannot see it: ${chatMode.notify ? "on" : "off"}. Typing /notify in a chat switches it too.`}
									</TooltipContent>
									<TooltipTrigger asChild>
										<button
											aria-label="Notify me"
											aria-pressed={chatMode.notify}
											className={cn(
												"flex items-center justify-center w-7 h-6 rounded-xs border cursor-pointer",
												chatMode.notify
													? "bg-(--vscode-button-background) text-(--vscode-button-foreground) border-(--vscode-button-background)"
													: "bg-transparent text-(--vscode-descriptionForeground) border-(--vscode-editorGroup-border)",
											)}
											data-testid="mode-notify"
											onClick={() => void chatMode.toggleNotify()}
											type="button">
											<span className="codicon codicon-bell" />
										</button>
									</TooltipTrigger>
								</Tooltip>
							</div>
						</div>

						{levels && (
							<div
								className="mt-2 pt-2 border-t border-(--vscode-editorGroup-border) flex items-center justify-end gap-2 px-1 py-1"
								data-testid="mode-effort">
								<GaugeIcon className="shrink-0" size={14} />
								<span className="min-w-0 text-xs font-medium" data-testid="mode-effort-label">
									Effort (<span data-testid="mode-effort-value">{effort.label ?? "Model default"}</span>)
								</span>
								<div
									aria-label="Reasoning effort"
									className="flex items-center shrink-0"
									onKeyDown={(event) => {
										const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
										if (!step) {
											return
										}
										event.preventDefault()
										const next = levels[Math.min(levels.length - 1, Math.max(0, selectedIndex + step))]
										if (next && next !== effort.selected) {
											chooseEffort(next)
										}
									}}
									role="radiogroup">
									{levels.map((level, index) => {
										const isCurrent = index === selectedIndex
										const isFocusStop = isCurrent || (selectedIndex < 0 && index === 0)
										return (
											<button
												aria-checked={isCurrent}
												aria-label={reasoningEffortLabel(level)}
												className="flex items-center justify-center w-4 h-5 p-0 border-0 bg-transparent cursor-pointer"
												data-testid={`mode-effort-${level}`}
												key={level}
												onClick={() => chooseEffort(level)}
												role="radio"
												tabIndex={isFocusStop ? 0 : -1}
												title={reasoningEffortLabel(level)}
												type="button">
												<span
													className={cn(
														"block rounded-full",
														isCurrent
															? "w-3 h-3 bg-(--vscode-foreground)"
															: "w-1.5 h-1.5 bg-(--vscode-descriptionForeground)",
													)}
												/>
											</button>
										)
									})}
								</div>
							</div>
						)}
					</div>
				</PopupModalContainer>
			)}
		</div>
	)
}

export default ModeButton
