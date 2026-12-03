import { splitImageBridgeBlock } from "@shared/bridge/constants"
import { shownConsentSuggestion } from "@shared/consentSuggestion"
import React, { useMemo } from "react"
import ChatTextArea from "@/components/chat/ChatTextArea"
import QuotedMessagePreview from "@/components/chat/QuotedMessagePreview"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { UiServiceClient } from "@/services/grpc-client"
import { BUTTON_CONFIGS, getButtonConfigFromState } from "../../shared/buttonConfig"
import { ChatState, MessageHandlers, ScrollBehavior } from "../../types/chatTypes"

interface InputSectionProps {
	chatState: ChatState
	messageHandlers: MessageHandlers
	scrollBehavior: ScrollBehavior
	placeholderText: string
	shouldDisableFilesAndImages: boolean
	selectFilesAndImages: () => Promise<void>
}

/**
 * Input section including quoted message preview and chat text area
 */
export const InputSection: React.FC<InputSectionProps> = ({
	chatState,
	messageHandlers,
	scrollBehavior,
	placeholderText,
	shouldDisableFilesAndImages,
	selectFilesAndImages,
}) => {
	const {
		activeQuote,
		setActiveQuote,
		isTextAreaFocused,
		inputValue,
		setInputValue,
		sendingDisabled,
		selectedImages,
		setSelectedImages,
		selectedFiles,
		setSelectedFiles,
		textAreaRef,
		handleFocusChange,
		lastMessage,
		pendingUserMessage,
	} = chatState

	const { isAtBottom, scrollToBottomAuto } = scrollBehavior
	const { turnState, clineMessages, consentSuggestion, consentSuggestionEnabled, mode, currentTaskItem } = useExtensionState()

	/**
	 * Cline Cubed: Send or Enter was pressed and refused. Tells the extension's debug log why: the
	 * button set that locked it, the turn state this panel holds and its last message (plan 11.27, item 3).
	 */
	const reportSendRefused = () => {
		const config = getButtonConfigFromState(clineMessages, turnState, mode)
		const configName = Object.entries(BUTTON_CONFIGS).find(([, candidate]) => candidate === config)?.[0] ?? "(unnamed)"
		const last = clineMessages[clineMessages.length - 1]
		const detail = {
			chat: currentTaskItem?.id ?? "(none)",
			mode,
			buttonSet: configName,
			sendingDisabled,
			allowQueuedSubmit,
			turnState: turnState ? { phase: turnState.phase, anchorTs: turnState.anchorTs, seq: turnState.seq } : "(none)",
			lastMessage: last ? { type: last.type, say: last.say, ask: last.ask, partial: !!last.partial } : "(none)",
			messages: clineMessages.length,
		}
		UiServiceClient.logPanelDebug({ value: `Send refused ${JSON.stringify(detail)}` }).catch(() => {})
	}

	// Cline Cubed: THIS chat's previous prompts for up-arrow history cycling, newest first —
	// derived from the surface's own transcript, so it is per chat by construction and works
	// on chats reopened from history (their rows are rebuilt). Consecutive duplicates
	// collapse, and the bridged-image block is stripped the same way the display strips it.
	const promptHistory = useMemo(() => {
		const prompts: string[] = []
		for (const message of clineMessages) {
			if (message.type === "say" && (message.say === "task" || message.say === "user_feedback") && message.text) {
				const { userText } = splitImageBridgeBlock(message.text)
				const prompt = userText.trim()
				if (prompt && prompts[prompts.length - 1] !== prompt) {
					prompts.push(prompt)
				}
			}
		}
		return prompts.reverse()
	}, [clineMessages])
	const legacyTaskRunning =
		turnState === undefined &&
		(lastMessage?.partial === true || (lastMessage?.type === "say" && lastMessage.say === "api_req_started"))
	const allowQueuedSubmit = turnState?.phase === "streaming" || turnState?.phase === "awaiting_approval" || legacyTaskRunning
	const submitDisabled = sendingDisabled && !allowQueuedSubmit
	// Cline Cubed: the suggested consent reply, shown only in an empty box while the chat waits for a message.
	const suggestedReply = shownConsentSuggestion({
		consentSuggestion,
		enabled: consentSuggestionEnabled !== false,
		inputEmpty: inputValue === "" && selectedImages.length === 0 && selectedFiles.length === 0,
		busy: sendingDisabled || allowQueuedSubmit || !!pendingUserMessage,
	})

	return (
		<>
			{activeQuote && (
				<div style={{ marginBottom: "-12px", marginTop: "10px" }}>
					<QuotedMessagePreview
						isFocused={isTextAreaFocused}
						onDismiss={() => setActiveQuote(null)}
						text={activeQuote}
					/>
				</div>
			)}

			<ChatTextArea
				activeQuote={activeQuote}
				consentSuggestion={suggestedReply}
				inputValue={inputValue}
				onFocusChange={handleFocusChange}
				onHeightChange={() => {
					if (isAtBottom) {
						scrollToBottomAuto()
					}
				}}
				onSelectFilesAndImages={selectFilesAndImages}
				onSend={(text, options) =>
					messageHandlers.handleSendMessage(
						text ?? inputValue,
						selectedImages,
						selectedFiles,
						...(options ? [options] : []),
					)
				}
				onSendRefused={reportSendRefused}
				placeholderText={placeholderText}
				promptHistory={promptHistory}
				ref={textAreaRef}
				selectedFiles={selectedFiles}
				selectedImages={selectedImages}
				sendingDisabled={submitDisabled}
				setInputValue={setInputValue}
				setSelectedFiles={setSelectedFiles}
				setSelectedImages={setSelectedImages}
				shouldDisableFilesAndImages={shouldDisableFilesAndImages}
			/>
		</>
	)
}
