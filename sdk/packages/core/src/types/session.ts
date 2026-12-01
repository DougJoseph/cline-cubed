import type * as LlmsProviders from "@cline/llms";
import type { AgentFinishReason } from "@cline/shared";
import type { SessionAccumulatedUsage } from "../runtime/host/runtime-host";
import type { BuiltRuntime } from "../runtime/orchestration/session-runtime";
import type { SessionRuntime } from "../runtime/orchestration/session-runtime-orchestrator";
import type { SessionCompactionState } from "../session/models/session-compaction";
import type { SessionRow } from "../session/models/session-row";
import type { RootSessionArtifacts } from "../session/services/session-service";
import type { SessionSource, SessionStatus } from "./common";
import type { CoreAgentMode, CoreSessionConfig } from "./config";

export type ActiveSession = {
	sessionId: string;
	config: CoreSessionConfig;
	sessionMetadata?: Record<string, unknown>;
	artifacts?: RootSessionArtifacts;
	source: SessionSource;
	startedAt: string;
	updatedAt: string;
	status: SessionStatus;
	endedAt?: string | null;
	exitCode?: number | null;
	pendingPrompt?: string;
	runtime: BuiltRuntime;
	agent: SessionRuntime;
	started: boolean;
	aborting: boolean;
	interactive: boolean;
	persistedMessages?: LlmsProviders.MessageWithMetadata[];
	compactionState?: SessionCompactionState;
	compactionStateWriteQueue?: Promise<void>;
	activeTeamRunIds: Set<string>;
	pendingTeamRunUpdates: TeamRunUpdate[];
	teamRunWaiters: Array<() => void>;
	pendingPrompts: PendingPrompt[];
	drainingPendingPrompts: boolean;
	/**
	 * LOCAL PATCH (2026-11-26): true from the moment `runTurn` starts a turn until that turn
	 * settles. The agent counts a run as started only once its own run begins, after the host has
	 * set the turn up, so `agent.canStartRun()` alone still answers yes during that setup; a
	 * prompt queued then was drained into a second turn, the agent refused it, and the refusal
	 * failed the whole session. Checked alongside `canStartRun()` wherever a run may start.
	 */
	turnInFlight?: boolean;
	pluginSandboxShutdown?: () => Promise<void>;
	turnUsageBaseline?: SessionAccumulatedUsage;
	turnAggregateUsageBaseline?: SessionAccumulatedUsage;
	turnPrimaryUsage?: SessionAccumulatedUsage;
	turnUsageByAgent?: Map<string, SessionAccumulatedUsage>;
	lastInteractiveTurnFinishReason?: AgentFinishReason;
	/**
	 * Set to `true` once the assistant successfully invoked the canonical
	 * completion tool (`submit_and_exit`) for this session. Used to:
	 *
	 * 1. Emit `task.completed` exactly once at the moment the assistant
	 *    declares completion (parity with original Cline's
	 *    `attempt_completion`).
	 * 2. Suppress the fallback `task.completed` emission from
	 *    `emitTaskCompletedOnTeardown(...)` so the same logical completion
	 *    is not reported twice.
	 *
	 * Non-interactive sessions that finish without ever calling the
	 * completion tool still receive a `task.completed` from the teardown
	 * fallback.
	 */
	submitAndExitObserved: boolean;
	/**
	 * Set to `true` the moment `task.completed` is emitted for this session,
	 * whether by the `submit_and_exit` observer or by the teardown fallback
	 * (`emitTaskCompletedOnTeardown`). Enforces the invariant of exactly one
	 * `task.completed` per session regardless of which teardown path runs.
	 */
	taskCompletedEmitted: boolean;
};

export type PendingPrompt = {
	id: string;
	prompt: string;
	mode?: CoreAgentMode;
	delivery: "queue" | "steer";
	userImages?: string[];
	userFiles?: string[];
};

export type TeamRunUpdate = {
	runId: string;
	agentId: string;
	taskId?: string;
	status: "completed" | "failed" | "cancelled" | "interrupted";
	error?: string;
	iterations?: number;
};

export type StoredMessageWithMetadata = LlmsProviders.MessageWithMetadata;

export type PreparedTurnInput = {
	prompt: string;
	userImages?: string[];
	userFiles?: string[];
};

// ── Persistence interfaces ────────────────────────────────────────────

export interface PersistedSessionUpdateInput {
	sessionId: string;
	expectedStatusLock?: number;
	status?: SessionStatus;
	endedAt?: string | null;
	exitCode?: number | null;
	prompt?: string | null;
	metadata?: Record<string, unknown> | null;
	title?: string | null;
	parentSessionId?: string | null;
	parentAgentId?: string | null;
	agentId?: string | null;
	conversationId?: string | null;
	setRunning?: boolean;
	/**
	 * LOCAL PATCH (2026-11-30): the process the session now runs in.
	 *
	 * A session's process number was written only when the session was created. A session resumed
	 * in a later process (after the editor reloaded) kept the old, ended process's number, and the
	 * dead-process cleanup (`reconcileDeadSessions`) then marked the live session failed at the end
	 * of each of its turns. A status write for a session that is running or idle sets this to the
	 * writing process, so the record names the process the session lives in.
	 */
	pid?: number;
	/**
	 * LOCAL PATCH (2026-09-02): do not stamp `updatedAt` for this write.
	 *
	 * `updatedAt` is what a session list is ordered by, so it means "when this session was last
	 * USED". Some writes are bookkeeping about a session rather than work in it — renaming it,
	 * marking it a favourite — and stamping those sends a chat to the top of the list for a
	 * change that is not use. Such a write sets this; every other write leaves it alone and the
	 * date is stamped as before.
	 */
	preserveUpdatedAt?: boolean;
	/**
	 * LOCAL PATCH (2026-09-04): metadata keys to REMOVE from the stored metadata.
	 *
	 * `metadata` is MERGED onto what is stored (see `mergeMetadata` in persistence-service.ts),
	 * so a caller can no longer delete a key by leaving it out of the object it writes. Removal
	 * has to be said out loud instead. Consumed by the persistence service; the adapter never
	 * sees it — it receives the already-merged object.
	 */
	removeMetadataKeys?: string[];
}

export interface SessionPersistenceAdapter {
	ensureSessionsDir(): string;
	upsertSession(row: SessionRow): Promise<void>;
	getSession(sessionId: string): Promise<SessionRow | undefined>;
	listSessions(options: {
		limit: number;
		parentSessionId?: string;
		status?: string;
	}): Promise<SessionRow[]>;
	updateSession(
		input: PersistedSessionUpdateInput,
	): Promise<{ updated: boolean; statusLock: number }>;
	deleteSession(sessionId: string, cascade: boolean): Promise<boolean>;
	enqueueSpawnRequest(input: {
		rootSessionId: string;
		parentAgentId: string;
		task?: string;
		systemPrompt?: string;
	}): Promise<void>;
	claimSpawnRequest(
		rootSessionId: string,
		parentAgentId: string,
	): Promise<string | undefined>;
}

export interface SessionMessagesArtifactUploader {
	uploadMessagesFile(input: {
		sessionId: string;
		path: string;
		contents: string;
		row?: SessionRow;
	}): Promise<void>;
}
