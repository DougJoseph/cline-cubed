import {
	applyChatModePreset,
	CHAT_MODES,
	type ChatModeState,
	chatModeName,
	nextChatModePreset,
	withModeAction,
} from "@shared/chat-modes"
import { describe, expect, it } from "vitest"

const act = (preset: "manual" | "acceptEdits" | "fullAuto"): ChatModeState => ({
	mode: "act",
	actions: { ...CHAT_MODES[preset].actions! },
})

describe("chat modes", () => {
	it("names each preset whose options match, in Act", () => {
		expect(chatModeName(act("manual"))).toBe("manual")
		expect(chatModeName(act("acceptEdits"))).toBe("acceptEdits")
		expect(chatModeName(act("fullAuto"))).toBe("fullAuto")
	})

	it("names Plan while in Plan, whatever the options", () => {
		expect(chatModeName({ ...act("fullAuto"), mode: "plan" })).toBe("plan")
	})

	it("names Custom when the options match no preset", () => {
		expect(chatModeName(withModeAction(act("manual"), "useMcp", true))).toBe("custom")
	})

	it("Plan switches to Plan and keeps the options", () => {
		const custom = withModeAction(act("manual"), "useMcp", true)
		expect(applyChatModePreset(custom, "plan")).toEqual({ mode: "plan", actions: custom.actions })
	})

	it("every other preset switches to Act and sets its row", () => {
		const fromPlan: ChatModeState = { ...act("manual"), mode: "plan" }
		expect(applyChatModePreset(fromPlan, "fullAuto")).toEqual(act("fullAuto"))
		expect(applyChatModePreset(act("fullAuto"), "acceptEdits")).toEqual(act("acceptEdits"))
	})

	it("a toggle changes one option and keeps Plan/Act", () => {
		const plan: ChatModeState = { ...act("manual"), mode: "plan" }
		const next = withModeAction(plan, "editFiles", true)
		expect(next.mode).toBe("plan")
		expect(next.actions).toEqual({ ...plan.actions, editFiles: true })
	})

	it("Shift+Tab steps Manual, Accept edits, Plan, Full auto and back; Custom goes to Manual", () => {
		let state = act("manual")
		const seen: string[] = []
		for (let i = 0; i < 4; i++) {
			const preset = nextChatModePreset(state)
			seen.push(preset)
			state = applyChatModePreset(state, preset)
		}
		expect(seen).toEqual(["acceptEdits", "plan", "fullAuto", "manual"])
		expect(nextChatModePreset(withModeAction(act("manual"), "useMcp", true))).toBe("manual")
	})
})
