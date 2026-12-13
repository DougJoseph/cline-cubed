import { beforeEach, describe, expect, it, vi } from "vitest"
import { isAbortError, SdkSessionLifecycle } from "./sdk-session-lifecycle"

type StartInput = Parameters<SdkSessionLifecycle["startNewSession"]>[0]
type SendHost = Parameters<SdkSessionLifecycle["fireAndForgetSend"]>[0]

const mockCreateSessionHost = vi.hoisted(() => vi.fn())
const stateMocks = vi.hoisted(() => ({ apiConfiguration: {} as Record<string, unknown> }))

vi.mock("@/core/storage/StateManager", () => ({
	StateManager: {
		get: () => ({
			getGlobalSettingsKey: () => undefined,
			getApiConfiguration: () => stateMocks.apiConfiguration,
		}),
	},
}))

vi.mock("./vscode-session-host", () => ({
	VscodeSessionHost: {
		create: mockCreateSessionHost,
	},
}))

describe("SdkSessionLifecycle", () => {
	beforeEach(() => {
		mockCreateSessionHost.mockReset()
	})

	it("starts a session and stores active session state", async () => {
		const unsubscribe = vi.fn()
		const sdkHost = makeSdkHost({ startResult: { sessionId: "session-123" }, unsubscribe })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		const result = await lifecycle.startNewSession({} as any)

		expect(result.startResult.sessionId).toBe("session-123")
		expect(result.sdkHost).toBe(sdkHost)
		expect(sdkHost.subscribe).toHaveBeenCalled()
		expect(lifecycle.getActiveSession()?.sessionId).toBe("session-123")
		expect(lifecycle.getActiveSession()?.isRunning).toBe(true)
	})

	it("stores the provider and model config used to start the active session", async () => {
		const sdkHost = makeSdkHost({ startResult: { sessionId: "session-123" } })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()

		await lifecycle.startNewSession({
			config: {
				providerId: "anthropic",
				modelId: "claude-sonnet-4",
			},
		} as StartInput)

		expect(lifecycle.getActiveSession()?.startConfig).toEqual({
			providerId: "anthropic",
			modelId: "claude-sonnet-4",
		})
	})

	it("reuses the shared session host across sessions", async () => {
		const sdkHost = makeSdkHost({
			start: vi.fn().mockResolvedValueOnce({ sessionId: "session-1" }).mockResolvedValueOnce({ sessionId: "session-2" }),
		})
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)
		await lifecycle.endSession("test", { sessionId: "session-1" })
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		expect(mockCreateSessionHost).toHaveBeenCalledOnce()
		expect(sdkHost.subscribe).toHaveBeenCalledOnce()
		expect(sdkHost.start).toHaveBeenCalledTimes(2)
		expect(sdkHost.stop).toHaveBeenCalledWith("session-1")
		expect(sdkHost.dispose).not.toHaveBeenCalled()
		expect(lifecycle.getActiveSession()?.sessionId).toBe("session-2")
	})

	it("starts another session WITHOUT stopping the existing one", async () => {
		// Cline Cubed: sessions coexist — a new session never stops another; both stay live
		// in the map and the newest becomes the focused one.
		const unsubscribe = vi.fn()
		const sdkHost = makeSdkHost({
			start: vi.fn().mockResolvedValueOnce({ sessionId: "session-1" }).mockResolvedValueOnce({ sessionId: "session-2" }),
			unsubscribe,
		})
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		expect(mockCreateSessionHost).toHaveBeenCalledOnce()
		expect(sdkHost.subscribe).toHaveBeenCalledOnce()
		expect(sdkHost.stop).not.toHaveBeenCalled()
		expect(unsubscribe).not.toHaveBeenCalled()
		expect(lifecycle.getActiveSession()?.sessionId).toBe("session-2")
		expect(lifecycle.getLiveSession("session-1")?.sessionId).toBe("session-1")
		expect(lifecycle.getLiveSession("session-2")?.sessionId).toBe("session-2")

		await lifecycle.dispose("testDispose")
		expect(sdkHost.stop).toHaveBeenCalledWith("session-1")
		expect(sdkHost.stop).toHaveBeenCalledWith("session-2")
		// The shared host subscribes once; its unsubscribe fires once on dispose.
		expect(unsubscribe).toHaveBeenCalledTimes(1)
	})

	it("unsubscribes if session start fails", async () => {
		const unsubscribe = vi.fn()
		const error = new Error("start failed")
		const sdkHost = makeSdkHost({ start: vi.fn().mockRejectedValue(error), unsubscribe })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await expect(lifecycle.startNewSession({} as any)).rejects.toBe(error)

		expect(unsubscribe).not.toHaveBeenCalled()
		expect(lifecycle.getActiveSession()).toBeUndefined()

		await lifecycle.dispose("testDispose")
		expect(unsubscribe).toHaveBeenCalledOnce()
	})

	it("disposes the shared host only when the lifecycle is disposed", async () => {
		const unsubscribe = vi.fn()
		const sdkHost = makeSdkHost({ startResult: { sessionId: "session-123" }, unsubscribe })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		await lifecycle.dispose("testDispose")

		expect(unsubscribe).toHaveBeenCalledOnce()
		expect(sdkHost.stop).toHaveBeenCalledWith("session-123")
		expect(sdkHost.dispose).toHaveBeenCalledWith("testDispose")
		expect(lifecycle.getActiveSession()).toBeUndefined()
	})

	it("passes the policy readiness gate to the shared session host", async () => {
		const beforeStartSession = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ startResult: { sessionId: "session-123" } })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ beforeStartSession })

		await lifecycle.startNewSession({} as StartInput)

		expect(mockCreateSessionHost).toHaveBeenCalledWith(expect.objectContaining({ beforeStartSession }))
	})

	it("passes shared telemetry to the VSCode session host", async () => {
		const telemetry = { capture: vi.fn() }
		const sdkHost = makeSdkHost({ startResult: { sessionId: "session-123" } })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		const lifecycle = makeLifecycle({ telemetry: telemetry as any })

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		expect(mockCreateSessionHost).toHaveBeenCalledWith(expect.objectContaining({ telemetry }))
	})

	it("marks the active session idle after a non-queued send completes", async () => {
		const onSendComplete = vi.fn()
		const sdkHost = makeSdkHost({ send: vi.fn().mockResolvedValue(undefined) })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ onSendComplete })
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		lifecycle.fireAndForgetSend(sdkHost as any, "session-123", "hello")
		await vi.waitFor(() => expect(onSendComplete).toHaveBeenCalledWith("session-123"))

		expect(lifecycle.getActiveSession()?.isRunning).toBe(false)
	})

	it("stops a send from a session with no model, before any request, and reports it to that chat", async () => {
		const onSendError = vi.fn()
		const send = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ send })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ onSendError })
		await lifecycle.startNewSession({ config: { providerId: "gemini", modelId: "no-model-selected" } } as StartInput)

		lifecycle.fireAndForgetSend(sdkHost as unknown as SendHost, "session-123", "hello")
		await vi.waitFor(() => expect(onSendError).toHaveBeenCalledOnce())

		expect(send).not.toHaveBeenCalled()
		expect(onSendError.mock.calls[0][0].message).toContain("No model is selected")
		expect(onSendError.mock.calls[0][1]).toBe("session-123")
		expect(lifecycle.getActiveSession()?.isRunning).toBe(false)
	})

	it("adopts a model chosen after the chat started, then sends", async () => {
		const send = vi.fn().mockResolvedValue(undefined)
		const updateSessionModel = vi.fn().mockResolvedValue(undefined)
		const sdkHost = { ...makeSdkHost({ send }), updateSessionModel }
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()
		await lifecycle.startNewSession({ config: { providerId: "gemini", modelId: "no-model-selected" } } as StartInput)
		stateMocks.apiConfiguration = { actModeApiProvider: "gemini", actModeApiModelId: "chosen-later" }

		lifecycle.fireAndForgetSend(sdkHost as unknown as SendHost, "session-123", "hello")

		await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
		expect(updateSessionModel).toHaveBeenCalledWith("session-123", "chosen-later")
		stateMocks.apiConfiguration = {}
	})

	it("notifies idle listeners only on a running-to-idle transition", async () => {
		const onDidBecomeIdle = vi.fn()
		const sdkHost = makeSdkHost()
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ onDidBecomeIdle })
		await lifecycle.startNewSession({} as StartInput)

		lifecycle.setRunning(false)
		lifecycle.setRunning(false)

		expect(onDidBecomeIdle).toHaveBeenCalledOnce()
	})

	it("calls the send-start hook before sending to the SDK host", async () => {
		const onSendStart = vi.fn()
		const send = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ send })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ onSendStart })
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		lifecycle.fireAndForgetSend(sdkHost as any, "session-123", "hello")
		await vi.waitFor(() => expect(send).toHaveBeenCalled())

		expect(onSendStart).toHaveBeenCalledWith("session-123")
		expect(onSendStart.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0])
	})

	it("leaves the active session running when a message is queued", async () => {
		const onSendComplete = vi.fn()
		const send = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ send })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ onSendComplete })
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		lifecycle.fireAndForgetSend(sdkHost as any, "session-123", "hello", undefined, undefined, "queue")
		await vi.waitFor(() => expect(send).toHaveBeenCalled())

		expect(onSendComplete).not.toHaveBeenCalled()
		expect(lifecycle.getActiveSession()?.isRunning).toBe(true)
	})

	it("marks the active session idle and reports non-abort send errors", async () => {
		const onSendError = vi.fn()
		const error = new Error("boom")
		const sdkHost = makeSdkHost({ send: vi.fn().mockRejectedValue(error) })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ onSendError })
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		lifecycle.fireAndForgetSend(sdkHost as any, "session-123", "hello")
		await vi.waitFor(() => expect(onSendError).toHaveBeenCalledWith(error, "session-123"))

		expect(lifecycle.getActiveSession()?.isRunning).toBe(false)
	})

	it("skips completion bookkeeping when the session was replaced before the send settled", async () => {
		const onSendComplete = vi.fn()
		let resolveSend: () => void = () => {}
		const send = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveSend = resolve
				}),
		)
		const sdkHost = makeSdkHost({
			start: vi
				.fn()
				.mockResolvedValueOnce({ sessionId: "plan-session" })
				.mockResolvedValueOnce({ sessionId: "plan-session" }),
			send,
		})
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ onSendComplete })
		await lifecycle.startNewSession({} as StartInput)
		const expectedSession = lifecycle.getActiveSession()!

		lifecycle.fireAndForgetSend(sdkHost as unknown as SendHost, "plan-session", "make a plan")
		lifecycle.setRunning(false)

		// A mode-change rebuild replaces the session, reusing the SAME sessionId,
		// and starts an auto-continued turn on it.
		await lifecycle.replaceActiveSession({
			expectedSession,
			startInput: { config: {} } as unknown as StartInput,
			disposeReason: "modeChange",
		})
		lifecycle.setRunning(true)

		// The old send settles only now; its bookkeeping must not touch the successor.
		resolveSend()
		await new Promise((resolve) => setTimeout(resolve, 0))

		expect(onSendComplete).not.toHaveBeenCalled()
		expect(lifecycle.getActiveSession()?.isRunning).toBe(true)
	})

	it("skips error bookkeeping when the session was replaced before the send failed", async () => {
		const onSendError = vi.fn()
		let rejectSend: (error: Error) => void = () => {}
		const send = vi.fn(
			() =>
				new Promise<void>((_resolve, reject) => {
					rejectSend = reject
				}),
		)
		const sdkHost = makeSdkHost({
			start: vi
				.fn()
				.mockResolvedValueOnce({ sessionId: "plan-session" })
				.mockResolvedValueOnce({ sessionId: "plan-session" }),
			send,
		})
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ onSendError })
		await lifecycle.startNewSession({} as StartInput)
		const expectedSession = lifecycle.getActiveSession()!

		lifecycle.fireAndForgetSend(sdkHost as unknown as SendHost, "plan-session", "make a plan")
		lifecycle.setRunning(false)

		await lifecycle.replaceActiveSession({
			expectedSession,
			startInput: { config: {} } as unknown as StartInput,
			disposeReason: "modeChange",
		})
		lifecycle.setRunning(true)

		rejectSend(new Error("boom"))
		await new Promise((resolve) => setTimeout(resolve, 0))

		expect(onSendError).not.toHaveBeenCalled()
		expect(lifecycle.getActiveSession()?.isRunning).toBe(true)
	})

	it("completes the old session stop before starting a same-id replacement", async () => {
		let resolveStop: () => void = () => {}
		const stop = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveStop = resolve
				}),
		)
		const start = vi
			.fn()
			.mockResolvedValueOnce({ sessionId: "plan-session" })
			.mockResolvedValueOnce({ sessionId: "plan-session" })
		const sdkHost = makeSdkHost({ start, stop })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()
		await lifecycle.startNewSession({} as StartInput)
		lifecycle.setRunning(false)
		const expectedSession = lifecycle.getActiveSession()!

		const replacePromise = lifecycle.replaceActiveSession({
			expectedSession,
			startInput: { config: { sessionId: "plan-session" } } as unknown as StartInput,
			disposeReason: "modeChange",
		})
		await new Promise((resolve) => setTimeout(resolve, 0))

		// Core cleanup deletes by sessionId, so the same-id replacement must not
		// start while the old stop is still in flight.
		expect(start).toHaveBeenCalledTimes(1)

		resolveStop()
		const result = await replacePromise

		expect(start).toHaveBeenCalledTimes(2)
		expect(result?.startResult.sessionId).toBe("plan-session")
	})

	it("passes compacted initial messages after a same-id replacement stop completes", async () => {
		let resolveStop: () => void = () => {}
		const stop = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveStop = resolve
				}),
		)
		const start = vi
			.fn()
			.mockResolvedValueOnce({ sessionId: "task-session" })
			.mockResolvedValueOnce({ sessionId: "task-session" })
		const sdkHost = makeSdkHost({ start, stop })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()
		await lifecycle.startNewSession({ config: { sessionId: "task-session" } } as unknown as StartInput)
		lifecycle.setRunning(false)
		const expectedSession = lifecycle.getActiveSession()!

		const initialMessages = [{ role: "user", content: "compacted summary" }]
		const replacePromise = lifecycle.replaceActiveSession({
			expectedSession,
			startInput: {
				config: { sessionId: "task-session" },
				prompt: undefined,
				interactive: true,
			} as unknown as StartInput,
			initialMessages: initialMessages as unknown as StartInput["initialMessages"],
			disposeReason: "compactTask",
		})
		await new Promise((resolve) => setTimeout(resolve, 0))

		expect(start).toHaveBeenCalledTimes(1)

		resolveStop()
		const result = await replacePromise

		expect(result?.startResult.sessionId).toBe("task-session")
		expect(start).toHaveBeenLastCalledWith({
			config: { sessionId: "task-session" },
			prompt: undefined,
			interactive: true,
			initialMessages,
		})
		expect(lifecycle.getActiveSession()?.isRunning).toBe(false)
	})

	it("waits for a fire-and-forget stop before resuming the same sessionId", async () => {
		let resolveStop: () => void = () => {}
		const stop = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveStop = resolve
				}),
		)
		const start = vi.fn().mockResolvedValueOnce({ sessionId: "task-1" }).mockResolvedValueOnce({ sessionId: "task-1" })
		const sdkHost = makeSdkHost({ start, stop })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()
		await lifecycle.startNewSession({} as StartInput)

		// The follow-up resume path ends the idle session without awaiting the
		// stop, then starts a new session reusing the taskId as the sessionId.
		await lifecycle.endSession("askResponse", { sessionId: "task-1" })
		const resumePromise = lifecycle.startNewSession({ config: { sessionId: "task-1" } } as unknown as StartInput)
		await new Promise((resolve) => setTimeout(resolve, 0))

		expect(start).toHaveBeenCalledTimes(1)

		resolveStop()
		const result = await resumePromise

		expect(start).toHaveBeenCalledTimes(2)
		expect(result.startResult.sessionId).toBe("task-1")
	})

	it("does not stop any session when a fresh-id session starts", async () => {
		// Cline Cubed: starting a new session never stops another — sessions coexist.
		const stop = vi.fn(() => new Promise<void>(() => {}))
		const start = vi.fn().mockResolvedValueOnce({ sessionId: "task-1" }).mockResolvedValueOnce({ sessionId: "task-2" })
		const sdkHost = makeSdkHost({ start, stop })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()
		await lifecycle.startNewSession({} as StartInput)

		const result = await lifecycle.startNewSession({ config: {} } as unknown as StartInput)

		expect(result.startResult.sessionId).toBe("task-2")
		expect(stop).not.toHaveBeenCalled()
	})

	it("replaces the active session by stopping the old session and reusing the shared host", async () => {
		const oldUnsubscribe = vi.fn()
		const sdkHost = makeSdkHost({
			start: vi
				.fn()
				.mockResolvedValueOnce({ sessionId: "old-session" })
				.mockResolvedValueOnce({ sessionId: "new-session" }),
			unsubscribe: oldUnsubscribe,
			stop: vi.fn().mockResolvedValue(undefined),
			dispose: vi.fn().mockResolvedValue(undefined),
		})
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)
		lifecycle.setRunning(false)
		const expectedSession = lifecycle.getActiveSession()!

		const result = await lifecycle.replaceActiveSession({
			expectedSession,
			// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
			startInput: { config: {} } as any,
			// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
			initialMessages: [{ role: "user", content: "hello" }] as any,
			disposeReason: "testReplace",
		})

		expect(result?.oldSessionId).toBe("old-session")
		expect(result?.startResult.sessionId).toBe("new-session")
		expect(oldUnsubscribe).not.toHaveBeenCalled()
		expect(sdkHost.stop).toHaveBeenCalledWith("old-session")
		expect(sdkHost.dispose).not.toHaveBeenCalled()
		expect(mockCreateSessionHost).toHaveBeenCalledOnce()
		expect(sdkHost.subscribe).toHaveBeenCalledOnce()
		expect(sdkHost.start).toHaveBeenLastCalledWith({
			config: {},
			initialMessages: [{ role: "user", content: "hello" }],
		})
		expect(lifecycle.getActiveSession()?.sessionId).toBe("new-session")
		expect(lifecycle.getActiveSession()?.isRunning).toBe(false)
	})

	it("does not replace a session that started running", async () => {
		const sdkHost = makeSdkHost()
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()
		await lifecycle.startNewSession({} as StartInput)
		const expectedSession = lifecycle.getActiveSession()!

		const result = await lifecycle.replaceActiveSession({
			expectedSession,
			startInput: {} as StartInput,
			disposeReason: "test",
		})

		expect(result).toBeUndefined()
		expect(sdkHost.stop).not.toHaveBeenCalled()
	})

	it("records the model settings each session starts with", async () => {
		const sdkHost = makeSdkHost({ startResult: { sessionId: "chat-1" } })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ readModelSettings: () => '[["temperature",0.3]]' })
		await lifecycle.startNewSession({ config: { sessionId: "chat-1" } } as StartInput)

		expect(lifecycle.getActiveSession()?.builtModelSettings).toBe('[["temperature",0.3]]')
	})

	it("keeps a chat's records when it restarts under the same id, and drops them when it ends", async () => {
		const sdkHost = makeSdkHost({ startResult: { sessionId: "chat-1" } })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const onSessionEnded = vi.fn()
		const lifecycle = makeLifecycle({ onSessionEnded })
		await lifecycle.startNewSession({ config: { sessionId: "chat-1" } } as StartInput)
		lifecycle.setRunning(false)

		const result = await lifecycle.replaceActiveSession({
			expectedSession: lifecycle.getActiveSession()!,
			startInput: { config: { sessionId: "chat-1" } } as StartInput,
			disposeReason: "providerChange",
		})

		expect(result?.startResult.sessionId).toBe("chat-1")
		expect(sdkHost.stop).toHaveBeenCalledWith("chat-1")
		expect(onSessionEnded).not.toHaveBeenCalled()

		await lifecycle.endSession("closeSession", { sessionId: "chat-1" })
		expect(onSessionEnded).toHaveBeenCalledWith("chat-1")
	})

	it("adopts the restored session and stops the source session", async () => {
		const restored = {
			sessionId: "restored-session",
			startResult: { sessionId: "restored-session" },
			checkpoint: { ref: "abc", createdAt: 1, runCount: 1 },
		}
		const sdkHost = makeSdkHost({
			startResult: { sessionId: "source-session" },
			restore: vi.fn().mockResolvedValue(restored),
		})
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()

		await lifecycle.startNewSession({
			config: {
				sessionId: "source-session",
				providerId: "openai",
				modelId: "gpt-5",
			},
		} as StartInput)
		const result = await lifecycle.restoreActiveSession({
			sessionId: "source-session",
			checkpointRunCount: 1,
		})

		expect(result).toBe(restored)
		expect(lifecycle.getActiveSession()?.sessionId).toBe("restored-session")
		expect(lifecycle.getActiveSession()?.startConfig).toEqual({
			providerId: "openai",
			modelId: "gpt-5",
		})
		expect(sdkHost.stop).toHaveBeenCalledWith("source-session")
	})

	it("updates the active session model for the next turn when supported", async () => {
		const updateSessionModel = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ startResult: { sessionId: "session-123" }, updateSessionModel })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		const didUpdate = await lifecycle.updateActiveSessionModel("deepseek-v4-flash")

		expect(didUpdate).toBe(true)
		expect(updateSessionModel).toHaveBeenCalledWith("session-123", "deepseek-v4-flash")
	})

	it("does not update active session model when no host capability is available", async () => {
		const sdkHost = makeSdkHost({ startResult: { sessionId: "session-123" } })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle()
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		const didUpdate = await lifecycle.updateActiveSessionModel("deepseek-v4-flash")

		expect(didUpdate).toBe(false)
	})

	it("detects abort errors", () => {
		const error = new Error("aborted by user")
		expect(isAbortError(error)).toBe(true)
	})

	it("stamps a pending mode-switch notice onto the outbound prompt", async () => {
		const send = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ send })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		// Real tracker semantics live in @cline/shared and SdkModeCoordinator;
		// here a one-shot stub proves the consume-once wiring: first send is
		// stamped, later sends go out untouched.
		let pending: { from: "act"; to: "plan" } | null = { from: "act", to: "plan" }
		const consumeModeSwitchNotice = vi.fn((sessionId: string) => {
			if (sessionId !== "session-123") {
				return null
			}
			const notice = pending
			pending = null
			return notice
		})
		const lifecycle = makeLifecycle({ consumeModeSwitchNotice })
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		lifecycle.fireAndForgetSend(sdkHost as any, "session-123", "how should we refactor this?")
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
		expect(send).toHaveBeenCalledWith(
			expect.objectContaining({
				sessionId: "session-123",
				prompt: "<mode_notice>The user switched from act mode to plan mode before sending this message.</mode_notice>\nhow should we refactor this?",
			}),
		)

		// The notice was consumed by the first send; the next message is clean.
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		lifecycle.fireAndForgetSend(sdkHost as any, "session-123", "and the tests?")
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
		expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: "and the tests?" }))
	})

	it("sends prompts unchanged when no mode-switch notice is pending", async () => {
		const send = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ send })
		mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
		const lifecycle = makeLifecycle({ consumeModeSwitchNotice: vi.fn(() => null) })
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		await lifecycle.startNewSession({} as any)

		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		lifecycle.fireAndForgetSend(sdkHost as any, "session-123", "hello")
		await vi.waitFor(() => expect(send).toHaveBeenCalled())

		expect(send).toHaveBeenCalledWith(expect.objectContaining({ prompt: "hello" }))
	})

	describe("replacing a session by its id", () => {
		async function twoSessions() {
			const sdkHost = makeSdkHost({
				start: vi
					.fn()
					.mockResolvedValueOnce({ sessionId: "chat-a" })
					.mockResolvedValueOnce({ sessionId: "chat-b" })
					.mockResolvedValue({ sessionId: "chat-a" }),
			})
			mockCreateSessionHost.mockResolvedValueOnce(sdkHost)
			const lifecycle = makeLifecycle()
			await lifecycle.startNewSession({} as StartInput)
			await lifecycle.startNewSession({} as StartInput)
			lifecycle.setRunning(false, "chat-a")
			lifecycle.setRunning(false, "chat-b")
			const chatA = lifecycle.getLiveSession("chat-a")
			const chatB = lifecycle.getLiveSession("chat-b")
			if (!chatA || !chatB) {
				throw new Error("the two sessions did not start")
			}
			return { lifecycle, chatA, chatB }
		}

		it("replaces a session that is not the focused one in place and leaves the focus where it was", async () => {
			const { lifecycle, chatA, chatB } = await twoSessions()
			expect(lifecycle.getActiveSession()).toBe(chatB)

			const result = await lifecycle.replaceActiveSession({
				expectedSession: chatA,
				startInput: { config: { sessionId: "chat-a" } } as StartInput,
				disposeReason: "modeChange",
				keepFocusElsewhere: true,
			})

			expect(result?.startResult.sessionId).toBe("chat-a")
			expect(lifecycle.getActiveSession()).toBe(chatB)
			const replacement = lifecycle.getLiveSession("chat-a")
			expect(replacement).toBeDefined()
			expect(replacement).not.toBe(chatA)
			expect(replacement?.isRunning).toBe(false)
			expect(chatB.isRunning).toBe(false)
		})

		it("refuses a session that is not the focused one unless the caller allows it", async () => {
			const { lifecycle, chatA, chatB } = await twoSessions()

			const result = await lifecycle.replaceActiveSession({
				expectedSession: chatA,
				startInput: { config: { sessionId: "chat-a" } } as StartInput,
				disposeReason: "provider",
			})

			expect(result).toBeUndefined()
			expect(lifecycle.getLiveSession("chat-a")).toBe(chatA)
			expect(lifecycle.getActiveSession()).toBe(chatB)
		})

		it("replaces the focused session as before, and the replacement is the focused one", async () => {
			const { lifecycle, chatB } = await twoSessions()

			const result = await lifecycle.replaceActiveSession({
				expectedSession: chatB,
				startInput: { config: { sessionId: "chat-b" } } as StartInput,
				disposeReason: "modeChange",
				keepFocusElsewhere: true,
			})

			expect(result).toBeDefined()
			expect(lifecycle.getActiveSession()?.sessionId).toBe(result?.startResult.sessionId)
			expect(lifecycle.getActiveSession()).not.toBe(chatB)
			expect(lifecycle.getActiveSession()?.isRunning).toBe(false)
		})
	})
})

