import type { ClineMessage } from "@shared/ExtensionMessage"
import type { HistoryItem } from "@shared/HistoryItem"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { autoNameChatInBackground } from "@/core/chat-naming/autoNameChat"
import type { StateManager } from "@/core/storage/StateManager"
import { isDirectory } from "@/utils/fs"
import { PROVIDER_FAILURE_ERROR_TYPE, PROVIDER_FAILURE_PHASE } from "./provider-failure-telemetry"
import { SdkTaskStartCoordinator, type SdkTaskStartCoordinatorOptions } from "./sdk-task-start-coordinator"

vi.mock("@/shared/services/Logger", () => ({
	Logger: {
		debug: vi.fn(),
		error: vi.fn(),
		log: vi.fn(),
		warn: vi.fn(),
	},
}))

vi.mock("@/utils/fs", () => ({
	isDirectory: vi.fn(),
}))

vi.mock("@/core/chat-naming/autoNameChat", () => ({
	autoNameChatInBackground: vi.fn(),
}))

/** The messages a task proxy holds, from the fixture's narrowly typed record of the task set. */
const shownMessages = (task: unknown): ClineMessage[] | undefined =>
	(
		task as { messageStateHandler?: { getClineMessages(): ClineMessage[] } } | undefined
	)?.messageStateHandler?.getClineMessages()

