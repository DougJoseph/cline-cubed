import { CHAT_MODES } from "@shared/chat-modes"
import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
	mode: "act" as "plan" | "act",
	actions: {} as Record<string, boolean>,
	boundTaskId: "task-1" as string | null,
}))
const updateAutoApprovalSettings = vi.hoisted(() => vi.fn(async () => ({})))

vi.mock("@/services/grpc-client", () => ({ StateServiceClient: { updateAutoApprovalSettings } }))
vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		mode: state.mode,
		autoApprovalSettings: { version: 3, enableNotifications: false, actions: state.actions },
		getSurfaceBoundTaskId: () => state.boundTaskId,
	}),
}))

import { useChatMode } from "./useChatMode"

describe("useChatMode", () => {
	beforeEach(() => {
		updateAutoApprovalSettings.mockClear()
		state.mode = "act"
		state.actions = { ...CHAT_MODES.manual.actions! }
		state.boundTaskId = "task-1"
	})

	for (const preset of ["acceptEdits", "fullAuto"] as const) {
		it(`choosing ${preset} writes exactly its five options in one write, for this panel's chat`, async () => {
			const setPlanAct = vi.fn(async () => {})
			const { result } = renderHook(() => useChatMode(setPlanAct))
			await act(() => result.current.choosePreset(preset))
			expect(updateAutoApprovalSettings).toHaveBeenCalledTimes(1)
			expect(updateAutoApprovalSettings).toHaveBeenCalledWith(
				expect.objectContaining({ actions: CHAT_MODES[preset].actions, taskId: "task-1", version: 4 }),
			)
			expect(setPlanAct).not.toHaveBeenCalled()
		})
	}

	it("choosing Manual from Plan switches to Act and writes nothing when the options already match", async () => {
		state.mode = "plan"
		const setPlanAct = vi.fn(async () => {})
		const { result } = renderHook(() => useChatMode(setPlanAct))
		expect(result.current.name).toBe("plan")
		await act(() => result.current.choosePreset("manual"))
		expect(updateAutoApprovalSettings).not.toHaveBeenCalled()
		expect(setPlanAct).toHaveBeenCalledWith("act")
	})

	it("Notify me writes only the notification setting, leaving the chat's options and mode alone", async () => {
		const setPlanAct = vi.fn(async () => {})
		const { result } = renderHook(() => useChatMode(setPlanAct))
		expect(result.current.notify).toBe(false)
		await act(() => result.current.toggleNotify())
		expect(updateAutoApprovalSettings).toHaveBeenCalledTimes(1)
		const request = (updateAutoApprovalSettings.mock.calls[0] as unknown[])[0] as Record<string, unknown>
		expect(request).toMatchObject({ enableNotifications: true, version: 4 })
		expect(request.actions).toBeUndefined()
		expect(setPlanAct).not.toHaveBeenCalled()
	})

	it("choosing Plan switches to Plan and keeps the options", async () => {
		const setPlanAct = vi.fn(async () => {})
		const { result } = renderHook(() => useChatMode(setPlanAct))
		await act(() => result.current.choosePreset("plan"))
		expect(updateAutoApprovalSettings).not.toHaveBeenCalled()
		expect(setPlanAct).toHaveBeenCalledWith("plan")
	})

	it("one toggle makes the mode Custom", async () => {
		state.actions = { ...CHAT_MODES.manual.actions!, useMcp: true }
		const { result } = renderHook(() => useChatMode(vi.fn(async () => {})))
		expect(result.current.name).toBe("custom")
	})

	it("a panel with no chat sends no task id, which sets only the new-chat mode", async () => {
		state.boundTaskId = null
		const { result } = renderHook(() => useChatMode(vi.fn(async () => {})))
		await act(() => result.current.toggleAction("editFiles"))
		expect(updateAutoApprovalSettings).toHaveBeenCalledWith(expect.objectContaining({ taskId: undefined }))
	})
})
