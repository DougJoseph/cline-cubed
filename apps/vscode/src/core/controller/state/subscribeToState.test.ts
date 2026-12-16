import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ExtensionState } from "@/shared/ExtensionMessage"
import type { Controller } from ".."
import {
	__resetChatSurfacesForTest,
	bindChatSurfaceToSession,
	registerChatSurface,
	tagStreamWithSurface,
	unregisterChatSurface,
} from "../chat-surfaces"
import { getRequestRegistry } from "../grpc-handler"
import { sendStateUpdate, subscribeToState } from "./subscribeToState"

vi.mock("@/services/telemetry", () => ({ telemetryService: { captureGrpcResponseSize: vi.fn() } }))
vi.mock("@/shared/services/Logger", () => ({
	Logger: { debug: vi.fn(), log: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

function state(marker: string): ExtensionState {
	return { marker, clineMessages: [{ text: marker }] } as unknown as ExtensionState
}

describe("sendStateUpdate: a push naming one chat", () => {
	// Opens a subscription for a surface showing `session` (a chat id, null for the home, or
	// "untagged" for a stream with no surface identity), then clears the initial-state send.
	async function subscribe(session: string | null | "untagged") {
		const stream = vi.fn(async () => undefined)
		if (session !== "untagged") {
			const surfaceId = `surface-${Math.random()}`
			registerChatSurface(surfaceId, null)
			bindChatSurfaceToSession(surfaceId, session)
			tagStreamWithSurface(stream, surfaceId)
		}
		const controller = { getStateToPostToWebview: vi.fn(async () => state("initial")) } as unknown as Controller
		await subscribeToState(controller, {} as never, stream as never)
		stream.mockClear()
		return stream
	}

	beforeEach(() => {
		__resetChatSurfacesForTest()
	})

	it("does not reach, and does not build for, a surface showing another chat", async () => {
		const showingA = await subscribe("chat-a")
		const showingB = await subscribe("chat-b")
		const buildForSession = vi.fn(async (id: string) => state(`built-${id}`))

		await sendStateUpdate(state("for-a"), "chat-a", buildForSession)

		expect(showingA).toHaveBeenCalledTimes(1)
		expect((showingA.mock.calls[0] as any)[0].stateJson).toContain("for-a")
		expect(showingB).not.toHaveBeenCalled()
		expect(buildForSession).not.toHaveBeenCalled()
	})

	it("still serves the chat's own surface, the new-chat home and an untagged stream", async () => {
		const showingA = await subscribe("chat-a")
		const home = await subscribe(null)
		const untagged = await subscribe("untagged")
		const buildForSession = vi.fn(async (id: string) => state(`built-${id}`))

		await sendStateUpdate(state("for-a"), "chat-a", buildForSession)

		expect(showingA).toHaveBeenCalledTimes(1)
		expect(home).toHaveBeenCalledTimes(1)
		expect((home.mock.calls[0] as any)[0].stateJson).not.toContain("clineMessages")
		expect(untagged).toHaveBeenCalledTimes(1)
		expect(buildForSession).not.toHaveBeenCalled()
	})

	it("a push naming no chat is built for every surface, as before", async () => {
		const showingA = await subscribe("chat-a")
		const showingB = await subscribe("chat-b")
		const buildForSession = vi.fn(async (id: string) => state(`built-${id}`))

		await sendStateUpdate(state("general"), undefined, buildForSession)

		expect(showingA).toHaveBeenCalledTimes(1)
		expect(showingB).toHaveBeenCalledTimes(1)
		expect((showingB.mock.calls[0] as any)[0].stateJson).toContain("built-chat-b")
		expect(buildForSession).toHaveBeenCalledTimes(2)
	})
})

describe("sendStateUpdate: a closed chat tab", () => {
	beforeEach(() => {
		__resetChatSurfacesForTest()
	})

	// A chat tab's state subscription, registered with the request registry under its request id,
	// as the gRPC layer registers it.
	async function subscribeTab(surfaceId: string, session: string, requestId: string) {
		const stream = vi.fn(async () => undefined)
		registerChatSurface(surfaceId, null)
		bindChatSurfaceToSession(surfaceId, session)
		tagStreamWithSurface(stream, surfaceId)
		const controller = { getStateToPostToWebview: vi.fn(async () => state("initial")) } as unknown as Controller
		await subscribeToState(controller, {} as never, stream as never, requestId)
		stream.mockClear()
		return stream
	}

	it("sends nothing to a tab once it is closed, and ends its subscription", async () => {
		const closedRequest = `closed-${Math.random()}`
		const openRequest = `open-${Math.random()}`
		const closed = await subscribeTab("editor-panel-closed", "chat-closed", closedRequest)
		const open = await subscribeTab("editor-panel-open", "chat-open", openRequest)
		const buildForSession = vi.fn(async (id: string) => state(`built-${id}`))

		// The tab's dispose handler forgets the surface, as closing the tab does.
		unregisterChatSurface("editor-panel-closed")
		await sendStateUpdate(state("general"), undefined, buildForSession)

		try {
			expect(closed).not.toHaveBeenCalled()
			expect(getRequestRegistry().hasRequest(closedRequest)).toBe(false)
			expect(open).toHaveBeenCalledTimes(1)
			expect(getRequestRegistry().hasRequest(openRequest)).toBe(true)
		} finally {
			getRequestRegistry().cancelRequest(closedRequest)
			getRequestRegistry().cancelRequest(openRequest)
		}
	})
})
