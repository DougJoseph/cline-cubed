import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Controller } from ".."
import { copyRelayKey } from "./copyRelayKey"

const { clipboard, stored } = vi.hoisted(() => ({
	clipboard: vi.fn(async () => undefined),
	stored: { url: "", key: "", pollIntervalMs: 1500, autoUpdate: true },
}))

vi.mock("@/utils/env", () => ({ writeTextToClipboard: clipboard }))
vi.mock("@cline/core", () => ({ readRelaySettingsGlobally: () => ({ ...stored }) }))

const controller = {} as unknown as Controller
// A placeholder, and deliberately not key-shaped: a 64-character run of real-looking hex trips the
// secret scanner, and this test never needs one.
const KEY = `${"a".repeat(60)}tail`

beforeEach(() => {
	stored.key = ""
	clipboard.mockClear()
})

afterEach(() => {
	vi.clearAllMocks()
})

/**
 * The relay key is a bearer credential, so it reaches the clipboard and nothing else: not the webview,
 * not the RPC answer, not a log line. What comes back is whether it worked and the last four characters.
 */
describe("copyRelayKey", () => {
	it("puts the stored key on the clipboard and answers with only its tail", async () => {
		stored.key = KEY
		const result = await copyRelayKey(controller, {})
		expect(clipboard).toHaveBeenCalledTimes(1)
		expect(clipboard).toHaveBeenCalledWith(KEY)
		expect(result.copied).toBe(true)
		expect(result.error).toBe("")
		expect(result.keyMasked).toBe("••••tail")
		// The guard that matters: the answer carries no copy of the credential.
		expect(JSON.stringify(result)).not.toContain(KEY)
	})

	it("copies nothing when no key is stored, and says so", async () => {
		const result = await copyRelayKey(controller, {})
		expect(clipboard).not.toHaveBeenCalled()
		expect(result.copied).toBe(false)
		expect(result.error).toContain("relay_key_missing")
		expect(result.keyMasked).toBe("")
	})

	it("reports a clipboard that refused the write, without putting the key in the message", async () => {
		stored.key = KEY
		clipboard.mockRejectedValueOnce(new Error("clipboard unavailable"))
		const result = await copyRelayKey(controller, {})
		expect(result.copied).toBe(false)
		expect(result.error).toContain("clipboard unavailable")
		expect(JSON.stringify(result)).not.toContain(KEY)
	})
})
