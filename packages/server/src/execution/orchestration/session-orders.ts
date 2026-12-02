/**
 * The session orchestration layer: one session starting another, sending it
 * messages, hearing its results, and a person answering what it asks along the
 * way. Two roles share it (docs/plans/session-exchanges-on-session-host.md).
 * `SessionExchanges` runs on the host of the target session and writes where
 * each exchange stands. `SessionOrchestrator` runs on the host of the sender
 * and is the only thing that emits `agent_conversation_update`.
 *
 * The control plane runs turns and knows nothing about exchanges beyond the
 * opaque ids a run carries. It reports what happens to those runs through the
 * hooks of `SessionExchanges`; both roles call back into it only through
 * `OrchestratedRuntime`.
 *
 * Host-local receipts preserve exchanges, results, and report delivery. A
 * restart restores queued work as held and marks uncertain running work of
 * this host interrupted; it never repeats provider execution automatically.
 * An exchange to a session on another host stays open, and that host is read again.
 */

import type { Activity, ActivityKind, ActivitySubject } from '@solus/contracts/activity'
import type { ExchangeOutcome, OrchestrationItem, PlanDecision } from '@solus/contracts/session-exchange'
import type { Codebase } from '@solus/contracts/codebases'
import type { AgentId, GitCheckout, NormalizedEvent, PermissionMode, PromptDelivery, PromptImageRef, ReasoningEffort, SessionMeta } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import type { TurnEnding } from './exchange-reports'
import type { Exchange } from './exchange'
import type { SessionChildColumns } from '../../data/sessions/session-delegations'

/** A run of the control plane and the exchanges it answers. */
export interface RunExchanges {
  runId: string
  /** The session the run belongs to. */
  sessionId: string
  exchangeIds: readonly string[]
}

export interface SettledRun extends RunExchanges {
  outcome: ExchangeOutcome
  resultText?: string
  /** Why a failed run ended, when the provider said. */
  error?: string
  durationMs?: number
  toolCallCount?: number
  provider: AgentId
  /** The model the run asked for, and the one the provider reported running. */
  model?: string
  executedModel?: string
  projectScope?: string
  gitContext?: GitCheckout | null
  /** Work the agent left running outlives the turn (Codex); its wake turn answers. */
  hasBackgroundWork?: boolean
}

export interface CreateSessionOrder {
  sessionId?: string
  /** The calling session supplies authority and preferences, without implying child ownership. */
  sourceSessionId?: string
  permissionMode?: PermissionMode
  prompt: string
  /** The sender's name for the session; absent, the host names it from the prompt. */
  title?: string
  provider: AgentId
  modelId: string
  reasoningEffort: ReasoningEffort
  contextWindow: number | null
  cwd: string
  worktreeBaseBranch?: string | null
  /** The branch at the source commit for other repositories, or null to use their defaults. */
  worktreeSiblingBaseBranch?: string | null
  /** The codebase the new session starts with: a child gets the codebase of its sender (docs/plans/codebases.md decision 5). */
  codebaseId: string | null
  exchangeIds?: string[]
  delegation?: { parentSessionId: string; messageId: string; createdAt: number }
  /** Where the new session sits in its parent's tree, from the host of the parent. */
  place?: SessionChildColumns
  imageAttachmentRefs?: PromptImageRef[]
}

/** What a sender orders started. `attachments` are absolute paths on this host;
 *  the files go to the host that runs the session. `isolation` is for a session
 *  on another host: that host reads its own checkout and plans the worktree. */
export type SpawnOrder = Omit<CreateSessionOrder, 'exchangeIds' | 'delegation' | 'place' | 'imageAttachmentRefs'> & { attachments?: string[]; independent?: boolean; isolation?: 'worktree' }

/** One message to an existing session. */
export interface SendOrder {
  prompt: string
  delivery: PromptDelivery
  notify: boolean
  permissionMode?: PermissionMode
  /** Absolute paths on this host. */
  attachments?: string[]
  waitMs?: number
  requestId?: string
  /** Release the target's rate-limit hold first, as the person's Send now does. */
  releaseRateLimit?: boolean
  /** Stop the target's turn in progress first; the message runs after the prompts already queued. */
  restart?: boolean
  /** The provider and model the message runs on. Another provider hands the session off when the message starts (plans/021). */
  model?: ModelChoice
}

