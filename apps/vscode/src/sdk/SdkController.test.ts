import { describe, expect, it, vi } from "vitest"
import { telemetryService } from "@/services/telemetry"
import { isClineManagedProvider } from "@/shared/utils/cline"
import { Controller as SdkController } from "./SdkController"
import { resolveWorkspaceManagerPaths, resolveWorkspaceRootPath } from "./workspace-root"

describe("isClineManagedProvider", () => {
	it("treats both Cline account providers as Cline providers", () => {
		expect(isClineManagedProvider("cline")).toBe(true)
		expect(isClineManagedProvider("cline-pass")).toBe(true)
		expect(isClineManagedProvider("anthropic")).toBe(false)
		expect(isClineManagedProvider(undefined)).toBe(false)
	})
})

describe("resolveWorkspaceRootPath", () => {
	it("uses the first non-empty workspace path when available", () => {
		expect(resolveWorkspaceRootPath(["", "/workspace"], "/Users/tester/Desktop")).toBe("/workspace")
	})

	it("falls back to Desktop when no workspace folder is open", () => {
		expect(resolveWorkspaceRootPath([], "/Users/tester/Desktop")).toBe("/Users/tester/Desktop")
	})
})

vi.mock("@/services/telemetry", () => ({
	telemetryService: {
		captureRemoteConfigSessionGate: vi.fn(),
	},
}))

const { buildBaseStateMock } = vi.hoisted(() => ({
	buildBaseStateMock: vi.fn(async () => ({ taskHistory: [] })),
}))
vi.mock("@core/controller/state/getStateToPostToWebview", () => ({
	getStateToPostToWebview: buildBaseStateMock,
}))

