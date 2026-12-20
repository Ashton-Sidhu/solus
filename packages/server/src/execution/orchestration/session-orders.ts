
import type { ForwardedMessage } from '@solus/contracts/user'
import type { PromptAttachment } from './prompt-attachments'
import type { Activity, ActivityKind, ActivitySubject } from '@solus/contracts/activity'
import type { ExchangeOutcome, OrchestrationItem, PlanDecision } from '@solus/contracts/session-exchange'
import type { Project } from '@solus/contracts/projects'
import type { AgentId, GitCheckout, NormalizedEvent, PermissionMode, PromptDelivery, PromptImageRef, ReasoningEffort, SessionMeta } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import type { TurnEnding } from './exchange-reports'
import type { Exchange } from './exchange'
import type { SessionChildColumns } from '../../data/sessions/session-delegations'

export interface RunExchanges {
  runId: string
  sessionId: string
  exchangeIds: readonly string[]
}

export interface SettledRun extends RunExchanges {
  outcome: ExchangeOutcome
  resultText?: string
  error?: string
  durationMs?: number
  toolCallCount?: number
  provider: AgentId
  model?: string
  executedModel?: string
  projectScope?: string
  gitContext?: GitCheckout | null
  hasBackgroundWork?: boolean
}

export interface CreateSessionOrder {
  forwarded?: ForwardedMessage
  sessionId?: string
  sourceSessionId?: string
  permissionMode?: PermissionMode
  prompt: string
  title?: string
  provider: AgentId
  modelId: string
  reasoningEffort: ReasoningEffort
  contextWindow: number | null
  cwd: string
  worktreeBaseBranch?: string | null
  worktreeSiblingBaseBranch?: string | null
  projectId: string | null
  exchangeIds?: string[]
  delegation?: { parentSessionId: string; messageId: string; createdAt: number }
  place?: SessionChildColumns
  imageAttachmentRefs?: PromptImageRef[]
}

export type SpawnOrder = Omit<CreateSessionOrder, 'exchangeIds' | 'delegation' | 'place' | 'imageAttachmentRefs'> & { attachments?: PromptAttachment[]; independent?: boolean; topLevel?: boolean; isolation?: 'worktree' }

export interface SendOrder {
  forwarded?: ForwardedMessage
  prompt: string
  delivery: PromptDelivery | 'auto'
  notify: boolean
  reportsAlone?: boolean
  permissionMode?: PermissionMode
  attachments?: PromptAttachment[]
  waitMs?: number
  requestId?: string
  releaseRateLimit?: boolean
  restart?: boolean
  model?: ModelChoice
}

export interface ModelChoice {
  provider: AgentId
  modelId: string
  reasoningEffort: ReasoningEffort
}

export interface RateLimitHold {
  resetsAt?: number
  limitType?: string
}

export interface PromptDisposition {
  disposition: 'started' | 'steered' | 'queued'
  queueId?: string
  rateLimitHold?: RateLimitHold
}

export interface PromptOrder {
  forwarded?: ForwardedMessage
  senderSessionId?: string
  reportExchangeIds?: string[]
  exchangeIds?: string[]
  permissionMode?: PermissionMode
  via?: 'session-report'
  imageAttachmentRefs?: PromptImageRef[]
  model?: ModelChoice
}

