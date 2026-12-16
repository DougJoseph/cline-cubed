import type { ClineMessage, TurnPhase } from "@shared/ExtensionMessage"

/** What a banner can be about. */
export type ChatNoticeKind = "approval" | "question" | "finished" | "error" | "commandRunning"

/** The words a banner starts with. A banner names the event and the chat, never the chat's content. */
export const CHAT_NOTICE_LABELS: Record<ChatNoticeKind, string> = {
	approval: "Approval needed",
	question: "Question for you",
	finished: "Finished",
	error: "Stopped on an error",
	commandRunning: "Command still running after 30 seconds",
}

/** How long an auto-approved command runs before a banner says it is still running. */
export const COMMAND_RUNNING_MS = 30_000

/** The longest chat name a banner shows before shortening it. */
const NAME_MAX = 60

export interface ChatNotifierOptions {
	/** The "Notify me" setting. */
	enabled: () => boolean
	/** Whether this VS Code window is the app in front. */
	windowFocused: () => boolean
	/** Whether the chat is on screen in this window. */
	onScreen: (sessionId: string) => boolean
	/** The chat's shown name. */
	chatName: (sessionId: string) => Promise<string>
	/** Shows one banner. */
	show: (title: string, body: string) => Promise<void>
	/**
	 * Tells paired devices of the event, for a chat shared to them: the event and the chat's name, never
	 * its content. Called whether or not the person can see the chat here, since they may be away from
	 * this computer with the chat still in front.
	 */
	toDevices?: (sessionId: string, kind: ChatNoticeKind, name: string) => Promise<void>
	/** Where a banner that could not be shown is recorded. */
	logFailure: (text: string) => void
}

/**
 * Turns a chat's events into banners for the person who cannot see the chat: VS Code is not the app
 * in front, or the chat is not on screen. Each window runs its own, and hears only the chats whose
 * sessions run in it, so a chat is never announced twice.
 */
export class ChatNotifier {
	/** Per chat: the phase and the message it was about, as last announced or passed over. */
	private readonly lastPhase = new Map<string, string>()
	/** Per auto-approved command still running (`chat:ts`): its timer. */
	private readonly commandTimers = new Map<string, ReturnType<typeof setTimeout>>()

	constructor(private readonly options: ChatNotifierOptions) {}

	/** A chat's turn phase changed. A phase not tied to a chat (no id) is never announced. */
	phaseChanged(sessionId: string | undefined, phase: TurnPhase, anchorTs?: number): void {
		if (!sessionId) {
			return
		}
		if (phase !== "streaming") {
			// An approval asked for, or the turn over: no command of this chat is running unattended.
			this.cancelCommandTimers(sessionId)
		}
		const key = `${phase}:${anchorTs ?? ""}`
		if (this.lastPhase.get(sessionId) === key) {
			return
		}
		this.lastPhase.set(sessionId, key)
		const kind = noticeForPhase(phase, anchorTs)
		if (kind) {
			void this.notify(sessionId, kind)
		}
	}

	/** Messages a chat added. A command row that is still running starts its 30-second clock. */
	messagesAdded(sessionId: string | undefined, messages: ClineMessage[]): void {
		if (!sessionId) {
			return
		}
		for (const message of messages) {
			if (message.type !== "say" || message.say !== "command") {
				continue
			}
			const key = `${sessionId}:${message.ts}`
			if (message.commandCompleted || message.partial === false) {
				this.clearTimer(key)
				continue
			}
			if (!this.commandTimers.has(key)) {
				this.commandTimers.set(
					key,
					setTimeout(() => {
						this.commandTimers.delete(key)
						void this.notify(sessionId, "commandRunning")
					}, COMMAND_RUNNING_MS),
				)
			}
		}
	}

	dispose(): void {
		for (const timer of this.commandTimers.values()) {
			clearTimeout(timer)
		}
		this.commandTimers.clear()
	}

	private cancelCommandTimers(sessionId: string): void {
		for (const key of [...this.commandTimers.keys()]) {
			if (key.startsWith(`${sessionId}:`)) {
				this.clearTimer(key)
			}
		}
	}

	private clearTimer(key: string): void {
		const timer = this.commandTimers.get(key)
		if (timer) {
			clearTimeout(timer)
			this.commandTimers.delete(key)
		}
	}

	/**
	 * Tells paired devices, then shows a banner unless the person can see the chat; neither while the
	 * setting is off. A failure never reaches the chat.
	 */
	private async notify(sessionId: string, kind: ChatNoticeKind): Promise<void> {
		try {
			if (!this.options.enabled()) {
				return
			}
			let name = (await this.options.chatName(sessionId).catch(() => "")).trim().replace(/\s+/g, " ")
			if (name.length > NAME_MAX) {
				name = `${name.slice(0, NAME_MAX - 1)}…`
			}
			if (this.options.toDevices) {
				await this.options.toDevices(sessionId, kind, name).catch((error) => {
					this.options.logFailure(
						`A notice could not be sent to paired devices (${kind}): ${error instanceof Error ? error.message : String(error)}`,
					)
				})
			}
			if (this.options.windowFocused() && this.options.onScreen(sessionId)) {
				return
			}
			await this.options.show("Cline Cubed", `${CHAT_NOTICE_LABELS[kind]}: ${name || "Untitled chat"}`)
		} catch (error) {
			this.options.logFailure(
				`A notification could not be shown (${kind}): ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}
}

/** The banner a phase calls for. `awaiting_followup` tied to a message is a question; without one, the turn ended. */
function noticeForPhase(phase: TurnPhase, anchorTs: number | undefined): ChatNoticeKind | undefined {
	switch (phase) {
		case "awaiting_approval":
			return "approval"
		case "awaiting_followup":
			return anchorTs !== undefined ? "question" : "finished"
		case "completed":
			return "finished"
		case "error":
			return "error"
		default:
			return undefined
	}
}