describe("SDK remote-config coordination", () => {
	it("posts the current remote-config revision to the webview", async () => {
		const controller = {
			stateManager: {
				getGlobalSettingsKey: () => undefined,
				getRemoteConfigSettings: () => ({}),
				setGlobalState: vi.fn(),
			},
			backgroundCommandRunning: false,
			backgroundCommandTaskId: undefined,
			foregroundCommands: { isRunning: false },
			isRemoteConfigAvailable: true,
			currentRemoteConfigRevision: 7,
			ensureWorkspaceManager: async () => undefined,
			taskHistory: { listHistory: async () => [] },
			sessions: { getActiveSession: () => undefined },
			getTurnStateTrackerFor: () => ({ get: () => undefined }),
			turnStateTracker: { get: () => undefined },
			messageTranslatorState: { getMinter: () => ({ epoch: 1, nextSeq: () => 1 }) },
			chatModes: { defaultState: () => ({ mode: "act", actions: {} }) },
		}

		await SdkController.prototype.getStateToPostToWebview.call(controller as never)

		expect(buildBaseStateMock).toHaveBeenCalledWith(
			expect.objectContaining({ isRemoteConfigAvailable: true, currentRemoteConfigRevision: 7 }),
		)
	})

	it("keys refreshes by the current user and organization", async () => {
		const refresh = vi.fn().mockResolvedValue(true)
		const controller = {
			authService: {
				getInfo: () => ({ user: { uid: "user-1" } }),
				getActiveOrganizationId: () => "org-1",
			},
			remoteConfigRefreshCoordinator: { refresh },
		}

		await SdkController.prototype.refreshRemoteConfig.call(controller as never)

		expect(refresh).toHaveBeenCalledWith("user-1:org-1", {})
	})

	it("uses a stable signed-out identity so startup refresh can settle", async () => {
		const refresh = vi.fn().mockResolvedValue(true)
		const controller = {
			authService: {
				getInfo: () => ({}),
				getActiveOrganizationId: () => null,
			},
			remoteConfigRefreshCoordinator: { refresh },
		}

		await SdkController.prototype.refreshRemoteConfig.call(controller as never)

		expect(refresh).toHaveBeenCalledWith("signed-out:no-org", {})
	})

	it("refreshes remote config after login before posting authenticated state", async () => {
		const events: string[] = []
		const controller = {
			authService: { handleAuthCallback: vi.fn(async () => events.push("auth")) },
			refreshRemoteConfig: vi.fn(async () => {
				events.push("refresh")
				return true
			}),
			postStateToWebview: vi.fn(async () => events.push("post")),
		}

		await SdkController.prototype.handleAuthCallback.call(controller as never, "token", "cline")

		expect(events).toEqual(["auth", "refresh", "post"])
	})

	// Cline Cubed: a managed toggle ends EVERY live session, each named by its own id — not
	// "the active one", which killed a chat nobody had touched and left the rest running under
	// the old config (silent-fork plan, Fix 3, Option A). The double therefore has to answer
	// getLiveSessionIds; before it did, this test threw inside the subject and the failure sat
	// unnoticed because a `as never` cast hides a missing method from the typecheck.
	it("rematerializes policy and ends EVERY live session, by id, after a managed toggle", async () => {
		const events: string[] = []
		const controller = {
			refreshRemoteConfig: vi.fn(async () => {
				events.push("refresh")
				return true
			}),
			sessions: {
				getLiveSessionIds: vi.fn(() => ["session-a", "session-b"]),
				endSession: vi.fn(async (_reason: string, options: { sessionId: string }) => {
					events.push(`end:${options.sessionId}`)
				}),
			},
			postStateToWebview: vi.fn(async () => events.push("post")),
		}

		await SdkController.prototype.rematerializeRemoteConfig.call(controller as never)

		expect(events).toEqual(["refresh", "end:session-a", "end:session-b", "post"])
		expect(controller.sessions.endSession).toHaveBeenCalledWith("remoteConfigToggle", {
			awaitStop: true,
			sessionId: "session-a",
		})
		expect(controller.sessions.endSession).toHaveBeenCalledWith("remoteConfigToggle", {
			awaitStop: true,
			sessionId: "session-b",
		})
	})

	it("allows the current organization to start with its last known-good policy after a transient failure", async () => {
		const controller = {
			waitForInitialRemoteConfig: vi.fn().mockResolvedValue(undefined),
			refreshRemoteConfig: vi.fn().mockResolvedValue(false),
			authService: { getActiveOrganizationId: () => "org-current" },
			remoteConfigBundle: { metadata: { organizationId: "org-current" } },
		}

		await expect(
			SdkController.prototype["ensureRemoteConfigForSessionStart"].call(controller as never),
		).resolves.toBeUndefined()
		expect(telemetryService.captureRemoteConfigSessionGate).toHaveBeenCalledWith(
			expect.objectContaining({ outcome: "last_known_good", managed: true }),
		)
	})

	it("does not block session start for users without an active organization when refresh fails", async () => {
		const controller = {
			waitForInitialRemoteConfig: vi.fn().mockResolvedValue(undefined),
			refreshRemoteConfig: vi.fn().mockResolvedValue(false),
			authService: { getActiveOrganizationId: () => null },
			stateManager: { getGlobalStateKey: () => undefined },
			remoteConfigBundle: undefined,
		}

		await expect(
			SdkController.prototype["ensureRemoteConfigForSessionStart"].call(controller as never),
		).resolves.toBeUndefined()
		expect(telemetryService.captureRemoteConfigSessionGate).toHaveBeenCalledWith(
			expect.objectContaining({ outcome: "unmanaged", managed: false }),
		)
	})

	it("does not block unmanaged session start when the refresh rejects instead of returning false", async () => {
		const controller = {
			waitForInitialRemoteConfig: vi.fn().mockResolvedValue(undefined),
			refreshRemoteConfig: vi.fn().mockRejectedValue(new Error("EACCES: permission denied")),
			authService: { getActiveOrganizationId: () => null },
			stateManager: { getGlobalStateKey: () => undefined },
			remoteConfigBundle: undefined,
		}

		await expect(
			SdkController.prototype["ensureRemoteConfigForSessionStart"].call(controller as never),
		).resolves.toBeUndefined()
		expect(telemetryService.captureRemoteConfigSessionGate).toHaveBeenCalledWith(
			expect.objectContaining({ outcome: "unmanaged", managed: false }),
		)
	})

	it("blocks session start when the install was managed but the identity cannot be resolved", async () => {
		const controller = {
			waitForInitialRemoteConfig: vi.fn().mockResolvedValue(undefined),
			refreshRemoteConfig: vi.fn().mockResolvedValue(false),
			authService: { getActiveOrganizationId: () => null },
			stateManager: { getGlobalStateKey: () => "org-previous" },
			remoteConfigBundle: undefined,
		}

		await expect(SdkController.prototype["ensureRemoteConfigForSessionStart"].call(controller as never)).rejects.toThrow(
			"Could not verify organization policy",
		)
		expect(telemetryService.captureRemoteConfigSessionGate).toHaveBeenCalledWith(
			expect.objectContaining({ outcome: "blocked", managed: true }),
		)
	})

	it("blocks session start when current organization policy cannot be verified", async () => {
		const controller = {
			waitForInitialRemoteConfig: vi.fn().mockResolvedValue(undefined),
			refreshRemoteConfig: vi.fn().mockResolvedValue(false),
			authService: { getActiveOrganizationId: () => "org-new" },
			remoteConfigBundle: { metadata: { organizationId: "org-old" } },
		}

		await expect(SdkController.prototype["ensureRemoteConfigForSessionStart"].call(controller as never)).rejects.toThrow(
			"Could not verify organization policy",
		)
		expect(telemetryService.captureRemoteConfigSessionGate).toHaveBeenCalledWith(
			expect.objectContaining({ outcome: "blocked", managed: true }),
		)
	})

	it("does not enter task startup until initial remote config is ready", async () => {
		let finishPolicyCheck!: () => void
		const policyReady = new Promise<void>((resolve) => {
			finishPolicyCheck = resolve
		})
		const events: string[] = []
		const initTask = vi.fn(async () => {
			events.push("task")
			return "task-id"
		})
		const controller = {
			waitForInitialRemoteConfig: vi.fn(async () => {
				await policyReady
				events.push("policy")
			}),
			turnStateTracker: { set: vi.fn() },
			messageTranslatorState: { clearTurnOutcome: vi.fn() },
			taskStart: { initTask },
		}

		const taskPromise = SdkController.prototype.initTask.call(controller as never, "start immediately")
		await Promise.resolve()
		expect(initTask).not.toHaveBeenCalled()
		expect(controller.turnStateTracker.set).not.toHaveBeenCalled()

		finishPolicyCheck()
		const taskId = await taskPromise

		expect(taskId).toBe("task-id")
		expect(events).toEqual(["policy", "task"])
		expect(initTask).toHaveBeenCalledWith("start immediately", undefined, undefined, undefined, undefined, undefined)
	})

	it("waits for initial remote config before resuming an existing task", async () => {
		const events: string[] = []
		const controller = {
			waitForInitialRemoteConfig: vi.fn(async () => events.push("policy")),
			turnStateTracker: { set: vi.fn() },
			// Reinit now also primes the reinstated session's OWN tracker and translator.
			getTurnStateTrackerFor: vi.fn(() => ({ set: vi.fn() })),
			getTranslatorFor: vi.fn(() => ({ clearTurnOutcome: vi.fn() })),
			messageTranslatorState: { clearTurnOutcome: vi.fn() },
			taskStart: { reinitExistingTaskFromId: vi.fn(async () => events.push("resume")) },
		}

		await SdkController.prototype.reinitExistingTaskFromId.call(controller as never, "task-id")

		expect(events).toEqual(["policy", "resume"])
	})
})

