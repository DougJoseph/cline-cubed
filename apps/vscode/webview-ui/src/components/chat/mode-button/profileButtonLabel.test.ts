import { describe, expect, it } from "vitest"
import { profileButtonLabel } from "./profileButtonLabel"

describe("profileButtonLabel", () => {
	it("shows the profile name and the effort", () => {
		expect(profileButtonLabel({ activeName: "Qwen Flash", modelName: "qwen-flash", effortLabel: "High" })).toEqual({
			name: "Qwen Flash",
			edited: false,
			effort: "High",
			text: "Qwen Flash High",
		})
	})

	it("marks an edited profile", () => {
		expect(
			profileButtonLabel({ activeName: "Qwen Flash", activeEdited: true, modelName: "qwen-flash", effortLabel: "Low" }),
		).toEqual({ name: "Qwen Flash", edited: true, effort: "Low", text: "Qwen Flash (edited) Low" })
	})

	it("shows the model's name with no profile", () => {
		expect(profileButtonLabel({ modelName: "claude-opus", effortLabel: "Xhigh" })).toEqual({
			name: "claude-opus",
			edited: false,
			effort: "Xhigh",
			text: "claude-opus Xhigh",
		})
	})

	it("never marks the model's name as edited", () => {
		expect(profileButtonLabel({ activeEdited: true, modelName: "qwen" }).edited).toBe(false)
	})

	it("shows the name alone with no effort", () => {
		expect(profileButtonLabel({ activeName: "Local", modelName: "qwen" })).toEqual({
			name: "Local",
			edited: false,
			effort: undefined,
			text: "Local",
		})
		expect(profileButtonLabel({ modelName: "qwen" }).text).toBe("qwen")
	})
})
