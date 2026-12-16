import { describe, expect, it } from "vitest"
import type { ClineMessage } from "../ExtensionMessage"
import { convertClineMessageToProto, convertProtoToClineMessage } from "./cline-message"

describe("a notice through the proto conversion", () => {
	it("comes back as a notice, not as an error or anything else", () => {
		const message: ClineMessage = {
			ts: 1,
			type: "say",
			say: "notice",
			text: "1 image was sent as a description",
			partial: false,
		}
		const back = convertProtoToClineMessage(convertClineMessageToProto(message))
		expect(back.say).toBe("notice")
		expect(back.text).toBe("1 image was sent as a description")
	})
})

describe("a tool row's line through the proto conversion", () => {
	it("toolSummary survives both directions", () => {
		const message: ClineMessage = {
			ts: 2,
			type: "say",
			say: "command",
			text: "ls -la",
			partial: false,
			toolSummary: "List the folder",
		}
		const proto = convertClineMessageToProto(message)
		expect(proto.toolSummary).toBe("List the folder")
		expect(convertProtoToClineMessage(proto).toolSummary).toBe("List the folder")
	})

	it("a row without one comes back without one, not with an empty string", () => {
		const message: ClineMessage = { ts: 3, type: "say", say: "command", text: "ls", partial: false }
		const back = convertProtoToClineMessage(convertClineMessageToProto(message))
		expect(back).not.toHaveProperty("toolSummary")
	})
})