describe("SdkTaskStartCoordinator", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		vi.mocked(isDirectory).mockResolvedValue(false)
	})

	describe("chat naming", () => {
		it("fires the naming request for a new chat after the turn is dispatched, storing through the rename path", async () => {
			const { coordinator, options } = makeCoordinator()

			const sessionId = await coordinator.initTask("How do I best kill a pumpkin?")

			expect(autoNameChatInBackground).toHaveBeenCalledTimes(1)
			const call = vi.mocked(autoNameChatInBackground).mock.calls[0][0]
			expect(call.sessionId).toBe(sessionId)
			expect(call.prompt).toBe("How do I best kill a pumpkin?")
			expect(call.mode).toBe("act")
			expect(call.applyName).toBe(options.applyGeneratedChatName)
			// The turn was already on its way when the request was fired.
			expect(options.sessions.fireAndForgetSend.mock.invocationCallOrder[0]).toBeLessThan(
				vi.mocked(autoNameChatInBackground).mock.invocationCallOrder[0],
			)
		})

		it("uses the channel the chat is in", async () => {
			const { coordinator } = makeCoordinator({ mode: "plan" })

			await coordinator.initTask("Plan the pumpkin")

			expect(vi.mocked(autoNameChatInBackground).mock.calls[0][0].mode).toBe("plan")
		})

		it("makes no request when the setting is off", async () => {
			const { coordinator } = makeCoordinator({ autoNameChats: false })

			await coordinator.initTask("Kill a pumpkin")

			expect(autoNameChatInBackground).not.toHaveBeenCalled()
		})

		it("does not name a chat resumed from history", async () => {
			const { coordinator } = makeCoordinator()

			await coordinator.reinitExistingTaskFromId("task-1")

			expect(autoNameChatInBackground).not.toHaveBeenCalled()
		})
	})

	it("stamps the new session's own turn phase to streaming before the early state post", async () => {
		// The chat's snapshot reads the PER-SESSION turn phase, and the early state post exists
		// to show the thinking indicator before the (potentially slow) session startup settles.
		// So the phase must be stamped on the minted session id, and stamped BEFORE that post —
		// otherwise the whole first turn renders at phase "idle": no thinking indicator, no
		// Cancel control, and a live input.
		const { coordinator, options } = makeCoordinator()

		const sessionId = await coordinator.initTask("hello")

		expect(options.setTurnPhase).toHaveBeenCalledWith("streaming", undefined, sessionId)
		expect(options.setTurnPhase.mock.invocationCallOrder[0]).toBeLessThan(
			options.postStateToWebview.mock.invocationCallOrder[0],
		)
	})

	it("initializes a new task, emits the task message, and sends the resolved prompt", async () => {
		const { coordinator, options, state } = makeCoordinator()

		const sessionId = await coordinator.initTask("hello @file", ["image.png"], ["a.ts"])

		expect(sessionId).toEqual(expect.any(String))
		expect(options.clearTask).toHaveBeenCalledOnce()
		expect(options.sessionConfigBuilder.build).toHaveBeenCalledWith({
			prompt: "hello @file",
			images: ["image.png"],
			files: ["a.ts"],
			historyItem: undefined,
			taskSettings: undefined,
			cwd: "/workspace",
			mode: "act",
		})
		expect(options.buildStartSessionInput).toHaveBeenCalledWith(
			expect.objectContaining({ providerId: "anthropic", modelId: "model", sessionId }),
			expect.objectContaining({
				prompt: "hello @file",
				images: ["image.png"],
				files: ["a.ts"],
				cwd: "/workspace",
				mode: "act",
			}),
		)
		expect(state.task?.taskId).toBe(sessionId)
		expect(options.taskHistory.updateTaskHistoryItem).toHaveBeenCalledWith(
			expect.objectContaining({ id: sessionId, task: "hello @file", modelId: "model" }),
		)
		// Attachments must be on the authoritative task message so the webview's
		// optimistic pending copy (which carries them) gets confirmed and cleared.
		expect(options.messages.appendAndEmit).toHaveBeenCalledWith(
			[
				expect.objectContaining({
					type: "say",
					say: "task",
					text: "hello @file",
					images: ["image.png"],
					files: ["a.ts"],
				}),
			],
			{ type: "status", payload: { sessionId, status: "running" } },
		)
		expect(options.postStateToWebview).toHaveBeenCalledTimes(2)
		expect(options.messages.appendAndEmit.mock.invocationCallOrder[0]).toBeLessThan(
			options.sessions.startNewSession.mock.invocationCallOrder[0],
		)
		// The first state post carries the streaming TurnState to the webview (thinking
		// indicator) and must not wait for the potentially slow session startup.
		expect(options.postStateToWebview.mock.invocationCallOrder[0]).toBeLessThan(
			options.sessions.startNewSession.mock.invocationCallOrder[0],
		)
		expect(options.resolveContextMentions).toHaveBeenCalledWith("hello @file")
		expect(options.sessions.fireAndForgetSend).toHaveBeenCalledWith(
			expect.objectContaining({ send: expect.any(Function) }),
			sessionId,
			"resolved: hello @file",
			["image.png"],
			["a.ts"],
		)
	})

	it("omits images/files from the task message when the task has no attachments", async () => {
		const { coordinator, options } = makeCoordinator()

		await coordinator.initTask("plain text task")

		const [emitted] = options.messages.appendAndEmit.mock.calls[0][0] as [Record<string, unknown>]
		expect(emitted).toMatchObject({ type: "say", say: "task", text: "plain text task" })
		expect(emitted).not.toHaveProperty("images")
		expect(emitted).not.toHaveProperty("files")
	})

	it("emits a Cline auth error instead of starting when the cline provider has no token", async () => {
		const { coordinator, options } = makeCoordinator({ config: { providerId: "cline", modelId: "model", apiKey: "" } })

		const sessionId = await coordinator.initTask("needs auth")

		expect(sessionId).toBeUndefined()
		expect(options.emitClineAuthError).toHaveBeenCalledWith("needs auth")
		expect(options.captureProviderApiError).not.toHaveBeenCalled()
		expect(options.sessions.startNewSession).not.toHaveBeenCalled()
	})

	it("emits a Cline auth error instead of starting when ClinePass has no token", async () => {
		const { coordinator, options } = makeCoordinator({ config: { providerId: "cline-pass", modelId: "model", apiKey: "" } })

		const sessionId = await coordinator.initTask("needs clinepass auth")

		expect(sessionId).toBeUndefined()
		expect(options.emitClineAuthError).toHaveBeenCalledWith("needs clinepass auth")
		expect(options.captureProviderApiError).not.toHaveBeenCalled()
		expect(options.sessions.startNewSession).not.toHaveBeenCalled()
	})

	it("emits a plain chat error when session start fails (e.g. provider misconfigured)", async () => {
		const { coordinator, options, state } = makeCoordinator()
		const error = new Error("No model configured for provider openai")
		options.sessions.startNewSession.mockRejectedValue(error)

		const sessionId = await coordinator.initTask("do something")

		expect(sessionId).toBeUndefined()
		expect(options.emitClineAuthError).not.toHaveBeenCalled()
		expect(options.captureProviderApiError).toHaveBeenCalledWith({
			sessionId: state.task?.taskId,
			error,
			providerId: "anthropic",
			modelId: "model",
			errorType: PROVIDER_FAILURE_ERROR_TYPE.TASK_INIT,
			failurePhase: PROVIDER_FAILURE_PHASE.PREFLIGHT,
		})
		expect(state.task?.taskId).toEqual(expect.any(String))
		expect(options.messages.appendAndEmit).toHaveBeenCalledWith(
			[
				expect.objectContaining({
					type: "say",
					say: "error",
					text: expect.stringContaining("No model configured for provider openai"),
				}),
			],
			{ type: "status", payload: { sessionId: state.task?.taskId, status: "error" } },
		)
		// One early post before session startup, one after the failure.
		expect(options.postStateToWebview).toHaveBeenCalledTimes(2)
	})

	it.each([true, false])("forwards task useAutoCondense=%s into SDK session config inputs", async (useAutoCondense) => {
		const { coordinator, options } = makeCoordinator()
		const taskSettings = { useAutoCondense }

		await coordinator.initTask("hello", undefined, undefined, undefined, taskSettings)

		expect(options.sessionConfigBuilder.build).toHaveBeenCalledWith(
			expect.objectContaining({
				taskSettings,
			}),
		)
		expect(options.buildStartSessionInput).toHaveBeenCalledWith(
			expect.any(Object),
			expect.objectContaining({
				taskSettings,
			}),
		)
	})

	it("reinitializes an existing task with preserved initial messages", async () => {
		vi.mocked(isDirectory).mockResolvedValue(true)
		const historyItem: HistoryItem = {
			id: "task-1",
			task: "old task",
			ts: 1,
			tokensIn: 0,
			tokensOut: 0,
			totalCost: 0,
			cwdOnTaskInitialization: "/task-cwd",
		}
		const { coordinator, options, state, tempHost } = makeCoordinator({ historyItem })

		await coordinator.reinitExistingTaskFromId("task-1")

		expect(options.clearTask).toHaveBeenCalledOnce()
		expect(options.taskHistory.findHistoryItem).toHaveBeenCalledWith("task-1")
		expect(isDirectory).toHaveBeenCalledWith("/task-cwd")
		expect(options.getWorkspaceRoot).not.toHaveBeenCalled()
		expect(options.sessionConfigBuilder.build).toHaveBeenCalledWith({ cwd: "/task-cwd", mode: "act", sessionId: "task-1" })
		expect(options.createTempSessionHost).toHaveBeenCalledOnce()
		expect(options.loadInitialMessages).toHaveBeenCalledWith(tempHost, "task-1")
		expect(tempHost.dispose).toHaveBeenCalledWith("readMessages")
		expect(options.sessions.startNewSession).toHaveBeenCalledWith({
			// Cline Cubed: the resume REQUESTS the task's own id (the harness echoes an honored
			// request). Minting a fresh id here detached the resumed session from every binding
			// still keyed on the history id — surface registry, webview stamp, proxies map.
			config: expect.objectContaining({ providerId: "anthropic", modelId: "model", sessionId: "task-1" }),
			interactive: true,
			initialMessages: [{ role: "user", content: "hello" }],
			sessionMetadata: expect.objectContaining({
				title: "old task",
				modelId: "model",
			}),
		})
		expect(state.task?.taskId).toBe("task-1")
		expect(options.postStateToWebview).toHaveBeenCalledOnce()
	})

	it("gives a resumed chat its stored messages, so a chat brought back by a reply shows its whole conversation", async () => {
		const storedMessages: ClineMessage[] = [
			{ ts: 10, type: "say", say: "task", text: "first prompt" },
			{ ts: 20, type: "say", say: "text", text: "first answer" },
		]
		const { coordinator, state } = makeCoordinator({ storedMessages })

		await coordinator.reinitExistingTaskFromId("task-1")

		expect(shownMessages(state.task)).toEqual(storedMessages)
	})

	it("still resumes a chat whose stored messages cannot be read", async () => {
		const { coordinator, options, state } = makeCoordinator({ storedMessagesFail: true })

		await coordinator.reinitExistingTaskFromId("task-1")

		expect(options.sessions.startNewSession).toHaveBeenCalledOnce()
		expect(state.task?.taskId).toBe("task-1")
		expect(shownMessages(state.task)).toEqual([])
	})

	it("focuses an open chat in place and keeps its own proxy, with the messages it shows", async () => {
		const { coordinator, options, state } = makeCoordinator()
		const existingTask = { taskId: "task-1", messageStateHandler: { getClineMessages: () => [{ ts: 1 }, { ts: 2 }] } }
		vi.mocked(options.sessions.getLiveSession).mockReturnValue({ sessionId: "task-1" } as never)
		vi.mocked(options.getTaskForSession).mockReturnValue(existingTask as never)

		await coordinator.reinitExistingTaskFromId("task-1")

		expect(options.sessions.focusSession).toHaveBeenCalledWith("task-1")
		expect(state.task).toBe(existingTask)
		expect(shownMessages(state.task)).toHaveLength(2)
		expect(options.sessions.startNewSession).not.toHaveBeenCalled()
	})

	it("focuses an open chat that has no proxy yet by giving it a new one", async () => {
		const { coordinator, options, state } = makeCoordinator()
		vi.mocked(options.sessions.getLiveSession).mockReturnValue({ sessionId: "task-1" } as never)

		await coordinator.reinitExistingTaskFromId("task-1")

		expect(options.sessions.focusSession).toHaveBeenCalledWith("task-1")
		expect(state.task?.taskId).toBe("task-1")
		expect(shownMessages(state.task)).toEqual([])
		expect(options.sessions.startNewSession).not.toHaveBeenCalled()
	})

	it("falls back to the workspace root when a stored task cwd is unavailable", async () => {
		const historyItem: HistoryItem = {
			id: "task-1",
			task: "old task",
			ts: 1,
			tokensIn: 0,
			tokensOut: 0,
			totalCost: 0,
			cwdOnTaskInitialization: "/missing-task-cwd",
		}
		const { coordinator, options } = makeCoordinator({ historyItem })

		await coordinator.reinitExistingTaskFromId("task-1")

		expect(isDirectory).toHaveBeenCalledWith("/missing-task-cwd")
		expect(options.getWorkspaceRoot).toHaveBeenCalledOnce()
		expect(options.sessionConfigBuilder.build).toHaveBeenCalledWith({ cwd: "/workspace", mode: "act", sessionId: "task-1" })
	})

	it("emits Cline auth errors when reinitialization fails due auth", async () => {
		const { coordinator, options } = makeCoordinator()
		options.sessionConfigBuilder.build.mockRejectedValue(new Error("missing api key"))
		options.isClineManagedProviderForChat.mockReturnValue(true)

		await coordinator.reinitExistingTaskFromId("task-1")

		// The rows belong to the chat being reopened, and its own provider decides.
		expect(options.isClineManagedProviderForChat).toHaveBeenCalledWith("task-1")
		expect(options.emitClineAuthError).toHaveBeenCalledWith(undefined, "task-1")
		expect(options.messages.emitSessionEvents).not.toHaveBeenCalled()
	})

	it("shows an ordinary error when the reopened chat is not on Cline's provider", async () => {
		const { coordinator, options } = makeCoordinator()
		options.sessionConfigBuilder.build.mockRejectedValue(new Error("unauthorized"))
		options.isClineManagedProviderForChat.mockImplementation((sessionId?: string) => sessionId !== "task-1")

		await coordinator.reinitExistingTaskFromId("task-1")

		expect(options.emitClineAuthError).not.toHaveBeenCalled()
		expect(options.messages.emitSessionEvents).toHaveBeenCalledWith(
			[expect.objectContaining({ say: "error", text: expect.stringContaining("unauthorized") })],
			{ type: "status", payload: { sessionId: "task-1", status: "error" } },
		)
	})
})