describe("resolveWorkspaceManagerPaths", () => {
	it("returns the host's workspace folder paths, dropping blank entries", () => {
		expect(resolveWorkspaceManagerPaths(["/workspace", "  ", "/other"], "/Users/tester/Desktop")).toEqual([
			"/workspace",
			"/other",
		])
	})

	it("falls back to a single root when no workspace folder is open", () => {
		// Legacy-parity: an empty VS Code window must still yield a usable root
		// so @-mention file search doesn't fail with workspace_unavailable.
		expect(resolveWorkspaceManagerPaths([], "/Users/tester/Desktop")).toEqual(["/Users/tester/Desktop"])
		expect(resolveWorkspaceManagerPaths(undefined, "/Users/tester/Desktop")).toEqual(["/Users/tester/Desktop"])
		expect(resolveWorkspaceManagerPaths(["", "   "], "/Users/tester/Desktop")).toEqual(["/Users/tester/Desktop"])
	})

	it("prefers real workspace folders over the fallback", () => {
		expect(resolveWorkspaceManagerPaths(["/workspace"], "/Users/tester/Desktop")).toEqual(["/workspace"])
	})

	it("returns no roots when the fallback is also unavailable", () => {
		expect(resolveWorkspaceManagerPaths([], undefined)).toEqual([])
		expect(resolveWorkspaceManagerPaths([], "  ")).toEqual([])
	})
})

describe("a Settings change reaching the focused chat", () => {
	// The key a session built with Max Output Tokens 4321 and nothing else records.
	const BUILT_WITH_MAX_TOKENS = JSON.stringify([["maxTokens", 4321]])

	function makeController() {
		return {
			scheduleProviderConfigStatePost: vi.fn(),
			isSelectionForActiveModeProvider: () => true,
			// The focused chat follows the default, so a Settings change reaches it.
			focusedChatHasOwnProfile: () => false,
			rebuildActiveSessionFromSettings: vi.fn(),
			sessions: {
				getActiveSession: () => ({ sessionId: "chat-1", builtModelSettings: BUILT_WITH_MAX_TOKENS }),
				updateActiveSessionModel: vi.fn().mockResolvedValue(true),
			},
		}
	}

	const selectionChange = (modelId: string, overrides: Record<string, unknown>) => ({
		kind: "selection",
		providerId: "openai",
		mode: "act",
		selection: { providerId: "openai", modelId, overrides, modelInfo: {} },
	})

	it("rebuilds the chat's session when a temperature is added to the model it runs", () => {
		const controller = makeController()
		SdkController.prototype["handleProviderConfigChange"].call(
			controller as never,
			selectionChange("model-a", { maxTokens: 4321, temperature: 0.3 }) as never,
		)
		expect(controller.rebuildActiveSessionFromSettings).toHaveBeenCalledOnce()
		expect(controller.sessions.updateActiveSessionModel).not.toHaveBeenCalled()
	})

	it("swaps the model in place when only the model id changes", () => {
		const controller = makeController()
		SdkController.prototype["handleProviderConfigChange"].call(
			controller as never,
			selectionChange("model-b", { maxTokens: 4321 }) as never,
		)
		expect(controller.rebuildActiveSessionFromSettings).not.toHaveBeenCalled()
		expect(controller.sessions.updateActiveSessionModel).toHaveBeenCalledWith("model-b")
	})

	it("leaves a chat on its own profile as it is", () => {
		const controller = { ...makeController(), focusedChatHasOwnProfile: () => true }
		SdkController.prototype["handleProviderConfigChange"].call(
			controller as never,
			selectionChange("model-b", { maxTokens: 4321, temperature: 0.3 }) as never,
		)
		expect(controller.rebuildActiveSessionFromSettings).not.toHaveBeenCalled()
		expect(controller.sessions.updateActiveSessionModel).not.toHaveBeenCalled()
		expect(controller.scheduleProviderConfigStatePost).toHaveBeenCalledOnce()
	})
})

