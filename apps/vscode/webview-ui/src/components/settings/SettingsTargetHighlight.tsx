import { useEffect } from "react"
import type { ResolvedSettingsTarget } from "./settingsTargets"

const HIGHLIGHT_FALLBACK_MS = 2200

/** The nearest ancestor that scrolls up and down, if there is one. */
const scrollAreaOf = (element: HTMLElement): HTMLElement | undefined => {
	for (let area = element.parentElement; area; area = area.parentElement) {
		if (/(auto|scroll)/.test(getComputedStyle(area).overflowY)) {
			return area
		}
	}
	return undefined
}

/** Whether the whole element is inside the part of its scroll area that the window shows. */
const isOnScreen = (element: HTMLElement, area: HTMLElement | undefined): boolean => {
	const box = element.getBoundingClientRect()
	const areaBox = area?.getBoundingClientRect()
	const top = Math.max(areaBox?.top ?? 0, 0)
	const bottom = Math.min(areaBox?.bottom ?? window.innerHeight, window.innerHeight)
	return box.top >= top && box.bottom <= bottom
}

interface SettingsTargetHighlightProps {
	requestId: number
	target: ResolvedSettingsTarget
	onComplete: (requestId: number) => void
}

const SettingsTargetHighlight = ({ requestId, target, onComplete }: SettingsTargetHighlightProps) => {
	const { elementId, focusElementId } = target
	useEffect(() => {
		if (!elementId) {
			onComplete(requestId)
			return
		}

		let highlightedElement: HTMLElement | undefined
		let fallbackTimer: ReturnType<typeof setTimeout> | undefined
		let finishHighlight: (() => void) | undefined
		let completed = false
		let sizeObserver: ResizeObserver | undefined
		const frame = requestAnimationFrame(() => {
			const element = document.getElementById(elementId)
			if (!element) {
				onComplete(requestId)
				return
			}

			const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
			element.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" })
			document.getElementById(focusElementId ?? "")?.focus({ preventScroll: true })
			highlightedElement = element
			// The page can still be growing when that scroll is worked out, which leaves the target short
			// of the visible area. While the highlight runs, a change in the page's size scrolls again.
			const scrollArea = scrollAreaOf(element)
			if (scrollArea && typeof ResizeObserver !== "undefined") {
				let firstReport = true
				sizeObserver = new ResizeObserver(() => {
					if (firstReport) {
						firstReport = false
						return
					}
					element.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" })
				})
				for (const child of Array.from(scrollArea.children)) {
					sizeObserver.observe(child)
				}
			}
			const handleAnimationEnd = () => {
				if (completed) {
					return
				}
				completed = true
				if (fallbackTimer !== undefined) {
					clearTimeout(fallbackTimer)
					fallbackTimer = undefined
				}
				sizeObserver?.disconnect()
				sizeObserver = undefined
				// The highlight never ends with its target out of sight.
				if (!isOnScreen(element, scrollArea)) {
					element.scrollIntoView({ behavior: "auto", block: "center" })
				}
				element.classList.remove("settings-target-highlight")
				element.removeEventListener("animationend", handleAnimationEnd)
				highlightedElement = undefined
				onComplete(requestId)
			}
			finishHighlight = handleAnimationEnd
			element.addEventListener("animationend", handleAnimationEnd, { once: true })
			element.classList.add("settings-target-highlight")
			fallbackTimer = setTimeout(handleAnimationEnd, HIGHLIGHT_FALLBACK_MS)
		})

		return () => {
			cancelAnimationFrame(frame)
			sizeObserver?.disconnect()
			if (fallbackTimer !== undefined) {
				clearTimeout(fallbackTimer)
			}
			if (highlightedElement) {
				highlightedElement.classList.remove("settings-target-highlight")
				if (finishHighlight) {
					highlightedElement.removeEventListener("animationend", finishHighlight)
				}
			}
		}
	}, [elementId, focusElementId, onComplete, requestId])

	return null
}

export default SettingsTargetHighlight
