import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import ModelProfileList from "./ModelProfileList"

const chooseTexts = () =>
	screen.getAllByTestId("model-profile-choose").map((element) => element.textContent?.replace(/^✓ /, "") ?? "")

describe("ModelProfileList", () => {
	it("renders saved profiles alphabetically, with numeric-aware ordering", () => {
		render(
			<ModelProfileList
				activeName=""
				names={["Local Qwen 3.8 Flash Next 256K", "Local Qwen 3.8 Flash Next 1M", "Deepseek v4 Flash Vision EXP 1M"]}
				onChoose={vi.fn()}
				onDelete={vi.fn()}
				onRename={vi.fn(async () => "")}
			/>,
		)

		expect(chooseTexts()).toEqual([
			"Deepseek v4 Flash Vision EXP 1M",
			"Local Qwen 3.8 Flash Next 1M",
			"Local Qwen 3.8 Flash Next 256K",
		])
	})

	it("keeps the active profile in alphabetical position", () => {
		render(
			<ModelProfileList
				activeName="Local Qwen 3.8 Flash Next 1M"
				names={["qwen", "Alpha", "beta"]}
				onChoose={vi.fn()}
				onDelete={vi.fn()}
				onRename={vi.fn(async () => "")}
			/>,
		)

		expect(chooseTexts()).toEqual(["Alpha", "beta", "qwen"])
	})
})
