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
