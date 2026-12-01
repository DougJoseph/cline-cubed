import type { ClineMessage } from "@shared/ExtensionMessage"
import { describe, expect, it } from "vitest"
import { applyStoredSentFrom, readSentFromEntries, withSentFromEntry } from "./sent-from-devices"

const user = (text: string, createdAt: number, ts = createdAt): ClineMessage =>
	({ ts, type: "say", say: "user_feedback", text, createdAt }) as ClineMessage

describe("sent-from-devices — a message's device kept across a reload", () => {
	it("puts the stored device back on the rebuilt row with the same text and a nearby time", () => {
		const rows = [user("Testing 12", 1_000_500), user("typed in VS Code", 1_100_000)]
		applyStoredSentFrom(rows, [{ text: "Testing 12", at: 1_000_000, device: "iPhone · Chrome" }])
		expect(rows[0].sentFrom).toBe("iPhone · Chrome")
		// A message typed in VS Code has no stored entry, so no device.
		expect(rows[1].sentFrom).toBeUndefined()
	})

	it("gives each of two messages with the same text the device stored nearest its own time", () => {
		const rows = [user("yes", 2_000_400), user("yes", 2_030_300)]
		applyStoredSentFrom(rows, [
			{ text: "yes", at: 2_030_000, device: "Mac" },
			{ text: "yes", at: 2_000_000, device: "iPhone" },
		])
		expect(rows.map((row) => row.sentFrom)).toEqual(["iPhone", "Mac"])
	})

	it("leaves a row whose time is more than a minute from any stored entry, and an image-only message keeps its device", () => {
		const rows = [user("late", 3_000_000), user("", 3_500_100)]
		applyStoredSentFrom(rows, [
			{ text: "late", at: 3_000_000 - 61_000, device: "iPhone" },
			{ text: "", at: 3_500_000, device: "iPhone" },
		])
		expect(rows[0].sentFrom).toBeUndefined()
		expect(rows[1].sentFrom).toBe("iPhone")
	})

	it("reads only well-formed entries, and keeps at most the newest 500", () => {
		expect(readSentFromEntries([{ text: "a", at: 1, device: "x" }, { text: "b" }, "junk", null])).toEqual([
			{ text: "a", at: 1, device: "x" },
		])
		let stored: unknown = []
		for (let i = 0; i < 505; i++) {
			stored = withSentFromEntry(stored, { text: `m${i}`, at: i, device: "iPhone" })
		}
		const kept = readSentFromEntries(stored)
		expect(kept).toHaveLength(500)
		expect(kept[0].text).toBe("m5")
		expect(kept.at(-1)?.text).toBe("m504")
	})
})
