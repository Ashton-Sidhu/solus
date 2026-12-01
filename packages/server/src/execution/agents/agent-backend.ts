import type EventEmitter from 'events'
import type {
  AgentId,
  AgentMetadata,
  AgentUsageLimits,
  EnrichedError,
  IpcContext,
  NormalizedEvent,
  PlanDescriptor,
  PluginCommandsResult,
  PromptOptions,
  PromptVia,
  ThreadGoal,
  ThreadGoalSetRequest,
} from '@solus/contracts/types'
import type { HistoryFindRequest, ProviderHistoryPage, SessionLoadMessage, SessionPreviewResult } from '@solus/contracts/session-history'
import type { HistoryFindResult } from '../../data/sessions/history-find'
import type { AgentRunRequest, AgentRunSessionState } from './agent-runner'
import type { SessionFolderGate } from './session-folder-gate'
import type { TurnSeat } from '../seats/seat-manager'
import type { ProviderRuntime } from '../seats/provider-runtime'
import type { ThreadFile } from '../../sync/sessions/session-archive-writer'
import type { ThreadImportRequest, ThreadImportResult } from './thread-import'

export interface PermissionResponder {
  getPendingInfo(questionId: string): { toolName: string; sessionId: string | null } | undefined
  /** `feedback` is text for a denial; only a request that advertised `supportsFeedback` is sent one. */
  respondToPermission(questionId: string, decision: string, updatedPayload?: string, feedback?: string): boolean
  respondToQuestion(questionId: string, answers: Record<string, string>): boolean
  clearPendingForSession(sessionId: string): void
  setCurrentSessionId(sessionId: string): void
}

export interface RunHandle {
  /** The provider's thread id, promoted from its session_init. Null until then. */
  agentSessionId: string | null
  /** Solus's id for the conversation this run belongs to. Given by
   *  SessionRuntime in `AgentRunSessionState`, and the only address a
   *  pre-session_init run has. */
  sessionId?: string
  persistence: 'session' | 'ephemeral'
  startedAt: number
  toolCallCount: number
  sawPermissionRequest: boolean
  permissionDenials: Array<{ tool_name: string; tool_use_id: string }>
  abortController: AbortController
  /** Ends the run's token on the MCP endpoint; its tools are not reachable after the run. */
  releaseTools?: () => void
  /** Promise that settles when the run completes. Set up by the backend in startRun. */
  runPromise: Promise<void>
  /** Final assistant result reported by task_complete, when the provider supplies it. */
  resultText?: string
  /** The model the provider reported running for the root agent, which can
   *  differ from the one requested. Absent when the provider named none. */
  executedModel?: string
  _resolveRun: () => void
  _rejectRun: (err: Error) => void
}

/** What the backend currently believes about its own runs. Diagnostic only:
 *  read when the run watchdog is about to declare a session dead, so the log
 *  says whether the run vanished, finished without an `exit`, or is alive
 *  under a different provider thread id. */
export interface RunTrackingSnapshot {
  activeRunSessionIds: string[]
  pendingRunSessionIds: Array<string | null>
  finishedRunSessionIds: string[]
}

export interface BackendEvents {
  normalized: (sessionId: string | null, event: NormalizedEvent) => void
  /** `run` is the run that ended, as for `error`. */
  exit: (sessionId: string | null, code: number | null, signal: string | null, run?: RunHandle) => void
  /** `run` is the failed run. A run that fails before session_init has no
   *  provider id, so `run` is the only way to find its session. */
  error: (sessionId: string | null, err: Error, run?: RunHandle) => void
  /** A command or a native sub-agent the agent left running finished after
   *  its turn ended. The control plane wakes the session with `prompt`, sent
   *  `via` the given origin. Codex only: Claude wakes itself inside its open
   *  query. */
  'background-task-completed': (sessionId: string, prompt: string, via: PromptVia | undefined) => void
  /** The last background task of a session ended on its own and nothing wakes
   *  the agent for it (a Codex native sub-agent nested under another one). The
   *  control plane ends the session's background wait. Codex only. */
  'background-work-ended': (sessionId: string) => void
  /** The agent could not continue its thread where this run is (another member's
   *  seat, or another host after the session cloud copy), so the thread goes on in
   *  a new agent session that reads the handoff transcript. The control plane
   *  draws the handoff divider, as for a switch. ACP agents only. */
  'thread-handed-off': (sessionId: string, model: string | null) => void
}

/** Named parameters for a single provider backend's paged history read. */
export interface ProviderPageRequest {
  sessionId: string
  projectPath?: string
  turnLimit: number
  before?: string
  cachePage?: boolean
}

/**
 * Session-tied runtime contract implemented by each agent provider.
 * SessionRuntime depends only on this surface — backends swap without
 * touching session lifecycle, queueing, or worktree logic.
 */
export interface AgentBackend extends EventEmitter {
  readonly id: AgentId
  readonly metadata: AgentMetadata
  /** The backend resumes a thread in another working directory, so a session
   *  that moved to another checkout goes on in the same thread. A backend
   *  without it forks the thread into the new directory. */
  readonly resumesInAnotherDirectory?: boolean
  /** Whether the backend forks a thread natively (for example Claude
   *  `--fork-session` or Codex `thread/fork`). When `false`, `SessionRuntime`
   *  forks by starting a new thread seeded with a handoff of the source
   *  conversation's history. */
  readonly supportsNativeFork?: boolean

