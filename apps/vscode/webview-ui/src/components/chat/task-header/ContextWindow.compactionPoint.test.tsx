import { render, screen } from "@testing-library/react"
import type { ButtonHTMLAttributes, PropsWithChildren } from "react"
import { describe, expect, it, vi } from "vitest"
import ContextWindow from "./ContextWindow"

// The real Progress bar is drawn here (the other ContextWindow test replaces it), so the track's
// zones are the ones a person sees.

vi.mock("@/services/grpc-client", () => ({
	SlashServiceClient: { condense: vi.fn().mockResolvedValue(undefined) },
}))

vi.mock("@shared/proto/cline/common", () => ({
	StringRequest: { create: (request: unknown) => request },
}))

vi.mock("@vscode/webview-ui-toolkit/react", () => ({
	VSCodeButton: ({ children, ...props }: PropsWithChildren<ButtonHTMLAttributes<HTMLButtonElement>>) => (
		<button {...props}>{children}</button>
	),
}))

vi.mock("@/components/ui/hover-card", () => ({
	HoverCard: ({ children }: PropsWithChildren) => <div>{children}</div>,
	HoverCardContent: ({ children }: PropsWithChildren) => <div>{children}</div>,
	HoverCardTrigger: ({ children }: PropsWithChildren) => <div>{children}</div>,
}))

vi.mock("@/components/ui/tooltip", () => ({
	Tooltip: ({ children }: PropsWithChildren) => <>{children}</>,
	TooltipContent: ({ children }: PropsWithChildren) => <div>{children}</div>,
	TooltipTrigger: ({ children }: PropsWithChildren) => <>{children}</>,
}))

vi.mock("@/components/ui/button", () => ({
	Button: ({ children, ...props }: PropsWithChildren<ButtonHTMLAttributes<HTMLButtonElement>>) => (
		<button {...props}>{children}</button>
	),
}))

const PAST_COMPACTION = '[data-testid="context-window-past-compaction"]'

describe("ContextWindow — where compaction fires", () => {
	it("marks the track from the compaction point to the end of the window", () => {
		const { container } = render(
			<ContextWindow
				compactionRatio={0.81}
				contextWindow={1_000_000}
				lastApiReqTotalTokens={772_000}
				useAutoCondense={false}
			/>,
		)
		const zone = container.querySelector<HTMLElement>(PAST_COMPACTION)
		expect(zone).not.toBeNull()
		expect(zone?.style.left).toBe("81%")
	})

	it("shows where compaction fires and how far toward it the chat is, as the phone does", () => {
		render(
			<ContextWindow
				compactionRatio={0.81}
				contextWindow={1_000_000}
				lastApiReqTotalTokens={772_000}
				useAutoCondense={false}
			/>,
		)
		expect(screen.getByText("Compaction fires at")).toBeTruthy()
		expect(screen.getByText("810.0k")).toBeTruthy()
		expect(screen.getByText("Toward compaction")).toBeTruthy()
		// 772,000 of 810,000, rounded as the Remote Control page rounds it.
		expect(screen.getByText("95%")).toBeTruthy()
	})

	it("with no compaction ratio, draws the bar as before: no zone and no compaction lines", () => {
		const { container } = render(
			<ContextWindow contextWindow={1_000_000} lastApiReqTotalTokens={772_000} useAutoCondense={false} />,
		)
		expect(container.querySelector(PAST_COMPACTION)).toBeNull()
		expect(screen.queryByText("Compaction fires at")).toBeNull()
		expect(screen.queryByText("Toward compaction")).toBeNull()
	})
})
