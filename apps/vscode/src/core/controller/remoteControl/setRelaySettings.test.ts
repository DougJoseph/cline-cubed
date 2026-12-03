import { readRelaySettingsGlobally } from "@cline/core"
import type { RelaySettingsRequest } from "@shared/proto/cline/remote_control"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Controller } from ".."
import { setRelaySettings } from "./setRelaySettings"

/**
 * The relay settings as the SDK keeps them, in memory. The vitest stand-in for `@cline/core` carries
 * none of the relay functions, so the two this controller uses are mirrored here — closely enough that
 * what a save wrote is exactly what these tests read back.
 */
const { apply, stored } = vi.hoisted(() => ({
	apply: vi.fn(async () => undefined),
	stored: { url: "", key: "", pollIntervalMs: 1500, autoUpdate: true },
}))

vi.mock("@cline/core", () => ({
	readRelaySettingsGlobally: () => ({ ...stored }),
	setRelaySettingsGlobally: (patch: Partial<{ url: string; key: string; pollIntervalMs: number; autoUpdate: boolean }>) => {
		if (patch.url !== undefined) {
			stored.url = patch.url.trim()
		}
		if (patch.key !== undefined) {
			stored.key = patch.key.trim()
		}
		if (patch.pollIntervalMs !== undefined) {
			stored.pollIntervalMs = patch.pollIntervalMs
		}
		if (patch.autoUpdate !== undefined) {
			stored.autoUpdate = patch.autoUpdate
		}
		return { ...stored }
	},
}))

vi.mock("./remoteControlManager", () => ({ remoteControlManager: { applyRelaySettings: apply } }))

const controller = { postStateToWebview: vi.fn(async () => undefined) } as unknown as Controller
const URL_IN_USE = "https://relay.example.com/relay"

beforeEach(() => {
	stored.url = ""
	stored.key = ""
	stored.pollIntervalMs = 1500
	stored.autoUpdate = true
	apply.mockClear()
})

afterEach(() => {
	vi.unstubAllGlobals()
})

/** What the relay's own folder answers when it is asked for its health. */
const answer = (status: number, contentType: string, body: string) => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response(body, { status, headers: { "Content-Type": contentType } })),
	)
}

const answerAsRelay = (health: Record<string, unknown>) => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response(JSON.stringify(health), { status: 200, headers: { "Content-Type": "application/json" } })),
	)
}

/**
 * Saving the relay settings answers with a sentence about the address, so a mistyped URL shows itself
 * where it is typed. The save itself must never depend on that answer: a relay that is down, or one not
 * uploaded yet, is still saveable.
 */
describe("setRelaySettings reports what the address answered", () => {
	it("says the relay was reached, with the version and protocol it reported", async () => {
		answerAsRelay({ ok: true, installed: true, version: "4.1.33", protocol: 2 })
		const result = await setRelaySettings(controller, { url: URL_IN_USE } as RelaySettingsRequest)
		expect(result.error).toBe("")
		expect(result.note).toContain("Relay reached")
		expect(result.note).toContain("4.1.33")
		expect(result.note).toContain("protocol 2")
		// Saved, and the link re-opened from the new values.
		expect(readRelaySettingsGlobally().url).toBe(URL_IN_USE)
		expect(apply).toHaveBeenCalled()
	})

	it("says the address answered but holds no relay, and still saves", async () => {
		answerAsRelay({ ok: true, installed: false })
		const result = await setRelaySettings(controller, { url: URL_IN_USE } as RelaySettingsRequest)
		expect(result.error).toBe("")
		expect(result.note).toContain("no relay is installed there")
		expect(readRelaySettingsGlobally().url).toBe(URL_IN_USE)
	})

	it("names the address, the status and what came back when it is not the relay, and still saves", async () => {
		answer(404, "text/html; charset=UTF-8", "<html><body>Not found</body></html>")
		const result = await setRelaySettings(controller, { url: URL_IN_USE } as RelaySettingsRequest)
		expect(result.error).toBe("")
		expect(result.note).toContain(`${URL_IN_USE}/index.php?route=health`)
		expect(result.note).toContain("404")
		expect(result.note).toContain("text/html")
		// Not the cause that nothing checked, which sent a search after host bot protection for a typo.
		expect(result.note).not.toContain("the host answered with a verification page instead of the relay")
		expect(readRelaySettingsGlobally().url).toBe(URL_IN_USE)
	})

	it("says there was no answer at all, and still saves", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				throw Object.assign(new Error("getaddrinfo ENOTFOUND relay.example.com"), { cause: { code: "ENOTFOUND" } })
			}),
		)
		const result = await setRelaySettings(controller, { url: URL_IN_USE } as RelaySettingsRequest)
		expect(result.error).toBe("")
		expect(result.note).toContain("No answer from relay.example.com")
		expect(result.note).toContain("ENOTFOUND")
		expect(readRelaySettingsGlobally().url).toBe(URL_IN_USE)
	})

	it("asks nothing when no URL is stored, and saves the key on its own", async () => {
		const fetchSpy = vi.fn()
		vi.stubGlobal("fetch", fetchSpy)
		const result = await setRelaySettings(controller, { key: "a".repeat(64) } as RelaySettingsRequest)
		expect(result.error).toBe("")
		expect(result.note).toBe("")
		expect(fetchSpy).not.toHaveBeenCalled()
		expect(readRelaySettingsGlobally().key).toBe("a".repeat(64))
	})
})