  startRun(request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle
  /** Append input to the provider's active turn. Expected turn-boundary races
   *  return null; provider failures reject. The accepted run handle anchors the
   *  caller's completion lifecycle to the exact turn that consumed the input. */
  steerSession(
    sessionId: string,
    options: Pick<PromptOptions, 'prompt' | 'imageAttachments'>,
  ): Promise<RunHandle | null>
  cancelSession(sessionId: string): boolean
  /** Keep an event that the host made for the running turn, such as an agent
   *  card, in the history that Solus keeps for this provider. Absent when the
   *  provider keeps its own history (Claude, Codex) or writes its own rows (replay). */
  keepHostEvent?(sessionId: string, event: NormalizedEvent): void
  /** Set whether a running command holds the turn; returns its canonical item ID.
   * Accepts the command item ID or the terminal session ID shown to the agent. */
  setBackgroundCommandWaiting?(sessionId: string, taskId: string, waiting: boolean): string | null
  /** ACP may show the agent a task ID that differs from the tool call ID Solus receives. */
  backgroundCommandsForWait?(sessionId: string): Array<{ id: string; command: string }> | undefined
  /** Stop one background task without ending the turn. Return 'missing' when
   *  the host should clear a stale task. False leaves recovery to the provider. */
  stopBackgroundTask?(sessionId: string, taskId: string): Promise<boolean | 'missing'>
  stopNativeSubagent?(sessionId: string, toolId: string): Promise<boolean>
  /** Whether work the agent left running outlives its turn's end. Absent when
   *  a provider's background tasks end with its run (Claude). */
  hasBackgroundTasks?(sessionId: string): boolean
  /** Give the backend the folders of each session, for a provider that asks for a path outside its working directory. */
  useSessionFolders?(folders: SessionFolderGate): void
  isSessionRunning(sessionId: string): boolean
  getSessionHandle(sessionId: string): RunHandle | undefined
  /** Runs that haven't received session_init yet (pre-session_init window). */
  getPendingHandles(): RunHandle[]
  /** Diagnostic only; every real backend inherits it from BaseAgentBackend. */
  runTrackingSnapshot?(): RunTrackingSnapshot
  getEnrichedError(sessionId: string | null, exitCode: number | null): EnrichedError
  /** When `limit` is set, returns only the most recent `limit` messages (windowed load for fast hydration). */
  loadSession(sessionId: string, projectPath?: string, limit?: number): Promise<SessionLoadMessage[]>
  loadSessionPage?(request: ProviderPageRequest): Promise<ProviderHistoryPage>
  findSessionHistory?(sessionId: string, request: HistoryFindRequest, before: string): Promise<HistoryFindResult<SessionLoadMessage> | undefined>
  /** The rows from the start of a transcript through its first turn, read from the start. */
  loadSessionFirstTurn?(sessionId: string, projectPath?: string): Promise<SessionLoadMessage[]>
  loadSessionPreview?(sessionId: string, projectPath?: string): Promise<SessionPreviewResult>
  /** The provider's own files of a thread on this host, which a turn commit of the session
   *  repository carries (docs/plans/portable-sessions.md §5). Absent for a provider that keeps none. */
  threadFiles?(threadId: string, projectPath?: string): Promise<ThreadFile[]>
  /** Restore provider files under the acting person's home before the next turn. */
  importThread?(request: ThreadImportRequest): Promise<ThreadImportResult>
  listPlans(projectPath: string | undefined, allProjects: boolean): Promise<PlanDescriptor[]>
  invalidatePlanCache?(sessionId: string): void
  loadPlanContent(sessionId: string, projectPath: string, planToolUseId: string): Promise<string | null>
  getThreadGoal?(threadId: string): Promise<ThreadGoal | null>
  setThreadGoal?(request: ThreadGoalSetRequest): Promise<ThreadGoal>
  clearThreadGoal?(threadId: string): Promise<boolean>
  /** Filesystem plugin/skill commands, plus SDK built-in commands when `ctx` is given. `seat`: whose agent folders; absent, the host's. */
  listPluginCommands(workingDirectory: string, ctx?: IpcContext, seat?: TurnSeat): Promise<PluginCommandsResult>
  /** Invalidates cached plugin/skill commands after an external install. */
  refreshPluginCommands(): Promise<void>
  /** Asks the agent which models it offers the account, without a turn: for an agent that reports them only when a session opens. `seat`: whose sign-in; absent, the host's. */
  refreshModels?(seat?: TurnSeat): Promise<void>
  /** Asks for an incremental refresh of durable session metadata when the
   *  provider supports it. Requests in a short window cost one refresh. */
  requestSessionIndexRefresh?(): void
  /** Subscription quota windows, when the provider exposes them; for a member's seat or custom provider instance when given. */
  readUsageLimits?(seat?: TurnSeat, runtime?: ProviderRuntime): Promise<AgentUsageLimits | null>

  shutdown?(): void
  readonly permissions: PermissionResponder
}
