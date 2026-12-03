import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const answer = vi.hoisted(() => ({ mode: "answers" as "answers" | "silent" }))

vi.mock("@/services/grpc-client", () => ({
	UiServiceClient: {
		logPanelDebug: vi.fn(() => (answer.mode === "answers" ? Promise.resolve({}) : new Promise(() => {}))),
	},
}))

import { checkExtensionAnswersSend, resetExtensionAnswers, useExtensionNotAnswering } from "./extensionAnswers"

describe("whether the extension is answering a chat", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		answer.mode = "answers"
		resetExtensionAnswers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it("says nothing when the extension answers", async () => {
		const onNotAnswering = vi.fn()
		const { result } = renderHook(() => useExtensionNotAnswering())
		checkExtensionAnswersSend(onNotAnswering)
		await act(() => vi.advanceTimersByTimeAsync(10_000))
		expect(onNotAnswering).not.toHaveBeenCalled()
		expect(result.current).toBe(false)
	})

	it("says so, and gives the message back, when the extension does not answer in five seconds", async () => {
		answer.mode = "silent"
		const onNotAnswering = vi.fn()
		const { result } = renderHook(() => useExtensionNotAnswering())
		checkExtensionAnswersSend(onNotAnswering)
		await act(() => vi.advanceTimersByTimeAsync(4_900))
		expect(result.current).toBe(false)
		await act(() => vi.advanceTimersByTimeAsync(200))
		expect(onNotAnswering).toHaveBeenCalledOnce()
		expect(result.current).toBe(true)
	})

	it("takes the notice away once the extension answers again", async () => {
		answer.mode = "silent"
		const { result } = renderHook(() => useExtensionNotAnswering())
		checkExtensionAnswersSend(vi.fn())
		await act(() => vi.advanceTimersByTimeAsync(5_100))
		expect(result.current).toBe(true)
		answer.mode = "answers"
		await act(() => vi.advanceTimersByTimeAsync(10_000))
		expect(result.current).toBe(false)
	})
})