/** A provider and model a sender chose, already checked against the host's catalog. */
export interface ModelChoice {
  provider: AgentId
  modelId: string
  reasoningEffort: ReasoningEffort
}

/** A queued message that a provider limit holds until the reset. `resetsAt`
 *  counts milliseconds; it is absent when the provider gave no reset time. */
export interface RateLimitHold {
  resetsAt?: number
  limitType?: string
}

/** What one message to a session became. */
export interface PromptDisposition {
  disposition: 'started' | 'steered' | 'queued'
  queueId?: string
  rateLimitHold?: RateLimitHold
}

export interface PromptOrder {
  /** The session whose agent sent the prompt: the turn acts for the person it works for (plans/019 decision 5). */
  senderSessionId?: string
  reportExchangeIds?: string[]
  exchangeIds?: string[]
  permissionMode?: PermissionMode
  via?: 'session-report'
  /** Images the sender attached, already in this host's attachment store. */
  imageAttachmentRefs?: PromptImageRef[]
  model?: ModelChoice
}

/** What the orchestrator needs from the control plane that runs the turns.
 *  Every session is named by its session id (docs/plans/session-identity.md). */
export interface OrchestratedRuntime {
  activeExchangeIdsFor(sessionId: string): string[]
  queuedExchanges(): Array<{ sessionId: string; queueId: string; exchangeIds: string[]; reportExchangeIds: string[]; started: boolean }>
  sessionMeta(sessionId: string): SessionMeta | null
  /** A session the index does not hold yet, from its record: a fork that no turn has run in. */
  recordedSessionMeta?(sessionId: string): Promise<SessionMeta | null>
  createSession(order: CreateSessionOrder): Promise<{ sessionId: string }>
  promptSession(sessionId: string, prompt: string, delivery: PromptDelivery, order: PromptOrder): Promise<PromptDisposition>
  /** Releases the rate-limit hold of a session, for the person that `senderSessionId` works for; false when no limit holds it.
   *  With no sender session (an outside app), for the tool call's person. */
  releaseRateLimit(sessionId: string, senderSessionId: string | undefined): boolean
  /** `senderSessionId` is the agent session that asked for the stop; none for a person, the host, or an outside app. */
  stopSession(id: string, senderSessionId?: string): boolean
  /** Answers a permission the asking session is waiting on; false when it is not. */
  respondToPermission(askingSessionId: string, questionId: string, optionId: string, updatedPlan?: string): boolean
  pendingInputEvents(sessionId: string): NormalizedEvent[]
  replaceQueuedPrompt(sessionId: string, queueId: string, text: string, reportExchangeIds?: string[], exchangeIds?: string[]): boolean
  hasQueuedPrompt(sessionId: string, queueId: string): boolean
  cancelQueuedPrompt(sessionId: string, queueId: string): boolean
  /** How the session's last turn ended, read from its transcript. */
  turnEnding(provider: AgentId, sessionId: string, projectScope: string | undefined): Promise<TurnEnding>
  /** The organization a session works in; undefined for Local work. */
  turnOrganization(sessionId: string): Promise<string | undefined>
  /** The record of a codebase as the person of `senderSessionId` reads it, to send with a session that starts on a different host. */
  codebase(codebaseId: string, senderSessionId: string | undefined): Promise<Codebase | null>
  /** The task a session works on. */
  taskIdFor(sessionId: string): Promise<string | undefined>
  emit(sessionId: string, event: NormalizedEvent): void
  invalidatePlanCaches(sessionId: string): void
  /** Record what a person did to a session as its activity (plans/012 §5). */
  recordActivity(subject: ActivitySubject & { kind: 'session' }, actor: Actor, kind: ActivityKind): Promise<Activity>
  /** Holds a host update until the work settles. */
  trackWork<T>(work: Promise<T>): Promise<T>
  /** The sender waits on no more reports, and the last one has reached it:
   *  a sender that no report woke stops waiting in 'background'. */
  repliesEnded(senderSessionId: string): void
  /** What a session this one started waits on the person for changed
   *  (`SessionOrchestrator.delegatedRequestOf`). */
  delegatedRequestChanged(sessionId: string): void
}

