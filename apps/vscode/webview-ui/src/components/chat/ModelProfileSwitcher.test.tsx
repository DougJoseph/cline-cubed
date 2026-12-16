import { render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const profiles = vi.hoisted(() => ({ activeName: "", activeEdited: false, defaultName: "" }))
const chat = vi.hoisted(() => ({
	surfaceBoundTaskId: undefined as string | undefined,
	chatProfile: undefined as { name: string; modelId: string; defaultName: string } | undefined,
}))

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		mode: "act",
		navigateToSettings: vi.fn(),
		surfaceBoundTaskId: chat.surfaceBoundTaskId,
		chatProfile: chat.chatProfile,
	}),
}))
vi.mock("@/components/settings/profiles/useModelProfiles", () => ({
	useModelProfiles: () => ({
		names: [],
		activeName: profiles.activeName,
		activeEdited: profiles.activeEdited,
		defaultName: profiles.defaultName,
		error: "",
	}),
}))
vi.mock("@/components/settings/profiles/ModelProfileList", () => ({ default: () => null }))
vi.mock("@/components/ui/tooltip", () => ({
	Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
	TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
	TooltipContent: () => null,
}))

import { setHeldChatProfile } from "./heldChatProfile"
import ModelProfileSwitcher from "./ModelProfileSwitcher"

function classesOf(testId: string): string[] {
	return (screen.getByTestId(testId).getAttribute("class") ?? "").split(/\s+/)
}

describe("ModelProfileSwitcher", () => {
	beforeEach(() => {
		profiles.activeName = "Qwen Flash"
		profiles.activeEdited = false
		profiles.defaultName = "Qwen Flash"
		chat.surfaceBoundTaskId = undefined
		chat.chatProfile = undefined
		setHeldChatProfile(undefined)
	})

	it("draws the profile name in bold and the normal text color, and the effort in normal weight and the dimmer color", () => {
		render(<ModelProfileSwitcher effortLabel="High" modelName="qwen-flash" />)
		expect(screen.getByTestId("model-profile-switcher").textContent).toBe("Qwen Flash High")
		expect(screen.getByTestId("model-profile-switcher-name").textContent).toBe("Qwen Flash")
		expect(classesOf("model-profile-switcher-name")).toEqual(
			expect.arrayContaining(["font-bold", "text-(--vscode-foreground)"]),
		)
		expect(screen.getByTestId("model-profile-switcher-effort").textContent).toBe("High")
		expect(classesOf("model-profile-switcher-effort")).toContain("text-(--vscode-descriptionForeground)")
		expect(classesOf("model-profile-switcher-effort")).not.toContain("font-bold")
	})

	it("keeps (edited) in normal weight and the dimmer color", () => {
		profiles.activeEdited = true
		render(<ModelProfileSwitcher effortLabel="Low" modelName="qwen-flash" />)
		expect(screen.getByTestId("model-profile-switcher").textContent).toBe("Qwen Flash (edited) Low")
		expect(screen.getByTestId("model-profile-switcher-edited").textContent).toBe("(edited)")
		expect(classesOf("model-profile-switcher-edited")).toContain("text-(--vscode-descriptionForeground)")
		expect(classesOf("model-profile-switcher-edited")).not.toContain("font-bold")
	})

	it("draws the model's name in bold when no profile is active", () => {
		profiles.activeName = ""
		render(<ModelProfileSwitcher effortLabel="Xhigh" modelName="claude-opus" />)
		expect(screen.getByTestId("model-profile-switcher-name").textContent).toBe("claude-opus")
		expect(classesOf("model-profile-switcher-name")).toContain("font-bold")
	})

	it("is a pill on the theme's background at 65%, full strength on hover", () => {
		render(<ModelProfileSwitcher effortLabel="High" modelName="qwen-flash" />)
		expect(classesOf("model-profile-switcher")).toEqual(
			expect.arrayContaining([
				"rounded-full",
				"px-2",
				"bg-(--vscode-toolbar-hoverBackground)/65",
				"hover:bg-(--vscode-toolbar-hoverBackground)",
				"truncate",
			]),
		)
	})

	it("shows the chat's own profile with no mark, and names the default in the tooltip", () => {
		profiles.activeName = "Qwen Flash"
		profiles.activeEdited = true
		chat.surfaceBoundTaskId = "chat-1"
		chat.chatProfile = { name: "Local Deep", modelId: "qwen-deep", defaultName: "Qwen Flash" }
		render(<ModelProfileSwitcher effortLabel="Xhigh" modelName="qwen-flash" />)
		expect(screen.getByTestId("model-profile-switcher").textContent).toBe("Local Deep Xhigh")
		expect(screen.queryByTestId("model-profile-switcher-edited")).toBeNull()
		expect(screen.getByTestId("model-profile-switcher").getAttribute("data-tooltip")).toBe(
			"This chat's profile: Local Deep Xhigh · Model: qwen-deep · New chats start on: Qwen Flash",
		)
	})

	it("in a panel with no chat yet, shows the profile held for it", () => {
		setHeldChatProfile({ name: "Local Deep", modelId: "qwen-deep", supportsImages: false })
		render(<ModelProfileSwitcher modelName="qwen-flash" />)
		expect(screen.getByTestId("model-profile-switcher-name").textContent).toBe("Local Deep")
	})

	it("a chat with no profile of its own shows the default", () => {
		chat.surfaceBoundTaskId = "chat-1"
		render(<ModelProfileSwitcher effortLabel="High" modelName="qwen-flash" />)
		expect(screen.getByTestId("model-profile-switcher").textContent).toBe("Qwen Flash High")
		expect(screen.getByTestId("model-profile-switcher").getAttribute("data-tooltip")).toBe(
			"Profile: Qwen Flash High · Model: qwen-flash",
		)
	})
})
