import { strict as assert } from "node:assert"
import { describe, it } from "vitest"
import { windowIdFrom } from "./windowId"

const memoryStore = () => {
	const kept = { value: undefined as string | undefined, writes: 0 }
	return {
		kept,
		store: {
			get: () => kept.value,
			set: (id: string) => {
				kept.value = id
				kept.writes++
			},
		},
	}
}

describe("windowIdFrom", () => {
	it("makes an ID and stores it when none exists", () => {
		const { kept, store } = memoryStore()
		const id = windowIdFrom(store)
		assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
		assert.equal(kept.value, id)
		assert.equal(kept.writes, 1)
	})

	it("reuses the stored ID: a second read with the same storage gets the same ID", () => {
		const { kept, store } = memoryStore()
		const first = windowIdFrom(store)
		const second = windowIdFrom(store)
		assert.equal(second, first)
		assert.equal(kept.writes, 1)
	})
})
