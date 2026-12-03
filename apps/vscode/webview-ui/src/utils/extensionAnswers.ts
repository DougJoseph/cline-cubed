import { useSyncExternalStore } from "react"
import { UiServiceClient } from "@/services/grpc-client"

/**
 * Cline Cubed: whether the extension is still answering this chat view.
 *
 * When the extension host exits, VS Code can leave a chat's view on screen with nothing behind it: a
 * request from it is never answered, so a sent message would vanish without a word. A send's own request
 * can take as long as the turn it starts, so it cannot be timed; instead a request the extension answers
 * at once is sent beside it. If that is not answered in `ANSWER_MS`, the chat says so, and the check goes
 * on until the extension answers again, when the notice goes away.
 */

const ANSWER_MS = 5_000
const RETRY_MS = 3_000
const GIVE_UP_MS = 120_000

let notAnswering = false
let watching = false
const listeners = new Set<() => void>()

function setNotAnswering(value: boolean): void {
	if (notAnswering !== value) {
		notAnswering = value
		for (const listener of listeners) {
			listener()
		}
	}
}

/** Whether the extension has stopped answering this view. */
export function useExtensionNotAnswering(): boolean {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		() => notAnswering,
	)
}

/** True when the extension answers within `ms`. */
function answersWithin(ms: number, why: string): Promise<boolean> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(false), ms)
		UiServiceClient.logPanelDebug({ value: `checking the extension answers: ${why}` }).then(
			() => {
				clearTimeout(timer)
				resolve(true)
			},
			() => {
				clearTimeout(timer)
				resolve(false)
			},
		)
	})
}

/**
 * Checks, beside a send, that the extension is answering. `onNotAnswering` runs once if it is not, so
 * the caller can put the message back in the box.
 */
export function checkExtensionAnswersSend(onNotAnswering: () => void): void {
	if (watching) {
		return
	}
	watching = true
	void (async () => {
		try {
			if (await answersWithin(ANSWER_MS, "a message was sent")) {
				return
			}
			setNotAnswering(true)
			onNotAnswering()
			const startedAt = Date.now()
			while (Date.now() - startedAt < GIVE_UP_MS) {
				await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
				if (await answersWithin(ANSWER_MS, "still waiting for an answer")) {
					setNotAnswering(false)
					return
				}
			}
		} finally {
			watching = false
		}
	})()
}

/** For tests: back to the state a new view starts in. */
export function resetExtensionAnswers(): void {
	watching = false
	setNotAnswering(false)
}
