import type { CodexToolApproval } from '@solus/contracts/provider-instances'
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
  ThreadGoal,
  ThreadGoalSetRequest,
} from '@solus/contracts/types'
import type { HistoryFindRequest, ProviderHistoryPage, SessionLoadMessage, SessionPreviewResult } from '@solus/contracts/session-history'
import type { HistoryFindResult } from '../../data/sessions/history-find'
import type { AgentRunRequest, AgentRunSessionState } from './agent-runner'
import type { JsonlAnchorCursor } from './jsonl-tail-reader'
import type { SessionFolderGate } from './session-folder-gate'
import type { GoalHoldGate } from './goal-hold-gate'
import type { TurnSeat } from '../seats/seat-manager'
import type { ProviderRuntime } from '../seats/provider-runtime'
import type { ThreadFile } from '../../sync/sessions/session-archive-writer'
import type { ThreadImportRequest, ThreadImportResult } from './thread-import'

export interface PendingToolApproval {
  tool: string
  allowSession: boolean
  project?: { personKey: string; approval: CodexToolApproval }
}

export interface PermissionResponder {
  getPendingInfo(questionId: string): { toolName: string; sessionId: string | null; toolApproval?: PendingToolApproval } | undefined
  respondToPermission(questionId: string, decision: string, updatedPayload?: string, feedback?: string): boolean
  respondToQuestion(questionId: string, answers: Record<string, string>): boolean
  clearPendingForSession(sessionId: string): void
  setCurrentSessionId?(sessionId: string): void
}

export interface RunHandle {
  personKey?: string
  agentSessionId: string | null
  sessionId?: string
  persistence: 'session' | 'ephemeral'
  startedAt: number
  toolCallCount: number
  sawPermissionRequest: boolean
  permissionDenials: Array<{ tool_name: string; tool_use_id: string }>
  abortController: AbortController
  releaseTools?: () => void
  runPromise: Promise<void>
  resultText?: string
  executedModel?: string
  _resolveRun: () => void
  _rejectRun: (err: Error) => void
}

export interface RunTrackingSnapshot {
  activeRunSessionIds: string[]
  pendingRunSessionIds: Array<string | null>
  finishedRunSessionIds: string[]
}

export interface ProviderPageRequest {
  sessionId: string
  projectPath?: string
  turnLimit: number
  before?: string
  cachePage?: boolean
  compactTurns?: boolean
}

export interface TranscriptMark {
  path: string
  lastLine: JsonlAnchorCursor
}

export interface TranscriptGrowth {
  messages: SessionLoadMessage[]
  mark: TranscriptMark | null
}

export interface AgentBackend extends EventEmitter {
  readonly id: AgentId
  readonly metadata: AgentMetadata
  readonly resumesInAnotherDirectory?: boolean
  readonly supportsNativeFork?: boolean

  startRun(request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle
  steerSession(
    sessionId: string,
    options: Pick<PromptOptions, 'prompt' | 'imageAttachments'> & Pick<AgentRunRequest, 'fileAttachments'> & {
      requireReady?: boolean
      /** Return null unless the agent received the message, so that the caller can queue it. */
      confirmReceipt?: boolean
    },
  ): Promise<RunHandle | null>
  cancelSession(sessionId: string): boolean
  keepHostEvent?(sessionId: string, event: NormalizedEvent): void
  setBackgroundCommandWaiting?(sessionId: string, taskId: string, waiting: boolean): string | null
  backgroundCommandsForWait?(sessionId: string): Array<{ id: string; command: string }> | undefined
  releaseIdleCommands?(sessionId: string, personKey: string | null): void
  stopBackgroundTask?(sessionId: string, taskId: string): Promise<boolean | 'missing'>
  stopNativeSubagent?(sessionId: string, toolId: string): Promise<boolean>
  hasBackgroundTasks?(sessionId: string): boolean
  useSessionFolders?(folders: SessionFolderGate): void
  useGoalHolds?(holds: GoalHoldGate): void
  isSessionRunning(sessionId: string): boolean
  getSessionHandle(sessionId: string): RunHandle | undefined
  getPendingHandles(): RunHandle[]
  runTrackingSnapshot?(): RunTrackingSnapshot
  getEnrichedError(sessionId: string | null, exitCode: number | null): EnrichedError
  loadSession(sessionId: string, projectPath?: string, limit?: number): Promise<SessionLoadMessage[]>
  /** The rows written after `since`, or every row without it. Null when the transcript did more than grow. */
  loadSessionGrowth?(sessionId: string, projectPath: string | undefined, since: TranscriptMark | null): Promise<TranscriptGrowth | null>
  loadSessionPage?(request: ProviderPageRequest): Promise<ProviderHistoryPage>
  findSessionHistory?(sessionId: string, request: HistoryFindRequest, before: string): Promise<HistoryFindResult<SessionLoadMessage> | undefined>
  loadSessionFirstTurn?(sessionId: string, projectPath?: string): Promise<SessionLoadMessage[]>
  loadSessionPreview?(sessionId: string, projectPath?: string): Promise<SessionPreviewResult>
  threadFiles?(threadId: string, projectPath?: string): Promise<ThreadFile[]>
  importThread?(request: ThreadImportRequest): Promise<ThreadImportResult>
  listPlans(projectPath: string | undefined, allProjects: boolean): Promise<PlanDescriptor[]>
  invalidatePlanCache?(sessionId: string): void
  loadPlanContent(sessionId: string, projectPath: string, planToolUseId: string): Promise<string | null>
  getThreadGoal?(threadId: string): Promise<ThreadGoal | null>
  setThreadGoal?(request: ThreadGoalSetRequest): Promise<ThreadGoal>
  clearThreadGoal?(threadId: string): Promise<boolean>
  listPluginCommands(workingDirectory: string, ctx?: IpcContext, seat?: TurnSeat, runtime?: ProviderRuntime): Promise<PluginCommandsResult>
  refreshPluginCommands(): Promise<void>
  refreshModels?(seat?: TurnSeat): Promise<void>
  metadataFor?(seat: TurnSeat | undefined): AgentMetadata
  forgetModels?(seat: TurnSeat): void
  requestSessionIndexRefresh?(): void
  readUsageLimits?(seat?: TurnSeat, runtime?: ProviderRuntime): Promise<AgentUsageLimits | null>

  shutdown?(): void
  readonly permissions: PermissionResponder
}
