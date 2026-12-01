import { beforeEach, describe, expect, it, vi } from "vitest"

const handleRequestMock = vi.hoisted(() => vi.fn())
const logMock = vi.hoisted(() => vi.fn())

vi.mock("@/hosts/vscode/hostbridge-grpc-handler", () => ({
	GrpcHandler: class {
		handleRequest = handleRequestMock
	},
}))
vi.mock("@/shared/services/Logger", () => ({ Logger: { log: logMock, error: vi.fn() } }))

import { createGrpcClient } from "./host-grpc-client-base"

const method = (name: string) => ({
	name,
	requestType: Object,
	responseType: Object,
	requestStream: false,
	responseStream: false,
	options: {},
})

const service = (fullName: string) => ({
	name: fullName.split(".")[1],
	fullName,
	methods: { debugLog: method("debugLog"), other: method("other") },
})

// Cline Cubed: a failed `EnvService.debugLog` call is never logged back through Logger, which
// would send the line to the same failing call again.
describe("unary client failure logging", () => {
	beforeEach(() => {
		handleRequestMock.mockReset()
		logMock.mockReset()
	})

	it("does not log a failed EnvService.debugLog call, and still rejects", async () => {
		handleRequestMock.mockRejectedValue(new Error("Channel has been closed"))
		const client = createGrpcClient(service("host.EnvService")) as any
		await expect(client.debugLog({ value: "x" })).rejects.toThrow("Channel has been closed")
		expect(logMock).not.toHaveBeenCalled()
	})

	it("still logs a failure of any other call", async () => {
		handleRequestMock.mockRejectedValue(new Error("boom"))
		const client = createGrpcClient(service("host.EnvService")) as any
		await expect(client.other({})).rejects.toThrow("boom")
		expect(logMock).toHaveBeenCalledTimes(1)
	})
})
