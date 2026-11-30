import type { SessionSyncFailure } from './rpc'

/**
 * Continue a session on another host (docs/plans/continue-on-another-host.md §4).
 * A continuation belongs to the session on its source host, which runs it.
 * Hosts are named by installation id, as `sourceHostId` is.
 */

export type SessionContinuationFailure =
  /** The target's sync failed for this reason. */
  | SessionSyncFailure
  /** The source host could not dial the target. */
  | 'target-unreachable'
  /** Background subagents still run, and they change the code that would travel. */
  | 'background-work'

/** Where a running continuation is now. */
export type SessionContinuationStep = 'checkpoint' | 'transfer' | 'sync'

export type SessionContinuation =
  /** Accepted while a turn runs or background work holds the session: it starts at idle. */
  | { state: 'pending'; targetHostId: string; targetLabel: string; acceptedAt: number; questionId?: string; nextPrompt?: string }
  | { state: 'continuing'; targetHostId: string; targetLabel: string; step: SessionContinuationStep }
  /** The target is current. Clients follow the session there. */
  | { state: 'continued'; targetHostId: string; targetLabel: string; at: number }
  /** The session stays on the source host, unchanged. */
  | { state: 'failed'; targetHostId: string; targetLabel: string; reason: SessionContinuationFailure; message: string }

export type SessionContinuationState = SessionContinuation['state']

/** A host the session can continue on, as the source host reaches it for the caller. */
export interface SessionContinuationTarget {
  /** Installation id. */
  hostId: string
  label: string
  os: 'macos' | 'windows' | 'linux' | null
  /** Null when the host can take the session; else why not, in words. */
  reason: string | null
}

export interface SessionContinuationTargetsRequest { sessionId: string }
export interface SessionContinuationTargetsResult {
  targets: SessionContinuationTarget[]
  /**
   * The changed and untracked files that stay on the session's host: in each
   * repository where the session works in a shared checkout (not its own
   * worktree), those that are not the session's own changed paths. Absent or 0:
   * nothing stays, and the picker shows no note.
   */
  stayingChangedFiles?: number
}

export interface SessionContinueRequest {
  sessionId: string
  /** Installation id of the target host. */
  targetHostId: string
  /** The `continue-host` card this answers, when an agent asked. */
  questionId?: string
  /** A prompt that the target host runs after it is current, for the person who accepted. */
  nextPrompt?: string
}

export interface SessionContinueCancelRequest { sessionId: string }
export interface SessionContinuationDismissRequest { sessionId: string }

/** Host to host: open a push of a session repository to this host. */
export interface SessionRepositoryReceiveRequest {
  sessionId: string
  /** Bytes of the bundle file. */
  size: number
  /** The head that the bundle holds. */
  head: string
}

/** The bytes go to `PUT /session-bundles/<transferId>` with `uploadSecret`. */
export interface SessionRepositoryReceiveResult { transferId: string; uploadSecret: string }

/** Host to host: the caller holds a newer copy of the session now. */
export interface SessionNewerCopyRequest {
  sessionId: string
  /** Installation id of the host with the newer copy. */
  hostId: string
}

/** What the `continue-host` question card collects (`QuestionRequest.continueHost`). */
export interface ContinueHostAsk {
  /** The target that the agent's `host` words matched, chosen when the card opens. */
  chosenHostId?: string
  /** Why the agent asks, in its words. */
  reason?: string
  targets: SessionContinuationTarget[]
}

/** The answer of a `continue-host` card: the chosen target, or a decline. */
export type ContinueHostAnswer =
  | { status: 'chosen'; hostId: string }
  | { status: 'declined' }

/** The answers a client sends with `respondQuestion` for a `continue-host` card. */
export function continueHostAnswers(answer: ContinueHostAnswer): Record<string, string> {
  return answer.status === 'declined' ? { status: 'declined' } : { status: 'chosen', hostId: answer.hostId }
}

/** The answer in `respondQuestion` answers, or null when they are not a `continue-host` answer. */
export function parseContinueHostAnswers(answers: Readonly<Record<string, string>>): ContinueHostAnswer | null {
  if (answers.status === 'declined') return { status: 'declined' }
  if (answers.status === 'chosen' && answers.hostId) return { status: 'chosen', hostId: answers.hostId }
  return null
}

/** The label of the chosen host, which the host adds when it records a `continue-host` answer. */
export const CONTINUE_HOST_LABEL_KEY = 'hostLabel'

/**
 * What an answered `continue-host` card says, on every client: the host the
 * session continued on ("Continued on {host}"), or that it stayed ("Stayed
 * here"). Null when the answers are not a `continue-host` answer.
 */
export function continueHostOutcome(
  answers: Readonly<Record<string, string>>,
  targets: readonly SessionContinuationTarget[] = [],
): { kind: 'chosen'; label: string } | { kind: 'declined' } | null {
  if (Object.keys(answers).some((key) => key !== 'status' && key !== 'hostId' && key !== CONTINUE_HOST_LABEL_KEY)) return null
  const answer = parseContinueHostAnswers(answers)
  if (!answer) return null
  if (answer.status === 'declined') return { kind: 'declined' }
  const label = targets.find((target) => target.hostId === answer.hostId)?.label ?? answers[CONTINUE_HOST_LABEL_KEY] ?? answer.hostId
  return { kind: 'chosen', label }
}

