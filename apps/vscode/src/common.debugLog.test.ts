import { beforeEach, describe, expect, it, vi } from "vitest"

const debugLogMock = vi.hoisted(() => vi.fn())
const loggerCalls = vi.hoisted(() => vi.fn())

vi.mock("@/hosts/host-provider", () => ({ HostProvider: { env: { debugLog: debugLogMock } } }))
vi.mock("@/shared/services/Logger", () => ({
	Logger: new Proxy({}, { get: () => loggerCalls }),
}))
// `common.ts` pulls in most of the extension; none of it is exercised here.
vi.mock("./core/webview", () => ({ WebviewProvider: class {} }))
vi.mock("@cline/core", () => ({ setSdkLogger: vi.fn() }))
vi.mock("./utils/path", () => ({ arePathsEqual: vi.fn() }))
vi.mock("./core/controller/models/getClineOnboardingModels", () => ({ clearOnboardingModelsCache: vi.fn() }))
vi.mock("./core/hooks/HookDiscoveryCache", () => ({ HookDiscoveryCache: {} }))
vi.mock("./core/hooks/HookProcessRegistry", () => ({ HookProcessRegistry: {} }))
vi.mock("./core/storage/StateManager", () => ({ StateManager: {} }))
vi.mock("./core/task/tools/subagent/AgentConfigLoader", () => ({ AgentConfigLoader: {} }))
vi.mock("./registry", () => ({ ExtensionRegistryInfo: {} }))
vi.mock("./sdk/vscode-lm/register-vscode-lm", () => ({ registerVsCodeLmHandler: vi.fn() }))
vi.mock("./services/error", () => ({ ErrorService: {} }))
vi.mock("./services/feature-flags", () => ({ featureFlagsService: {} }))
vi.mock("./services/logging/distinctId", () => ({ getDistinctId: vi.fn() }))
vi.mock("./services/telemetry", () => ({ telemetryService: {} }))
vi.mock("./services/telemetry/providers/posthog/PostHogClientProvider", () => ({ PostHogClientProvider: {} }))
vi.mock("./services/temp", () => ({ ClineTempManager: {} }))
vi.mock("./shared/proto/host/window", () => ({ ShowMessageType: {} }))
vi.mock("./shared/services/worker/sync", () => ({ syncWorker: vi.fn() }))
vi.mock("./shared/services/worker/worker", () => ({ getBlobStoreSettingsFromEnv: vi.fn() }))
vi.mock("./utils/announcements", () => ({ getLatestAnnouncementId: vi.fn() }))

import { forwardLogToHostDebugLog } from "./common"

// Cline Cubed: the Logger subscriber that forwards lines to the host's debug log handles the
// promise that call returns.
describe("forwardLogToHostDebugLog", () => {
	const unhandled: unknown[] = []
	const onUnhandled = (reason: unknown) => unhandled.push(reason)

	beforeEach(() => {
		debugLogMock.mockReset()
		loggerCalls.mockReset()
		unhandled.length = 0
	})

	it("sends the line to the host debug log", () => {
		debugLogMock.mockResolvedValue({})
		forwardLogToHostDebugLog("a line")
		expect(debugLogMock).toHaveBeenCalledWith({ value: "a line" })
	})

	it("handles a rejected promise: no unhandled rejection, nothing logged through Logger", async () => {
		process.on("unhandledRejection", onUnhandled)
		try {
			debugLogMock.mockRejectedValue(new Error("Channel has been closed"))
			expect(() => forwardLogToHostDebugLog("a line")).not.toThrow()
			await new Promise((resolve) => setTimeout(resolve, 20))
			expect(unhandled).toEqual([])
			expect(loggerCalls).not.toHaveBeenCalled()
		} finally {
			process.off("unhandledRejection", onUnhandled)
		}
	})
})
