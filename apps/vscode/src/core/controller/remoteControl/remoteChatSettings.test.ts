import { describe, expect, it, vi } from "vitest"
import { readModeProvider } from "./remoteChatSettings"

// A state manager and nothing else: this reader is given no way to build the chat view's whole state.
const stateManager = {
	getApiConfiguration: vi.fn(() => ({ planModeApiProvider: "anthropic", actModeApiProvider: "openai" })),
} as never

describe("Remote Control's settings reads", () => {
	it("reads the provider chosen for the mode it is given", () => {
		expect(readModeProvider(stateManager, "plan")).toBe("anthropic")
		expect(readModeProvider(stateManager, "act")).toBe("openai")
	})
})