export interface OrchestratedRuntime {
  activeExchangeIdsFor(sessionId: string): string[]
  queuedExchanges(): Array<{ sessionId: string; queueId: string; exchangeIds: string[]; reportExchangeIds: string[]; started: boolean }>
  sessionMeta(sessionId: string): SessionMeta | null
  recordedSessionMeta?(sessionId: string): Promise<SessionMeta | null>
  createSession(order: CreateSessionOrder): Promise<{ sessionId: string }>
  promptSession(sessionId: string, prompt: string, delivery: PromptDelivery | 'auto', order: PromptOrder): Promise<PromptDisposition>
  releaseRateLimit(sessionId: string, senderSessionId: string | undefined): boolean
  stopSession(id: string, senderSessionId?: string): boolean
  respondToPermission(askingSessionId: string, questionId: string, optionId: string, updatedPlan?: string): boolean
  pendingInputEvents(sessionId: string): NormalizedEvent[]
  replaceQueuedPrompt(sessionId: string, queueId: string, text: string, reportExchangeIds?: string[], exchangeIds?: string[]): boolean
  hasQueuedPrompt(sessionId: string, queueId: string): boolean
  cancelQueuedPrompt(sessionId: string, queueId: string): boolean
  turnEnding(provider: AgentId, sessionId: string, projectScope: string | undefined): Promise<TurnEnding>
  turnOrganization(sessionId: string): Promise<string | undefined>
  project(projectId: string, senderSessionId: string | undefined): Promise<Project | null>
  taskIdFor(sessionId: string): Promise<string | undefined>
  emit(sessionId: string, event: NormalizedEvent): void
  invalidatePlanCaches(sessionId: string): void
  recordActivity(subject: ActivitySubject & { kind: 'session' }, actor: Actor, kind: ActivityKind): Promise<Activity>
  trackWork<T>(work: Promise<T>): Promise<T>
  repliesEnded(senderSessionId: string): void
  delegatedRequestChanged(sessionId: string): void
  needsUserAction(sessionId: string): boolean
}

export interface OrchestratorDeps {
  findPullRequest(checkout: GitCheckout, projectScope: string): Promise<{ number: number; url: string } | null>
}

export interface SentMessage {
  exchangeId: string
  disposition: PromptDisposition['disposition']
  rateLimitHold?: RateLimitHold
  rateLimitReleased?: boolean
  waited?: OrchestrationItem | null
}

export interface SpawnedSession {
  exchangeId: string
  sessionId: string
  starting?: boolean
  waited?: OrchestrationItem | null
}

export type Prompted = PromptDisposition & { rateLimitReleased?: boolean }

export interface SessionStart {
  exchangeId: string
  sessionId: string
  senderSessionId: string | undefined
  dispatchedAt: number
  place?: SessionChildColumns
}

export interface SessionHost {
  start(exchange: Exchange | null, order: SpawnOrder, start: SessionStart): Promise<void>
  prompt(exchange: Exchange, message: SendOrder): Promise<Prompted>
  stop(targetSessionId: string, senderSessionId: string | undefined): boolean | Promise<boolean>
  releaseRateLimit(targetSessionId: string, senderSessionId: string | undefined): boolean | Promise<boolean>
  decidePlan(targetSessionId: string, decision: 'approve' | 'request_changes', actor: Actor, comment?: string): Promise<PlanDecision>
}

export const MAX_WAIT_MS = 600_000

export const ANSWERING_ANOTHER_SESSION = 'Another Solus session sent you this work, and your last message is the reply it reads. '
  + 'Start that reply with one line for the user: "Update: " and then the rest of a sentence that begins with your session\'s name. Use at most ten plain words in the past tense, and give only the one result that matters most: no list of steps, no reasons, no ids, no file names, no numbers. For example "Update: finished the offline queue." or "Update: could not build the app." Solus shows it to the user after your session\'s name. '
  + 'Then give at most three short lines, with no introduction and no repeat of the first line: what you produced by id or link (branch, pull request, plans, works, sessions you started), what is still open, and what the user must decide. Leave out a line that has nothing to say. '
  + 'Put longer detail in a task comment or a work, not in the reply. '
  + 'Do not stop to ask a question you can settle yourself: choose the sensible default, say so in your reply, and continue. Ask the user only when you cannot continue without a decision that only they can make. '
  + 'For nested work, keep wait_seconds=0, then end the turn while it runs. Its report wakes you. Read the result, do any required follow-up, and only then give your final reply. '
  + 'An ended turn with open child work is not a final result for the session that sent this request. '
  + 'Do not use solus_session_send to message the session that sent you this work; your reply reaches it. '
  + 'Do not watch or poll a pull request for that session: put its URL, its head commit SHA, and its pending checks and reviews in your reply, and the session that sent you the work watches it.'

