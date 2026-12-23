/**
 * UserMessage – IME composition Enter test
 * --------------------------------------------------
 * Confirm that sendMessageFromChatRow is not called
 * even if you confirm the IME conversion (Enter) in message re-edit mode.
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

const extensionState = vi.hoisted(() => ({
	enableCheckpointsSetting: true as boolean,
	navigateToSettings: vi.fn(),
	getSurfaceBoundTaskId: vi.fn(() => "chat-in-this-tab" as string | undefined),
	setSurfaceBoundTaskId: vi.fn(),
}))

vi.mock("@/context/ExtensionStateContext", () => ({
	__esModule: true,
	useExtensionState: () => ({
		state: {},
		dispatch: vi.fn(),
		...extensionState,
	}),
}))

vi.mock("@/services/grpc-client", () => ({
	TaskServiceClient: {
		editMessageAndRegenerate: vi.fn(),
	},
	CheckpointsServiceClient: {
		checkpointExistsForMessage: vi.fn(),
	},
}))

import { CheckpointsServiceClient, TaskServiceClient } from "@/services/grpc-client"
import UserMessage from "../UserMessage"

const FORK = "Fork Chat"
const FORK_AND_RESTORE = "Fork Chat and Restore Files"

describe("UserMessage – IME composition handling", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		vi.stubGlobal(
			"ResizeObserver",
			class ResizeObserver {
				observe() {}
				unobserve() {}
				disconnect() {}
			},
		)
		vi.mocked(TaskServiceClient.editMessageAndRegenerate).mockResolvedValue({})
		vi.mocked(CheckpointsServiceClient.checkpointExistsForMessage).mockResolvedValue({ value: true })
		extensionState.enableCheckpointsSetting = true
		extensionState.getSurfaceBoundTaskId.mockReturnValue("chat-in-this-tab")
	})

	it("does NOT send when IME composition Enter is pressed while editing", () => {
		const sendMessageFromChatRow = vi.fn()

		const { getByText } = render(
			<UserMessage images={[]} messageTs={Date.now()} sendMessageFromChatRow={sendMessageFromChatRow} text="変換テスト" />,
		)

		const editable = getByText("変換テスト") as HTMLElement
		editable.setAttribute("contenteditable", "true")
		editable.focus()

		fireEvent.compositionStart(editable)
		fireEvent.keyDown(editable, {
			key: "Enter",
			keyCode: 13,
			nativeEvent: { isComposing: true },
		})
		fireEvent.compositionEnd(editable)

		expect(sendMessageFromChatRow).not.toHaveBeenCalled()
	})

	it("cancels inline editing on Escape without bubbling to global task shortcuts", () => {
		const onWindowKeyDown = vi.fn()
		window.addEventListener("keydown", onWindowKeyDown)

		try {
			render(<UserMessage images={[]} messageTs={Date.now()} text="Original prompt" />)

			fireEvent.click(screen.getByText("Original prompt"))

			const textbox = screen.getByRole("textbox")
			fireEvent.change(textbox, { target: { value: "Edited prompt" } })

			fireEvent.keyDown(textbox, { key: "Escape" })

			expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
			expect(screen.getByText("Original prompt")).toBeInTheDocument()
			expect(onWindowKeyDown).not.toHaveBeenCalled()
		} finally {
			window.removeEventListener("keydown", onWindowKeyDown)
		}
	})

	it("labels the fork actions and preserves their restore behavior", async () => {
		const user = userEvent.setup()
		render(<UserMessage files={["src/app.ts"]} images={["image.png"]} messageTs={123} text="Update this" />)

		await user.click(screen.getByText("Update this"))

		expect(screen.getByRole("button", { name: FORK })).toBeInTheDocument()
		expect(screen.getByRole("button", { name: FORK_AND_RESTORE })).toBeInTheDocument()

		await user.click(screen.getByRole("button", { name: FORK }))
		await waitFor(() => expect(TaskServiceClient.editMessageAndRegenerate).toHaveBeenCalledTimes(1))
		expect(TaskServiceClient.editMessageAndRegenerate).toHaveBeenLastCalledWith(
			expect.objectContaining({
				messageTs: 123,
				text: "Update this",
				images: ["image.png"],
				files: ["src/app.ts"],
				restoreWorkspace: false,
			}),
		)

		await user.click(screen.getByText("Update this"))
		await waitFor(() => expect(screen.getByRole("button", { name: FORK_AND_RESTORE })).not.toHaveAttribute("aria-disabled"))
		await user.click(screen.getByRole("button", { name: FORK_AND_RESTORE }))
		await waitFor(() => expect(TaskServiceClient.editMessageAndRegenerate).toHaveBeenCalledTimes(2))
		expect(TaskServiceClient.editMessageAndRegenerate).toHaveBeenLastCalledWith(
			expect.objectContaining({
				messageTs: 123,
				text: "Update this",
				images: ["image.png"],
				files: ["src/app.ts"],
				restoreWorkspace: true,
			}),
		)
	})

	it("sends the edit for the chat this tab shows, and the tab follows the chat the edit starts", async () => {
		const user = userEvent.setup()
		vi.mocked(TaskServiceClient.editMessageAndRegenerate).mockResolvedValue({ value: "forked-chat" })
		render(<UserMessage messageTs={123} text="Update this" />)

		await user.click(screen.getByText("Update this"))
		await user.click(screen.getByRole("button", { name: FORK }))

		await waitFor(() => expect(TaskServiceClient.editMessageAndRegenerate).toHaveBeenCalledTimes(1))
		expect(TaskServiceClient.editMessageAndRegenerate).toHaveBeenLastCalledWith(
			expect.objectContaining({ sessionId: "chat-in-this-tab" }),
		)
		expect(extensionState.setSurfaceBoundTaskId).toHaveBeenCalledWith("forked-chat")
	})

	it("asks whether this message has a checkpoint, in the chat this tab shows, when it is opened for editing", async () => {
		const user = userEvent.setup()
		render(<UserMessage messageTs={123} text="Update this" />)
		expect(CheckpointsServiceClient.checkpointExistsForMessage).not.toHaveBeenCalled()

		await user.click(screen.getByText("Update this"))

		await waitFor(() => expect(CheckpointsServiceClient.checkpointExistsForMessage).toHaveBeenCalledTimes(1))
		expect(CheckpointsServiceClient.checkpointExistsForMessage).toHaveBeenCalledWith(
			expect.objectContaining({ messageTs: 123, sessionId: "chat-in-this-tab" }),
		)
	})

	it("holds the restore button while the checkpoint is being looked up", async () => {
		const user = userEvent.setup()
		vi.mocked(CheckpointsServiceClient.checkpointExistsForMessage).mockReturnValue(new Promise(() => {}))
		render(<UserMessage messageTs={123} text="Update this" />)

		await user.click(screen.getByText("Update this"))
		const restore = screen.getByRole("button", { name: FORK_AND_RESTORE })
		expect(restore).toHaveAttribute("aria-busy", "true")
		expect(restore).toHaveAttribute("aria-disabled", "true")

		await user.click(restore)
		expect(TaskServiceClient.editMessageAndRegenerate).not.toHaveBeenCalled()
	})

	it("disables the restore button when the message has no checkpoint", async () => {
		const user = userEvent.setup()
		vi.mocked(CheckpointsServiceClient.checkpointExistsForMessage).mockResolvedValue({ value: false })
		render(<UserMessage messageTs={123} text="Update this" />)

		await user.click(screen.getByText("Update this"))
		const restore = screen.getByRole("button", { name: FORK_AND_RESTORE })
		await waitFor(() => expect(restore).not.toHaveAttribute("aria-busy"))
		expect(restore).toHaveAttribute("aria-disabled", "true")
		// Clicking the disabled button says why, with no link to Settings: Checkpoints is already on.
		await user.click(restore)
		expect(
			await screen.findByText(
				"No checkpoint was saved for this message, so its files cannot be put back. Messages sent while Checkpoints is on can be.",
			),
		).toBeInTheDocument()
		expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument()

		await user.click(restore)
		expect(TaskServiceClient.editMessageAndRegenerate).not.toHaveBeenCalled()
		await user.click(screen.getByRole("button", { name: FORK }))
		await waitFor(() => expect(TaskServiceClient.editMessageAndRegenerate).toHaveBeenCalledTimes(1))
	})

	it("offers to turn Checkpoints on when they are off", async () => {
		const user = userEvent.setup()
		extensionState.enableCheckpointsSetting = false
		vi.mocked(CheckpointsServiceClient.checkpointExistsForMessage).mockResolvedValue({ value: false })
		render(<UserMessage messageTs={123} text="Update this" />)

		await user.click(screen.getByText("Update this"))
		const restore = screen.getByRole("button", { name: FORK_AND_RESTORE })
		await waitFor(() => expect(restore).not.toHaveAttribute("aria-busy"))
		expect(restore).toHaveAttribute("aria-disabled", "true")

		// Clicking the disabled button opens the popover that says why, with a link to the switch.
		await user.click(restore)
		expect(TaskServiceClient.editMessageAndRegenerate).not.toHaveBeenCalled()
		expect(await screen.findByText(/No checkpoint is available for this message/)).toBeInTheDocument()
		await user.click(screen.getByRole("button", { name: "Settings" }))
		expect(extensionState.navigateToSettings).toHaveBeenCalledWith("checkpoints")
	})

	it("does not offer the restore button for a message that started no run", async () => {
		const user = userEvent.setup()
		render(<UserMessage canRestoreWorkspace={false} messageTs={123} text="Update this" />)

		await user.click(screen.getByText("Update this"))
		expect(screen.queryByRole("button", { name: FORK_AND_RESTORE })).not.toBeInTheDocument()
		expect(CheckpointsServiceClient.checkpointExistsForMessage).not.toHaveBeenCalled()
	})

	it("removes an image before regenerating an edited message", async () => {
		const user = userEvent.setup()
		render(<UserMessage images={["image.png"]} messageTs={123} text="Update this" />)

		await user.click(screen.getByText("Update this"))
		const thumbnail = screen.getByAltText("Thumbnail image-1")
		fireEvent.mouseEnter(thumbnail.parentElement as HTMLElement)
		const removeButton = thumbnail.parentElement?.querySelector(".codicon-close")?.parentElement
		expect(removeButton).not.toBeNull()
		await user.click(removeButton as HTMLElement)

		expect(screen.queryByAltText("Thumbnail image-1")).not.toBeInTheDocument()
		await user.click(screen.getByRole("button", { name: FORK }))
		await waitFor(() => expect(TaskServiceClient.editMessageAndRegenerate).toHaveBeenCalledTimes(1))
		expect(TaskServiceClient.editMessageAndRegenerate).toHaveBeenCalledWith(expect.objectContaining({ images: [] }))
	})
})
