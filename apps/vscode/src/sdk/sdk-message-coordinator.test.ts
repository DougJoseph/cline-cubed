import type { ClineMessage } from "@shared/ExtensionMessage"
import { describe, expect, it, vi } from "vitest"
import { MessageIdMinter } from "./message-id-minter"
import { SdkMessageCoordinator } from "./sdk-message-coordinator"
import { createTaskProxy } from "./task-proxy"

vi.mock("./webview-grpc-bridge", () => ({
	pushMessageToWebview: vi.fn().mockResolvedValue(undefined),
}))

describe("SdkMessageCoordinator", () => {
	it("registers and removes session event listeners", () => {
		const coordinator = new SdkMessageCoordinator({ getTask: () => undefined })
		const listener = vi.fn()
		const event = { type: "status", payload: { sessionId: "s1", status: "running" } }
		const messages = [{ ts: 1, type: "say" as const, say: "text" as const, text: "hello", partial: false }]

		const unsubscribe = coordinator.onSessionEvent(listener)
		// biome-ignore lint/suspicious/noExplicitAny: test-only event shape
		coordinator.emitSessionEvents(messages, event as any)
		unsubscribe()
		// biome-ignore lint/suspicious/noExplicitAny: test-only event shape
		coordinator.emitSessionEvents(messages, event as any)

		expect(listener).toHaveBeenCalledTimes(1)
		expect(listener).toHaveBeenCalledWith(messages, event)
	})

	it("appends messages to the current task", () => {
		const task = createTaskProxy("session-123", vi.fn(), vi.fn())
		const coordinator = new SdkMessageCoordinator({ getTask: () => task })
		const messages = [{ ts: 1, type: "say" as const, say: "text" as const, text: "hello", partial: false }]

		coordinator.appendMessages(messages)

		expect(task.messageStateHandler.getClineMessages()).toEqual(messages)
	})

	it("appends and emits messages in order", () => {
		const task = createTaskProxy("session-123", vi.fn(), vi.fn())
		const coordinator = new SdkMessageCoordinator({ getTask: () => task })
		const listener = vi.fn()
		const event = { type: "status", payload: { sessionId: "s1", status: "running" } }
		const messages = [{ ts: 1, type: "say" as const, say: "text" as const, text: "hello", partial: false }]

		coordinator.onSessionEvent(listener)
		// biome-ignore lint/suspicious/noExplicitAny: test-only event shape
		coordinator.appendAndEmit(messages, event as any)

		expect(task.messageStateHandler.getClineMessages()).toEqual(messages)
		expect(listener).toHaveBeenCalledWith(messages, event)
	})

	it("finalizes partial messages and marks the last open API request as cancelled", () => {
		const coordinator = new SdkMessageCoordinator({ getTask: () => undefined })
		const finalized = coordinator.finalizeMessagesForSave([
			{ ts: 1, type: "say", say: "api_req_started", text: JSON.stringify({ cost: 0.1 }), partial: true },
			{ ts: 2, type: "say", say: "text", text: "streaming", partial: true },
			{ ts: 3, type: "say", say: "api_req_started", text: JSON.stringify({}), partial: true },
		])

		expect(finalized[0].partial).toBeUndefined()
		expect(JSON.parse(finalized[0].text ?? "{}")).toEqual({ cost: 0.1 })
		expect(finalized[1].partial).toBeUndefined()
		expect(finalized[2].partial).toBeUndefined()
		expect(JSON.parse(finalized[2].text ?? "{}")).toEqual({ cancelReason: "user_cancelled" })
	})

	it("stamps seq and epoch from the shared minter on append", () => {
		const minter = new MessageIdMinter()
		const task = createTaskProxy("session-123", vi.fn(), vi.fn())
		const coordinator = new SdkMessageCoordinator({ getTask: () => task, getMinter: () => minter })

		const a: ClineMessage = { ts: 1, type: "say" as const, say: "text" as const, text: "a", partial: true }
		const b: ClineMessage = { ts: 2, type: "say" as const, say: "text" as const, text: "b", partial: false }
		coordinator.appendMessages([a, b])

		// Both got the current epoch, and seq strictly increases in append order.
		expect(a.epoch).toBe(0)
		expect(b.epoch).toBe(0)
		expect(typeof a.seq).toBe("number")
		expect((b.seq ?? 0) > (a.seq ?? 0)).toBe(true)
	})

	it("gives an updated message a NEWER seq than its earlier copy (partial -> final)", () => {
		const minter = new MessageIdMinter()
		const task = createTaskProxy("session-123", vi.fn(), vi.fn())
		const coordinator = new SdkMessageCoordinator({ getTask: () => task, getMinter: () => minter })

		const partial: ClineMessage = { ts: 10, type: "say" as const, say: "text" as const, text: "Hel", partial: true }
		coordinator.appendMessages([partial])
		const partialSeq = partial.seq ?? 0

		// A new copy with the SAME ts (identity) passes through again on finalize.
		const final: ClineMessage = { ts: 10, type: "say" as const, say: "text" as const, text: "Hello", partial: false }
		coordinator.appendMessages([final])

		expect((final.seq ?? 0) > partialSeq).toBe(true)
	})

	it("reflects a bumped epoch on subsequent messages", () => {
		const minter = new MessageIdMinter()
		const task = createTaskProxy("session-123", vi.fn(), vi.fn())
		const coordinator = new SdkMessageCoordinator({ getTask: () => task, getMinter: () => minter })

		const before: ClineMessage = { ts: 1, type: "say" as const, say: "text" as const, text: "before", partial: false }
		coordinator.appendMessages([before])
		minter.bumpEpoch()
		const after: ClineMessage = { ts: 2, type: "say" as const, say: "text" as const, text: "after", partial: false }
		coordinator.appendMessages([after])

		expect(before.epoch).toBe(0)
		expect(after.epoch).toBe(1)
	})

	it("leaves messages unstamped when no minter is wired (classic/legacy)", () => {
		const task = createTaskProxy("session-123", vi.fn(), vi.fn())
		const coordinator = new SdkMessageCoordinator({ getTask: () => task })
		const m: ClineMessage = { ts: 1, type: "say" as const, say: "text" as const, text: "x", partial: false }
		coordinator.appendMessages([m])
		expect(m.seq).toBeUndefined()
		expect(m.epoch).toBeUndefined()
	})
	it("puts a noted paired device on the user message with that text added to that chat", () => {
		const coordinator = new SdkMessageCoordinator({ getTask: () => undefined })
		coordinator.noteNextMessageFrom("chat-1", "iPhone name", "from the phone")
		const say = (ts: number, kind: "text" | "user_feedback", text: string) =>
			({ ts, type: "say" as const, say: kind, text, partial: false }) as ClineMessage
		const reply = say(1, "text", "from the phone")
		coordinator.appendMessages([reply], "chat-1")
		expect(reply.sentFrom).toBeUndefined()
		const elsewhere = say(2, "user_feedback", "from the phone")
		coordinator.appendMessages([elsewhere], "chat-2")
		expect(elsewhere.sentFrom).toBeUndefined()
		const typed = say(3, "user_feedback", "typed in VS Code")
		coordinator.appendMessages([typed], "chat-1")
		expect(typed.sentFrom).toBeUndefined()
		const sent = say(4, "user_feedback", "  from the phone ")
		coordinator.appendMessages([sent], "chat-1")
		expect(sent.sentFrom).toBe("iPhone name")
	})

	it("gives each message sent back to back its own device, whatever order they arrive in, and every copy of one", () => {
		const coordinator = new SdkMessageCoordinator({ getTask: () => undefined })
		coordinator.noteNextMessageFrom("chat-1", "phone", "one")
		coordinator.noteNextMessageFrom("chat-1", "phone", "two")
		coordinator.noteNextMessageFrom("chat-1", "laptop", "three")
		const user = (ts: number, text: string) =>
			({ ts, type: "say" as const, say: "user_feedback" as const, text, partial: false }) as ClineMessage
		const waiting = user(1, "two")
		const three = user(2, "three")
		coordinator.appendMessages([waiting, three], "chat-1")
		const delivered = user(3, "two")
		const one = user(4, "one")
		coordinator.appendMessages([delivered, one], "chat-1")
		expect([waiting.sentFrom, three.sentFrom, delivered.sentFrom, one.sentFrom]).toEqual([
			"phone",
			"laptop",
			"phone",
			"phone",
		])
	})

	it("drops a note whose message never came", () => {
		vi.useFakeTimers()
		try {
			const coordinator = new SdkMessageCoordinator({ getTask: () => undefined })
			coordinator.noteNextMessageFrom("chat-1", "iPhone name", "late")
			vi.advanceTimersByTime(31_000)
			const typed = {
				ts: 1,
				type: "say" as const,
				say: "user_feedback" as const,
				text: "late",
				partial: false,
			} as ClineMessage
			coordinator.appendMessages([typed], "chat-1")
			expect(typed.sentFrom).toBeUndefined()
		} finally {
			vi.useRealTimers()
		}
	})
})