describe("what a paired device is shown of a chat", () => {
	const stored = [
		{ ts: 10, type: "say", say: "task", text: "first prompt" },
		{ ts: 20, type: "say", say: "text", text: "first answer" },
	]

	function makeController(loaded?: { taskId: string; messages: unknown[] }) {
		const controller = {
			taskProxies: new Map<string, unknown>(),
			task: loaded
				? { taskId: loaded.taskId, messageStateHandler: { getClineMessages: () => loaded.messages } }
				: undefined,
			storedChatViews: new Map(),
			backgroundCommandRunning: false,
			foregroundCommands: { isRunning: false },
			messages: { finalizeMessagesForSave: (messages: unknown[]) => messages },
			taskHistory: {
				findHistoryItem: vi.fn().mockResolvedValue({ id: "chat-1", task: "first prompt", ts: 10 }),
				findStoredHistoryItem: vi.fn().mockResolvedValue(undefined),
				getClineMessages: vi.fn().mockResolvedValue(stored),
			},
			getTurnStateTrackerFor: () => ({ currentPhase: "idle" }),
			storedMessagesForRemote: (sessionId: string) =>
				SdkController.prototype["storedMessagesForRemote"].call(controller as never, sessionId),
		}
		return controller
	}

	const view = (controller: ReturnType<typeof makeController>) =>
		SdkController.prototype.getRemoteChatView.call(controller as never, "chat-1")

	it("shows a chat loaded nowhere from its stored messages, not as an empty chat", async () => {
		const controller = makeController()
		expect((await view(controller))?.messages).toEqual(stored)
	})

	it("reads a chat loaded nowhere once for the relay's repeated asks", async () => {
		const controller = makeController()
		await view(controller)
		await view(controller)
		await view(controller)
		expect(controller.taskHistory.getClineMessages).toHaveBeenCalledOnce()
	})

	it("shows a loaded chat from the chat itself", async () => {
		const live = [{ ts: 30, type: "say", say: "text", text: "live" }]
		const controller = makeController({ taskId: "chat-1", messages: live })
		expect((await view(controller))?.messages).toEqual(live)
		expect(controller.taskHistory.getClineMessages).not.toHaveBeenCalled()
	})

	it("shows a chat whose stored messages cannot be read as empty, without failing", async () => {
		const controller = makeController()
		controller.taskHistory.getClineMessages.mockRejectedValue(new Error("unreadable"))
		expect((await view(controller))?.messages).toEqual([])
	})
	const name = (controller: ReturnType<typeof makeController>) =>
		SdkController.prototype.getRemoteChatName.call(controller as never, "chat-1")

	it("names a chat for the relay's list without reading its messages, as the view names it", async () => {
		const controller = makeController()
		expect(await name(controller)).toEqual({ title: (await view(controller))?.title, isActive: false })
		controller.taskHistory.getClineMessages.mockClear()
		await name(controller)
		expect(controller.taskHistory.getClineMessages).not.toHaveBeenCalled()
	})

	it("names a chat by its stored name, and says when it is the chat open in this window", async () => {
		const controller = makeController({ taskId: "chat-1", messages: [] })
		controller.taskHistory.findStoredHistoryItem.mockResolvedValue({
			id: "chat-1",
			task: "first prompt",
			title: "Renamed",
			ts: 10,
		})
		expect(await name(controller)).toEqual({ title: "Renamed", isActive: true })
		expect(controller.taskHistory.findHistoryItem).not.toHaveBeenCalled()
	})

	it("answers nothing for a chat that is nowhere", async () => {
		const controller = makeController()
		controller.taskHistory.findHistoryItem.mockResolvedValue(undefined)
		expect(await name(controller)).toBeUndefined()
	})
})
