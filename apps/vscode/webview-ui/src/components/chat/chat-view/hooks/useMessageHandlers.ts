import type { ClineMessage } from "@shared/ExtensionMessage"
import { EmptyRequest, KeyValuePair, StringRequest } from "@shared/proto/cline/common"
import { PlanActMode } from "@shared/proto/cline/state"
import { AskResponseRequest, NewTaskRequest } from "@shared/proto/cline/task"
import { IntentEvent } from "@shared/proto/cline/ui"
import { useCallback, useRef } from "react"
import { getHeldChatProfile } from "@/components/chat/heldChatProfile"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { RemoteControlServiceClient, SlashServiceClient, TaskServiceClient, UiServiceClient } from "@/services/grpc-client"
import { checkExtensionAnswersSend } from "@/utils/extensionAnswers"
import { OPEN_REMOTE_CONTROL_SETTINGS } from "../../remoteControlEvents"
import type { ButtonActionType } from "../shared/buttonConfig"
import type { ChatState, MessageHandlers } from "../types/chatTypes"

/**
 * Custom hook for managing message handlers
 * Handles sending messages, button clicks, and task management
 */
export function useMessageHandlers(messages: ClineMessage[], chatState: ChatState): MessageHandlers {
	const {
		activeTaskId,
		backgroundCommandRunning,
		turnState,
		getSurfaceBoundTaskId,
		setSurfaceBoundTaskId,
		showNewChatHomeLocally,
		mode,
		autoApprovalSettings,
	} = useExtensionState()

	// Cline Cubed: stamp a chat-bound request with THIS surface's bound session so the host
	// routes it to the right conversation (Claude Code's per-session model).
	const askWithSession = (request: ReturnType<typeof AskResponseRequest.create>) => {
		request.sessionId = getSurfaceBoundTaskId() ?? ""
		return TaskServiceClient.askResponse(request)
	}
	const {
		setInputValue,
		activeQuote,
		setActiveQuote,
		setSelectedImages,
		setSelectedFiles,
		sendingDisabled,
		setSendingDisabled,
		enableButtons,
		setEnableButtons,
		setPendingUserMessage,
		setPendingResponse,
		clineAsk,
		lastMessage,
	} = chatState
	const cancelInFlightRef = useRef(false)
	const pendingResponseIdRef = useRef(0)

	// Closes THIS panel's chat and leaves the panel on the new-chat home: the in-chat close, and `/new`.
	const closeThisChat = useCallback(async () => {
		setActiveQuote(null)
		// Drop any unconfirmed optimistic message: if it lingered past an explicit
		// New Task, withPendingUserMessage would re-inject the old task (and its
		// attachments) into the freshly cleared transcript, leaving the chat stuck
		// on the previous task (#12924).
		setPendingUserMessage(undefined)
		setPendingResponse(undefined)
		// Cline Cubed: the close belongs to THIS chat. Go home locally and at once (the user's
		// action happened here), and end THIS surface's session by id — clearTask ends whichever
		// session is FOCUSED, which with several chats open can be a different chat entirely.
		const closingSessionId = getSurfaceBoundTaskId()
		showNewChatHomeLocally()
		if (typeof closingSessionId === "string") {
			await TaskServiceClient.closeTaskSession(StringRequest.create({ value: closingSessionId }))
		} else if (window.__CLINE_CUBED_SURFACE_ID__ === undefined) {
			// Single-chat hosts (no surface routing): closing means "clear the focused task",
			// and the focused task is the only chat there is — so its id is sent explicitly.
			// Sessions end only by named id; an id-less clearTask clears the view and ends
			// nothing (no session action without a session id, 2026-08-31).
			await TaskServiceClient.clearTask(StringRequest.create({ value: activeTaskId ?? "" }))
		}
		// Cline Cubed: a surface WITH a routing id but NO bound session is a Home, and closing a
		// Home ends nothing — no RPC goes out. Bare clearTask here ended the ACTIVE session, so
		// closing an empty home killed a running chat on some OTHER surface, whose next message
		// then silently started a new session (the 2026-08-30 silent-fork incident).
	}, [setActiveQuote, setPendingUserMessage, setPendingResponse, activeTaskId, getSurfaceBoundTaskId, showNewChatHomeLocally])

	// Handle sending a message
	const handleSendMessage = useCallback(
		async (text: string, images: string[], files: string[], options?: { fromSlashMenu?: boolean }) => {
			// `/new`, with or without text after it: this chat closes as "+" closes it, and what follows
			// the command (with any attachments) starts the new chat. Read before a quote is prepended,
			// so a quote never turns the command into text for the model.
			const newCommand = /^\/new(?:\s+([\s\S]*))?$/.exec(text.trim())
			const startFresh = newCommand !== null
			let messageToSend = startFresh ? (newCommand[1] ?? "").trim() : text.trim()
			const hasContent = messageToSend || images.length > 0 || files.length > 0
			// The closed chat's messages and turn no longer describe this panel once `/new` has run.
			const shownMessages = startFresh ? [] : messages
			const shownTurnState = startFresh ? undefined : turnState
			// Diagnostic: what handleSendMessage actually received, and the state that decides which
			// send branch (if any) can run.
			UiServiceClient.logPanelDebug({
				value: `handleSendMessage enter ${JSON.stringify({
					rawLen: text.length,
					trimmedLen: messageToSend.length,
					hasContent: !!hasContent,
					fromSlashMenu: options?.fromSlashMenu === true,
					turnPhase: turnState?.phase ?? "(none)",
					clineAsk: clineAsk ?? "(none)",
					messages: messages.length,
					lastSay: messages[messages.length - 1]?.say ?? "(none)",
					lastPartial: messages[messages.length - 1]?.partial === true,
					images: images.length,
					files: files.length,
				})}`,
			}).catch(() => {})

			// Prepend the active quote if it exists
			if (activeQuote && hasContent) {
				const prefix = "[context] \n> "
				const formattedQuote = activeQuote
				const suffix = "\n[/context] \n\n"
				messageToSend = `${prefix} ${formattedQuote} ${suffix} ${messageToSend}`
			}

			// `/delete`: the extension decides. It refuses a running or shared chat with a line in it, says
			// so when this panel holds no chat, and otherwise asks once and deletes, leaving this panel on
			// the new-chat home. Never sent to the model. With text after it, nothing is deleted: the typed
			// text stays in the box and the extension adds a line saying to type the command on its own.
			const deleteCommand = /^\/delete(?:\s+([\s\S]*))?$/.exec(text.trim())
			if (deleteCommand !== null) {
				const textAfter = (deleteCommand[1] ?? "").trim()
				if (!textAfter) {
					if (!options?.fromSlashMenu) {
						setInputValue("")
					}
					setActiveQuote(null)
				}
				const bound = getSurfaceBoundTaskId()
				const chatId =
					typeof bound === "string"
						? bound
						: window.__CLINE_CUBED_SURFACE_ID__ === undefined
							? (activeTaskId ?? "")
							: ""
				await TaskServiceClient.deleteChatFromCommand(KeyValuePair.create({ key: chatId, value: textAfter })).catch(
					(err) => console.error("Failed to delete this chat:", err),
				)
				return
			}

			// `/notify` and `/notifications`: the extension switches "Notify me", one setting for every
			// chat, and says in the chat what it is now (VS Code's own message when this panel holds no
			// chat). Never sent to the model. With text after it, nothing switches: the typed text stays
			// in the box and the extension adds a line saying to type the command on its own.
			const notifyCommand = /^\/(?:notify|notifications)(?:\s+([\s\S]*))?$/.exec(text.trim())
			if (notifyCommand !== null) {
				const textAfter = (notifyCommand[1] ?? "").trim()
				if (!textAfter) {
					if (!options?.fromSlashMenu) {
						setInputValue("")
					}
					setActiveQuote(null)
				}
				const bound = getSurfaceBoundTaskId()
				const chatId =
					typeof bound === "string"
						? bound
						: window.__CLINE_CUBED_SURFACE_ID__ === undefined
							? (activeTaskId ?? "")
							: ""
				await TaskServiceClient.toggleNotifyFromCommand(KeyValuePair.create({ key: chatId, value: textAfter })).catch(
					(err) => console.error("Failed to switch Notify me:", err),
				)
				return
			}

			// `/new`: this chat closes first. With nothing after the command the panel is left on an empty
			// new chat; otherwise the rest is sent below as the new chat's first message.
			if (startFresh) {
				if (!hasContent && !options?.fromSlashMenu) {
					setInputValue("")
				}
				await closeThisChat()
				if (!hasContent) {
					return
				}
			}

			// `/remote-control` shares this chat with paired devices, or stops sharing it, as in Claude;
			// sharing turns Remote Control on when it is off. It must never reach the model as text: an
			// unrecognized slash command arrives verbatim and the model improvises a reply in place of
			// anything happening. The extension leaves a quiet line in the chat saying what changed. With
			// no relay set up, or no chat yet, the Remote Control popover opens at Relay settings instead.
			if (messageToSend === "/remote-control") {
				UiServiceClient.logPanelDebug({
					value: `Remote Control command received ${JSON.stringify({ fromSlashMenu: options?.fromSlashMenu === true })}`,
				}).catch(() => {})
				// A command run from the slash menu must not wipe a message the user typed alongside it.
				if (!options?.fromSlashMenu) {
					setInputValue("")
				}
				setActiveQuote(null)
				const chatId = getSurfaceBoundTaskId() ?? activeTaskId ?? ""
				const result = await RemoteControlServiceClient.toggleChatSharing(StringRequest.create({ value: chatId })).catch(
					(err) => {
						UiServiceClient.logPanelDebug({ value: `Remote Control toggle failed ${String(err)}` }).catch(() => {})
						console.error("Failed to share this chat:", err)
						return undefined
					},
				)
				UiServiceClient.logPanelDebug({
					value: `Remote Control toggle result ${JSON.stringify({
						shared: result?.shared,
						needsSetup: result?.needsSetup,
						error: result?.error,
					})}`,
				}).catch(() => {})
				if (result?.needsSetup) {
					window.dispatchEvent(new CustomEvent(OPEN_REMOTE_CONTROL_SETTINGS))
				}
				return
			}

			// Intercept the built-in compaction commands when an active task exists.
			// `/compact` (and its aliases `/smol` and `/newtask`) must run a real
			// SDK manual compaction via the condense RPC — sending the literal
			// text to the model would make it improvise a fake summary instead of
			// compacting the context window (CLINE-2503). `/newtask` aliases
			// compaction because condensing achieves its goal (continue working
			// with a fresh, summarized context) without the legacy new_task tool.
			// With no active task there is nothing to compact, so fall through to
			// normal new-task handling.
			if (
				shownMessages.length > 0 &&
				(messageToSend === "/compact" || messageToSend === "/smol" || messageToSend === "/newtask")
			) {
				// Clear the input before awaiting the RPC — condense resolves only
				// after compaction finishes, and the typed command lingering in the
				// field the whole time reads as if the send didn't register. A command
				// run from the slash menu keeps any message typed alongside it.
				if (!options?.fromSlashMenu) {
					setInputValue("")
				}
				setActiveQuote(null)
				await SlashServiceClient.condense(StringRequest.create({ value: "compact" })).catch((err) =>
					console.error("Failed to compact task:", err),
				)
				if ("disableAutoScrollRef" in chatState) {
					;(chatState as any).disableAutoScrollRef.current = false
				}
				return
			}

			if (hasContent) {
				console.log("[ChatView] handleSendMessage - Sending message:", messageToSend)
				let messageSent = false
				const trackPromptSubmitted = (hasActiveTask: boolean) => {
					UiServiceClient.trackIntent(
						IntentEvent.create({
							action: "prompt_submitted",
							source: "chat_submit",
							hasText: messageToSend.length > 0,
							hasImages: images.length > 0,
							hasFiles: files.length > 0,
							hasActiveTask,
							textLength: messageToSend.length,
						}),
					).catch((error) => console.error("Failed to track prompt submit:", error))
				}
				const clearSentMessageState = () => {
					setInputValue("")
					setActiveQuote(null)
					setSendingDisabled(true)
					setSelectedImages([])
					setSelectedFiles([])
					setEnableButtons(false)
				}
				const restorePendingMessageState = () => {
					setInputValue(text)
					setActiveQuote(activeQuote)
					setSendingDisabled(sendingDisabled)
					setSelectedImages(images)
					setSelectedFiles(files)
					setEnableButtons(enableButtons)
				}
				// Cline Cubed: if the extension is not answering this view (its host restarted), the send
				// below never returns and would lose the message without a word. The typed text goes back
				// in the box, unless something new has been typed there since, and the chat says why.
				checkExtensionAnswersSend(() => {
					setInputValue((current) => (current.trim() ? current : text))
					setSelectedImages((current) => (current.length ? current : images))
					setSelectedFiles((current) => (current.length ? current : files))
					setSendingDisabled(false)
					setEnableButtons(enableButtons)
				})
				const beginPendingResponse = (pendingMessage?: ClineMessage) => {
					const id = ++pendingResponseIdRef.current
					// A follow-up submitted during an active stream is queued/steering feedback.
					// The authoritative streaming UI is already current, so forcing a loader could
					// duplicate it alongside content that is still visibly streaming.
					if (shownTurnState?.phase !== "streaming") {
						setPendingResponse({
							id,
							turnStateSeq: shownTurnState?.seq,
							messageCount: shownMessages.length,
						})
					}
					const optimisticMessage = pendingMessage
						? {
								afterTs: Math.max(0, ...shownMessages.map((message) => message.ts)),
								message: pendingMessage,
							}
						: undefined
					if (optimisticMessage) {
						setPendingUserMessage(optimisticMessage)
					}
					return { id, optimisticMessage }
				}
				const rollbackPendingResponse = (
					id: number,
					optimisticMessage: ReturnType<typeof beginPendingResponse>["optimisticMessage"],
				) => {
					setPendingResponse((current) => (current?.id === id ? undefined : current))
					if (optimisticMessage) {
						setPendingUserMessage((current) => (current === optimisticMessage ? undefined : current))
					}
				}
				const sendAskResponseWithPendingState = async (
					request: ReturnType<typeof AskResponseRequest.create>,
					options: { showPendingMessage?: boolean } = {},
				) => {
					trackPromptSubmitted(true)
					clearSentMessageState()
					const { id, optimisticMessage } = beginPendingResponse(
						options.showPendingMessage
							? {
									ts: Date.now(),
									type: "say",
									say: "user_feedback",
									text: request.text ?? "",
									images: request.images,
									files: request.files,
									partial: false,
								}
							: undefined,
					)
					try {
						// Cline Cubed: stamp the request with THIS surface's bound session so
						// the host routes it to the right conversation (Claude Code's model).
						request.sessionId = getSurfaceBoundTaskId() ?? ""
						await TaskServiceClient.askResponse(request)
					} catch (error) {
						rollbackPendingResponse(id, optimisticMessage)
						restorePendingMessageState()
						throw error
					}
				}

				if (shownMessages.length === 0 && !startFresh && getSurfaceBoundTaskId()) {
					// Cline Cubed: this surface is BOUND to a chat whose transcript has not arrived yet —
					// one just opened from the history list, or adopted into this surface a moment ago.
					// Zero messages means "not loaded", never "does not exist": reply into the bound chat
					// and let the host revive it. Starting a new chat here is how a person ends up in a
					// different conversation from the one they opened, with the one they opened still in
					// history and everything they were doing somewhere else.
					await sendAskResponseWithPendingState(
						AskResponseRequest.create({
							responseType: "messageResponse",
							text: messageToSend,
							images,
							files,
						}),
						{ showPendingMessage: true },
					)
					messageSent = true
				} else if (shownMessages.length === 0) {
					// Cline Cubed: a profile chosen in this panel before it had a chat goes to the new chat.
					const heldProfile = getHeldChatProfile()
					const request = NewTaskRequest.create({
						text: messageToSend,
						images,
						files,
						...(heldProfile && {
							chatProfile: heldProfile.name,
							...(heldProfile.effort && { chatProfileEffort: heldProfile.effort }),
						}),
						// Cline Cubed: each chat has its own mode. The new chat starts in the mode this
						// panel shows, which the person may have chosen before the chat existed.
						...(mode !== undefined && {
							taskSettings: {
								mode: mode === "plan" ? PlanActMode.PLAN : PlanActMode.ACT,
								...(autoApprovalSettings?.actions && {
									autoApprovalSettings: {
										version: autoApprovalSettings.version ?? 1,
										actions: {
											readFiles: !!autoApprovalSettings.actions.readFiles,
											editFiles: !!autoApprovalSettings.actions.editFiles,
											executeSafeCommands: !!autoApprovalSettings.actions.executeSafeCommands,
											useBrowser: !!autoApprovalSettings.actions.useBrowser,
											useMcp: !!autoApprovalSettings.actions.useMcp,
										},
									},
								}),
							},
						}),
					})
					clearSentMessageState()
					trackPromptSubmitted(false)
					const { id, optimisticMessage } = beginPendingResponse({
						ts: Date.now(),
						type: "say",
						say: "task",
						text: messageToSend,
						images,
						files,
						partial: false,
					})
					try {
						const response = await TaskServiceClient.newTask(request)
						// Cline Cubed: bind this surface to the task it just created so its
						// broadcasts render HERE and no other open chat surface switches to it.
						const newTaskId = response?.value
						if (newTaskId) {
							setSurfaceBoundTaskId(newTaskId)
						}
					} catch (error) {
						rollbackPendingResponse(id, optimisticMessage)
						restorePendingMessageState()
						throw error
					}
					messageSent = true
				} else if (turnState?.phase === "awaiting_approval") {
					await sendAskResponseWithPendingState(
						AskResponseRequest.create({
							responseType: "noButtonClicked",
							text: messageToSend,
							images,
							files,
						}),
					)
					messageSent = true
				} else if (clineAsk) {
					// For resume_task and resume_completed_task, use yesButtonClicked to match Resume button behavior
					// This ensures Enter key and Resume button work identically
					if (clineAsk === "resume_task" || clineAsk === "resume_completed_task") {
						// Resuming a task opened from history rebuilds the SDK session before the
						// extension echoes say:user_feedback, so without an optimistic bubble the
						// user's message would not appear until the (slow) resume finishes — the
						// chat would show only the Thinking loader in the meantime.
						await sendAskResponseWithPendingState(
							AskResponseRequest.create({
								responseType: "yesButtonClicked",
								text: messageToSend,
								images,
								files,
							}),
							{ showPendingMessage: turnState?.phase !== "streaming" },
						)
						messageSent = true
					} else {
						// All other ask types use messageResponse
						switch (clineAsk) {
							case "followup":
							case "plan_mode_respond":
							case "tool":
							case "browser_action_launch":
							case "command":
							case "command_output":
							case "use_mcp_server":
							case "use_subagents":
							case "completion_result":
							case "mistake_limit_reached":
							case "api_req_failed":
							case "new_task":
							case "condense":
							case "report_bug": {
								// Most askResponse sends need a temporary webview-only user bubble because the
								// extension will not echo the user's message until later. Active follow-up
								// questions are the exception: they are backed by the SDK's pending ask_question
								// resolver. When the user types a freeform answer instead of clicking one of the
								// option buttons, that resolver consumes the response before normal follow-up
								// routing and immediately appends the real say:user_feedback row. If we also add
								// an optimistic pending row here, the chat shows the same answer twice.
								const showPendingMessage = clineAsk !== "followup" && turnState?.phase !== "streaming"

								await sendAskResponseWithPendingState(
									AskResponseRequest.create({
										responseType: "messageResponse",
										text: messageToSend,
										images,
										files,
									}),
									{ showPendingMessage },
								)
								messageSent = true
								break
							}
						}
					}
				} else if (messages.length > 0) {
					// No clineAsk set, but there is an existing conversation. Route this to the
					// active session as a follow-up when either:
					//
					//   1. The authoritative turnState says the conversation is continuable —
					//      phases "completed" / "awaiting_followup" (the agent finished or is
					//      waiting for the user) or "streaming" (interrupt with feedback). The SDK
					//      does not emit a trailing ask:"completion_result", so clineAsk is
					//      undefined even when the user can keep talking; turnState is the source
					//      of truth.
					//   2. Legacy fallback (no turnState): the task looks actively running from the
					//      message tail.
					const lastMessage = messages[messages.length - 1]
					const isTaskRunning =
						lastMessage.partial === true || (lastMessage.type === "say" && lastMessage.say === "api_req_started")
					const turnAllowsFollowup =
						turnState?.phase === "completed" ||
						turnState?.phase === "awaiting_followup" ||
						turnState?.phase === "streaming" ||
						// A chat resumed after a reload sits at "idle" with no pending ask once a slash
						// command (e.g. the Remote Control toggle) has appended its notice. A text send
						// into that existing conversation must still resume it, not be dropped.
						turnState?.phase === "idle"

					if (turnAllowsFollowup || isTaskRunning) {
						// Continue the conversation / interrupt with feedback.
						await sendAskResponseWithPendingState(
							AskResponseRequest.create({
								responseType: "messageResponse",
								text: messageToSend,
								images,
								files,
							}),
							{
								showPendingMessage: turnState?.phase === "completed" || turnState?.phase === "awaiting_followup",
							},
						)
						messageSent = true
					}
				}

				// New tasks clear optimistically before the RPC; the repeated success cleanup is idempotent.
				if (messageSent) {
					clearSentMessageState()

					// Reset auto-scroll
					if ("disableAutoScrollRef" in chatState) {
						;(chatState as any).disableAutoScrollRef.current = false
					}
				}
			}
		},
		[
			messages,
			clineAsk,
			turnState,
			activeQuote,
			setInputValue,
			setActiveQuote,
			sendingDisabled,
			setSendingDisabled,
			setSelectedImages,
			setSelectedFiles,
			enableButtons,
			setEnableButtons,
			setPendingUserMessage,
			setPendingResponse,
			chatState,
			getSurfaceBoundTaskId,
			setSurfaceBoundTaskId,
			activeTaskId,
			closeThisChat,
		],
	)

	// Start a new task
	const startNewTask = useCallback(async () => {
		UiServiceClient.trackIntent(
			IntentEvent.create({
				action: "new_task_clicked",
				source: "chat_new_task",
				hasActiveTask: messages.length > 0,
			}),
		).catch((error) => console.error("Failed to track new task click:", error))
		await closeThisChat()
	}, [messages.length, closeThisChat])

	// Clear input state helper
	const clearInputState = useCallback(() => {
		setInputValue("")
		setActiveQuote(null)
		setSelectedImages([])
		setSelectedFiles([])
	}, [setInputValue, setActiveQuote, setSelectedImages, setSelectedFiles])

	// Execute button action based on type
	const executeButtonAction = useCallback(
		async (actionType: ButtonActionType, text?: string, images?: string[], files?: string[]) => {
			const trimmedInput = text?.trim()
			const hasContent = trimmedInput || (images && images.length > 0) || (files && files.length > 0)

			switch (actionType) {
				case "retry":
					// For API retry (api_req_failed), always send simple approval without content
					await askWithSession(
						AskResponseRequest.create({
							responseType: "yesButtonClicked",
						}),
					)
					clearInputState()
					break
				case "approve":
					if (hasContent) {
						await askWithSession(
							AskResponseRequest.create({
								responseType: "yesButtonClicked",
								text: trimmedInput,
								images: images,
								files: files,
							}),
						)
					} else {
						await askWithSession(
							AskResponseRequest.create({
								responseType: "yesButtonClicked",
							}),
						)
					}
					clearInputState()
					break

				case "reject":
					if (hasContent) {
						await askWithSession(
							AskResponseRequest.create({
								responseType: "noButtonClicked",
								text: trimmedInput,
								images: images,
								files: files,
							}),
						)
					} else {
						await askWithSession(
							AskResponseRequest.create({
								responseType: "noButtonClicked",
							}),
						)
					}
					clearInputState()
					break

				case "proceed":
					if (hasContent) {
						await askWithSession(
							AskResponseRequest.create({
								responseType: "yesButtonClicked",
								text: trimmedInput,
								images: images,
								files: files,
							}),
						)
					} else {
						await askWithSession(
							AskResponseRequest.create({
								responseType: "yesButtonClicked",
							}),
						)
					}
					clearInputState()
					break

				case "proceed_while_running":
					// Detach the running foreground terminal command: the agent
					// receives the partial output plus a log file path for the
					// rest, and the command keeps running in the terminal.
					await TaskServiceClient.proceedWhileRunningCommand(EmptyRequest.create({})).catch((err) =>
						console.error("Failed to proceed while running:", err),
					)
					break

				case "new_task":
					if (clineAsk === "new_task") {
						await TaskServiceClient.newTask(
							NewTaskRequest.create({
								text: lastMessage?.text,
								images: [],
								files: [],
							}),
						)
					} else {
						await startNewTask()
					}
					break

				case "cancel": {
					if (cancelInFlightRef.current) {
						return
					}
					cancelInFlightRef.current = true
					setSendingDisabled(true)
					setEnableButtons(false)
					try {
						if (backgroundCommandRunning) {
							await TaskServiceClient.cancelBackgroundCommand(EmptyRequest.create({})).catch((err) =>
								console.error("Failed to cancel background command:", err),
							)
						}
						// Cline Cubed: cancel THIS surface's chat — chats run side by side, so the
						// request names its session (like askResponse) rather than letting the
						// host abort whichever chat is active.
						await TaskServiceClient.cancelTask(StringRequest.create({ value: getSurfaceBoundTaskId() ?? "" }))
					} finally {
						cancelInFlightRef.current = false
						// Clear any pending state that might interfere with resume
						setSendingDisabled(false)
						setEnableButtons(true)
					}
					break
				}

				case "utility":
					switch (clineAsk) {
						case "condense":
							await SlashServiceClient.condense(StringRequest.create({ value: lastMessage?.text })).catch((err) =>
								console.error(err),
							)
							break
						case "report_bug":
							await SlashServiceClient.reportBug(StringRequest.create({ value: lastMessage?.text })).catch((err) =>
								console.error(err),
							)
							break
					}
					break
			}

			if ("disableAutoScrollRef" in chatState) {
				;(chatState as any).disableAutoScrollRef.current = false
			}
		},
		[
			clineAsk,
			lastMessage,
			messages,
			clearInputState,
			handleSendMessage,
			startNewTask,
			chatState,
			backgroundCommandRunning,
			setSendingDisabled,
			setEnableButtons,
		],
	)

	// Handle task close button click
	const handleTaskCloseButtonClick = useCallback(() => {
		startNewTask()
	}, [startNewTask])

	return {
		handleSendMessage,
		executeButtonAction,
		handleTaskCloseButtonClick,
		startNewTask,
	}
}
