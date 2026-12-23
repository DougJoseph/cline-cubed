import { describe, expect, it } from "vitest"
import { forkBaseName, nameFromFirstMessage, nextForkName } from "./fork-chat-name"

describe("a forked chat's name", () => {
	it("is the original's name with (forked 1) after it", () => {
		expect(nextForkName("Test 1 Say Got It", ["Test 1 Say Got It", "Another chat"])).toBe("Test 1 Say Got It (forked 1)")
	})

	it("takes the next number when the original has been forked before", () => {
		expect(nextForkName("Test 1 Say Got It", ["Test 1 Say Got It", "Test 1 Say Got It (forked 1)"])).toBe(
			"Test 1 Say Got It (forked 2)",
		)
	})

	it("does not stack a second marker on a fork of a fork", () => {
		expect(nextForkName("Test 1 Say Got It (forked 1)", ["Test 1 Say Got It", "Test 1 Say Got It (forked 1)"])).toBe(
			"Test 1 Say Got It (forked 2)",
		)
	})

	it("uses the number after the highest one in use, not the first gap", () => {
		expect(nextForkName("Plan", ["Plan (forked 1)", "Plan (forked 4)"])).toBe("Plan (forked 5)")
	})

	it("counts only forks of the same name", () => {
		expect(nextForkName("Plan", ["Planning (forked 3)", "Other (forked 7)", undefined, "  "])).toBe("Plan (forked 1)")
	})

	it("leaves a name without a marker as it is", () => {
		expect(forkBaseName("  Plan (draft)  ")).toBe("Plan (draft)")
	})
})

describe("a name built from a chat's first message", () => {
	it("is the message as one line", () => {
		expect(nameFromFirstMessage("test 1 -\n\n  say got it")).toBe("test 1 - say got it")
	})

	it("is cut to 60 characters with an ellipsis", () => {
		const name = nameFromFirstMessage("word ".repeat(40))
		expect(name).toHaveLength(60)
		expect(name.endsWith("…")).toBe(true)
	})
})