function makeCoordinator(input: Partial<MakeCoordinatorInput> = {}) {
	const state: { task?: { taskId: string } } = {}
	const config = input.config ?? {
		providerId: "anthropic",
		modelId: "model",
		apiKey: "key",
	}
	const historyItem = input.historyItem ?? {
		id: "task-1",
		task: "old task",
		ts: 1,
		tokensIn: 0,
		tokensOut: 0,
		totalCost: 0,
	}
	const tempHost = {
		readMessages: vi.fn().mockResolvedValue([{ role: "user", content: "hello" }]),
		dispose: vi.fn().mockResolvedValue(undefined),
	}
	const sdkHost = {
		send: vi.fn(),
	}
	const options = {
		stateManager: {
			getGlobalSettingsKey: vi.fn((key: string) =>
				key === "autoNameChats" ? input.autoNameChats !== false : (input.mode ?? "act"),
			),
			getApiConfiguration: vi.fn(() => ({ planModeApiProvider: "anthropic" })),
		} as unknown as StateManager,
		sessions: {
			startNewSession: vi.fn((startInput?: { config?: { sessionId?: string } }) => ({
				startResult: { sessionId: startInput?.config?.sessionId ?? "session-123" },
				sdkHost,
			})),
			fireAndForgetSend: vi.fn(),
			// V7: no session is live in these reinit tests, so reinit restarts from history.
			getLiveSession: vi.fn(() => undefined),
			focusSession: vi.fn(),
		},
		messages: {
			appendAndEmit: vi.fn(),
			emitSessionEvents: vi.fn(),
			finalizeMessagesForSave: vi.fn((messages: ClineMessage[]) => messages),
		},
		taskHistory: {
			findHistoryItem: vi.fn(() => (input.hasHistoryItem === false ? undefined : historyItem)),
			getClineMessages: input.storedMessagesFail
				? vi.fn().mockRejectedValue(new Error("unreadable"))
				: vi.fn().mockResolvedValue(input.storedMessages ?? []),
			updateTaskHistory: vi.fn().mockResolvedValue([]),
			updateTaskHistoryItem: vi.fn().mockResolvedValue(undefined),
		},
		sessionConfigBuilder: {
			build: vi.fn().mockResolvedValue(config),
		},
		buildStartSessionInput: vi.fn((startConfig, startInput) => ({
			config: startConfig,
			interactive: true,
			prompt: startInput.prompt,
		})),
		createHistoryItemFromSession: vi.fn((sessionId, task, modelId, cwd) => ({
			id: sessionId,
			task,
			ts: 1,
			tokensIn: 0,
			tokensOut: 0,
			totalCost: 0,
			modelId,
			cwdOnTaskInitialization: cwd,
		})),
		clearTask: vi.fn().mockResolvedValue(undefined),
		setTask: vi.fn((task) => {
			state.task = task as { taskId: string } | undefined
		}),
		getTaskForSession: vi.fn(() => undefined),
		onAskResponse: vi.fn().mockResolvedValue(undefined),
		onCancelTask: vi.fn().mockResolvedValue(undefined),
		getWorkspaceRoot: vi.fn().mockResolvedValue("/workspace"),
		createTempSessionHost: vi.fn().mockResolvedValue(tempHost),
		loadInitialMessages: vi.fn().mockResolvedValue([{ role: "user", content: "hello" }]),
		resolveContextMentions: vi.fn(async (text: string) => `resolved: ${text}`),
		isClineManagedProviderForChat: vi.fn((_sessionId?: string) => false),
		emitClineAuthError: vi.fn(),
		captureProviderApiError: vi.fn(),
		postStateToWebview: vi.fn().mockResolvedValue(undefined),
		setTurnPhase: vi.fn(),
		applyGeneratedChatName: vi.fn().mockResolvedValue(undefined),
	} as unknown as SdkTaskStartCoordinatorOptions & {
		sessions: SdkTaskStartCoordinatorOptions["sessions"] & {
			startNewSession: ReturnType<typeof vi.fn>
			fireAndForgetSend: ReturnType<typeof vi.fn>
			getLiveSession: ReturnType<typeof vi.fn>
			focusSession: ReturnType<typeof vi.fn>
		}
		messages: SdkTaskStartCoordinatorOptions["messages"] & {
			appendAndEmit: ReturnType<typeof vi.fn>
			emitSessionEvents: ReturnType<typeof vi.fn>
		}
		taskHistory: SdkTaskStartCoordinatorOptions["taskHistory"] & {
			findHistoryItem: ReturnType<typeof vi.fn>
			updateTaskHistory: ReturnType<typeof vi.fn>
			updateTaskHistoryItem: ReturnType<typeof vi.fn>
		}
		sessionConfigBuilder: SdkTaskStartCoordinatorOptions["sessionConfigBuilder"] & { build: ReturnType<typeof vi.fn> }
		buildStartSessionInput: ReturnType<typeof vi.fn>
		createHistoryItemFromSession: ReturnType<typeof vi.fn>
		clearTask: ReturnType<typeof vi.fn>
		createTempSessionHost: ReturnType<typeof vi.fn>
		loadInitialMessages: ReturnType<typeof vi.fn>
		resolveContextMentions: ReturnType<typeof vi.fn>
		isClineManagedProviderForChat: ReturnType<typeof vi.fn>
		emitClineAuthError: ReturnType<typeof vi.fn>
		captureProviderApiError: ReturnType<typeof vi.fn>
		postStateToWebview: ReturnType<typeof vi.fn>
		setTurnPhase: ReturnType<typeof vi.fn>
	}

	return {
		coordinator: new SdkTaskStartCoordinator(options),
		options,
		state,
		tempHost,
	}
}

interface MakeCoordinatorInput {
	mode: "act" | "plan"
	/** The Settings → General switch; the helper defaults it to on, as the extension does. */
	autoNameChats: boolean
	config: {
		providerId: string
		modelId: string
		apiKey: string
	}
	historyItem: HistoryItem
	hasHistoryItem: boolean
	/** The chat's messages as stored, which a resume gives its new task. */
	storedMessages: ClineMessage[]
	storedMessagesFail: boolean
}