export interface OrchestratorDeps {
  /** The pull request opened from a checkout's branch, if any. */
  findPullRequest(checkout: GitCheckout, projectScope: string): Promise<{ number: number; url: string } | null>
}

/** One message the sender sent to an existing session. */
export interface SentMessage {
  exchangeId: string
  disposition: PromptDisposition['disposition']
  /** The message waits in the queue behind the target's rate limit. */
  rateLimitHold?: RateLimitHold
  /** With `releaseRateLimit`: whether a limit held the target and was released. */
  rateLimitReleased?: boolean
  /** With a wait: the report or notice that arrived in time, or null when none did. */
  waited?: OrchestrationItem | null
}

export interface SpawnedSession {
  exchangeId: string
  sessionId: string
  /** The provider has not started the session's thread yet. */
  starting?: boolean
  /** With a wait: the report or notice that arrived in time, or null when none did. */
  waited?: OrchestrationItem | null
}

/** A message to a session, with whether its rate-limit hold was released first. */
export type Prompted = PromptDisposition & { rateLimitReleased?: boolean }

/** The ids a start carries: the sender's host chooses them, so the card names the session from the start. */
export interface SessionStart {
  exchangeId: string
  sessionId: string
  senderSessionId: string | undefined
  dispatchedAt: number
  /** Where the session sits under its sender, as the sender's host worked it out. None for an outside app. */
  place?: SessionChildColumns
}

/**
 * The host that runs a session, as a sender's host uses it: this host, or
 * another one (docs/plans/session-exchanges-on-session-host.md). The sender
 * role calls only this, so it does not know which of the two it is.
 */
export interface SessionHost {
  /** Starts the session that `order` names. `exchange` is null when nobody waits for its result. */
  start(exchange: Exchange | null, order: SpawnOrder, start: SessionStart): Promise<void>
  prompt(exchange: Exchange, message: SendOrder): Promise<Prompted>
  /** Stops the session's turn; `senderSessionId` is the agent session that asked. False when nothing
   *  was stopped. Another host answers later. */
  stop(targetSessionId: string, senderSessionId: string | undefined): boolean | Promise<boolean>
  /** Releases the session's rate-limit hold, as the person's Send now does. False when no limit holds it. */
  releaseRateLimit(targetSessionId: string, senderSessionId: string | undefined): boolean | Promise<boolean>
  decidePlan(targetSessionId: string, decision: 'approve' | 'request_changes', actor: Actor, comment?: string): Promise<PlanDecision>
}

/** The longest a tool call may wait on a session, in milliseconds. */
export const MAX_WAIT_MS = 600_000

/** The system instruction for a turn that answers another session's message:
 *  its last message is the reply that session reads. */
export const ANSWERING_ANOTHER_SESSION = 'Another Solus session sent you this work, and your last message is the reply it reads. '
  + 'Start that reply with one line for the user: "Update: " and then the rest of a sentence that begins with your session\'s name. Use at most ten plain words in the past tense, and give only the one result that matters most: no list of steps, no reasons, no ids, no file names, no numbers. For example "Update: finished the offline queue." or "Update: could not build the app." Solus shows it to the user after your session\'s name. '
  + 'Then give at most three short lines, with no introduction and no repeat of the first line: what you produced by id or link (branch, pull request, plans, works, sessions you started), what is still open, and what the user must decide. Leave out a line that has nothing to say. '
  + 'Put longer detail in a task comment or a work, not in the reply. '
  + 'Do not stop to ask a question you can settle yourself: choose the sensible default, say so in your reply, and continue. Ask the user only when you cannot continue without a decision that only they can make. '
  + 'For nested work, keep wait_seconds=0, then end the turn while it runs. Its report wakes you. Read the result, do any required follow-up, and only then give your final reply. '
  + 'An ended turn with open child work is not a final result for the session that sent this request. '
  + 'Do not use send_session to message the session that sent you this work; your reply reaches it. '
  + 'Do not watch or poll a pull request for that session: put its URL, its head commit SHA, and its pending checks and reviews in your reply, and the session that sent you the work watches it.'