describe("the consent reminder on a sent message", () => {
	const REMINDER =
		"<consent_reminder>If your reply asks for my go, end it with one line: <consent_suggestion>yes, …</consent_suggestion></consent_reminder>"

	it("is added after the user's text while the setting is on, for a plain and a queued send", async () => {
		const send = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ send })
		const lifecycle = makeLifecycle({ consentReminderEnabled: () => true })

		lifecycle.fireAndForgetSend(sdkHost as unknown as SendHost, "session-123", "please plan it")
		lifecycle.fireAndForgetSend(sdkHost as unknown as SendHost, "session-123", "and then this", undefined, undefined, "queue")
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))

		expect(send.mock.calls[0][0].prompt).toBe(`please plan it\n${REMINDER}`)
		expect(send.mock.calls[1][0].prompt).toBe(`and then this\n${REMINDER}`)
	})

	it("comes after a mode notice and the user's text", async () => {
		const send = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ send })
		const lifecycle = makeLifecycle({
			consentReminderEnabled: () => true,
			consumeModeSwitchNotice: () => ({ from: "plan", to: "act" }),
		})

		lifecycle.fireAndForgetSend(sdkHost as unknown as SendHost, "session-123", "go")
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))

		const prompt = send.mock.calls[0][0].prompt as string
		expect(prompt.startsWith("<mode_notice>")).toBe(true)
		expect(prompt.endsWith(`\ngo\n${REMINDER}`)).toBe(true)
	})

	it("is left off while the setting is off", async () => {
		const send = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ send })
		const lifecycle = makeLifecycle({ consentReminderEnabled: () => false })

		lifecycle.fireAndForgetSend(sdkHost as unknown as SendHost, "session-123", "please plan it")
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))

		expect(send.mock.calls[0][0].prompt).toBe("please plan it")
	})
})

