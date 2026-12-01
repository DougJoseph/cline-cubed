import { describe, expect, it } from "vitest"
import { Logger } from "./Logger"

// Cline Cubed: once shutdown is complete Logger sends nothing to its subscribers. The state is
// permanent for the process, so this lives in its own file, apart from the suites that log.
describe("Logger after shutdown is complete", () => {
	it("sends to subscribers before, and nothing after", () => {
		const seen: string[] = []
		Logger.subscribe((msg) => seen.push(msg))
		Logger.error("before")
		expect(seen).toHaveLength(1)

		Logger.setShutdownComplete()
		Logger.error("after error")
		Logger.warn("after warn")
		Logger.setDebugEnabled(true)
		Logger.log("after log")
		expect(seen).toHaveLength(1)
	})
})
