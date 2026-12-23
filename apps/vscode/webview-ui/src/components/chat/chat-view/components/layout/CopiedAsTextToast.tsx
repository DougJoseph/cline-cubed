import { useEffect, useState } from "react"
import { updateSetting } from "@/components/settings/utils/settingsHandlers"
import { useExtensionState } from "@/context/ExtensionStateContext"

const SHOWN_FOR_MS = 6000

/**
 * Says, after posts are copied as text, how to copy them with their formatting and pictures instead. It
 * goes away on its own, and clicks pass through it to the chat behind, except on its "Don't show this
 * again" link. That link turns the toast off for good; while the pointer is on the link the toast stays.
 *
 * @param copies How many copies have been made as text. Each new one shows the toast for its full time.
 */
export const CopiedAsTextToast = ({ copies }: { copies: number }) => {
	const { platform, copiedAsTextToastHidden } = useExtensionState()
	const [visible, setVisible] = useState(false)
	const [pointerOnLink, setPointerOnLink] = useState(false)
	// Set by the link at once, so a copy made before the saved setting comes back shows nothing.
	const [turnedOff, setTurnedOff] = useState(false)

	useEffect(() => {
		if (copies > 0) {
			setVisible(true)
		}
	}, [copies])

	// Each new copy, and the pointer leaving the link, starts the full time again.
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new copy restarts the countdown
	useEffect(() => {
		if (!visible || pointerOnLink) {
			return
		}
		const timer = setTimeout(() => setVisible(false), SHOWN_FOR_MS)
		return () => clearTimeout(timer)
	}, [visible, pointerOnLink, copies])

	if (!visible || turnedOff || copiedAsTextToastHidden) {
		return null
	}

	const turnOff = () => {
		setTurnedOff(true)
		setPointerOnLink(false)
		updateSetting("copiedAsTextToastHidden", true)
	}

	// The extension cannot read a hotkey the user has changed, so the one named here is the default.
	const hotkey = platform === "darwin" ? "Control+Cmd+C" : "Ctrl+Alt+Shift+F"
	return (
		<div
			className="absolute bottom-3 left-3 right-3 z-50 mx-auto max-w-lg pointer-events-none select-none rounded border border-solid border-(--vscode-notifications-border,var(--vscode-widget-border,transparent)) bg-(--vscode-notifications-background) text-(--vscode-notifications-foreground) shadow-lg px-3 py-2 text-sm"
			data-testid="copied-as-text-toast"
			role="status">
			<strong>Cline Cubed - Copied as text.</strong> For formatting and pictures, use{" "}
			<strong>Copy Formatted with Images</strong>: press {hotkey} (the default, which you can change in Keyboard Shortcuts),
			or right-click the selection and choose it from the menu.{" "}
			<button
				className="pointer-events-auto cursor-pointer border-0 bg-transparent p-0 text-sm text-(--vscode-textLink-foreground) underline hover:text-(--vscode-textLink-activeForeground)"
				data-testid="copied-as-text-toast-turn-off"
				onClick={turnOff}
				onMouseEnter={() => setPointerOnLink(true)}
				onMouseLeave={() => setPointerOnLink(false)}
				type="button">
				Don't show this again
			</button>
		</div>
	)
}
