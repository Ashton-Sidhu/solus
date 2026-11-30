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
export interface SessionContinuationTargetsResult { targets: SessionContinuationTarget[] }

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