// Cline Cubed: while the main model describes the chat's pictures, a message sent with pictures
// carries a reminder of the description instruction after the user's text.
describe("the image description reminder on a sent message", () => {
	const REMINDER_TAG = "<image_description_reminder>"

	it("is added to a message with pictures while the main model describes", async () => {
		const send = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ send })
		const lifecycle = makeLifecycle({ imageDescriptionReminderEnabled: () => true })

		lifecycle.fireAndForgetSend(sdkHost as unknown as SendHost, "session-123", "look", ["data:image/png;base64,AAAA"])
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))

		const prompt = send.mock.calls[0][0].prompt as string
		expect(prompt.startsWith("look\n")).toBe(true)
		expect(prompt).toContain(REMINDER_TAG)
	})

	it("is left off a message with no pictures, and while the main model does not describe", async () => {
		const send = vi.fn().mockResolvedValue(undefined)
		const sdkHost = makeSdkHost({ send })
		const on = makeLifecycle({ imageDescriptionReminderEnabled: () => true })
		const off = makeLifecycle({ imageDescriptionReminderEnabled: () => false })

		on.fireAndForgetSend(sdkHost as unknown as SendHost, "session-123", "no pictures")
		off.fireAndForgetSend(sdkHost as unknown as SendHost, "session-124", "look", ["data:image/png;base64,AAAA"])
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))

		expect(send.mock.calls.map((call) => call[0].prompt)).toEqual(["no pictures", "look"])
	})
})

function makeLifecycle(overrides: Partial<ConstructorParameters<typeof SdkSessionLifecycle>[0]> = {}) {
	return new SdkSessionLifecycle({
		// biome-ignore lint/suspicious/noExplicitAny: focused fake for lifecycle unit test
		mcpHub: {} as any,
		requestToolApproval: vi.fn(),
		askQuestion: vi.fn(),
		onSessionEvent: vi.fn(),
		onSendComplete: vi.fn(),
		onSendError: vi.fn(),
		...overrides,
	})
}

function makeSdkHost(overrides: Record<string, unknown> = {}) {
	const startResult = overrides.startResult ?? { sessionId: "session-123" }
	return {
		start: vi.fn().mockResolvedValue(startResult),
		subscribe: vi.fn().mockReturnValue(overrides.unsubscribe ?? vi.fn()),
		send: vi.fn().mockResolvedValue(undefined),
		restore: vi.fn().mockResolvedValue({
			sessionId: "session-123",
			startResult,
			checkpoint: { ref: "abc", createdAt: 1, runCount: 1 },
		}),
		stop: vi.fn().mockResolvedValue(undefined),
		dispose: vi.fn().mockResolvedValue(undefined),
		...overrides,
	}
}
