import type { SessionSyncFailure } from '@solus/contracts/rpc'
import { parseContinueHostAnswers, type ContinueHostAsk, type SessionContinuation, type SessionContinuationFailure, type SessionContinuationTarget } from '@solus/contracts/session-continuation'
import { SESSION_SYNC_SETUP_STEP } from '@solus/contracts/setup-card'
import type { StatusCardState } from '@solus/contracts/types'
import { sessionSyncFailureText, sessionSyncStepLabel, type SessionSyncCardNames } from '@solus/client-core/session-sync-card'

/**
 * The phone's rules for continuing a session on another host
 * (docs/plans/continue-on-another-host.md §7). The host runs the continuation;
 * these only say what the person may start and what each choice does.
 */

/** Why the person cannot start a continuation now. */
export type ContinueBlock =
  /** A continuation is pending or continuing: one at a time. */
  | 'under-way'
  /** The person's role does not allow a prompt on the session. */
  | 'no-drive'
  /** A prompt waits on this device: it would go to the host that the session leaves. */
  | 'unsent'

export function continueBlock(input: {
  continuation: SessionContinuation | null
  mayDrive: boolean
  hasUnsentPrompts: boolean
}): ContinueBlock | null {
  if (!input.mayDrive) return 'no-drive'
  const state = input.continuation?.state
  if (state === 'pending' || state === 'continuing') return 'under-way'
  if (input.hasUnsentPrompts) return 'unsent'
  return null
}

/** A target as the host sheet shows it: disabled with the host's reason, or while the session cannot continue. */
export interface ContinueTargetRow {
  target: SessionContinuationTarget
  disabled: boolean
}

export function continueTargetRows(
  targets: readonly SessionContinuationTarget[],
  block: ContinueBlock | null,
  startingHostId: string | null,
): ContinueTargetRow[] {
  return targets.map((target) => ({
    target,
    disabled: target.reason !== null || block !== null || startingHostId !== null,
  }))
}

/** The target that Continue on an agent's card uses: the person's pick, else the host the agent named. Null when it cannot take the session. */
export function continueHostChoice(ask: ContinueHostAsk, pickedHostId: string | null): SessionContinuationTarget | null {
  const hostId = pickedHostId ?? ask.chosenHostId
  const target = ask.targets.find((candidate) => candidate.hostId === hostId)
  return target && target.reason === null ? target : null
}

/** What an answered card says, from its `respondQuestion` answers. */
export function answeredContinueHost(ask: ContinueHostAsk | undefined, answers: Readonly<Record<string, string>>): { kind: 'chosen'; label: string } | { kind: 'declined' } {
  const answer = parseContinueHostAnswers(answers)
  if (answer?.status !== 'chosen') return { kind: 'declined' }
  return { kind: 'chosen', label: ask?.targets.find((target) => target.hostId === answer.hostId)?.label ?? answer.hostId }
}

/** A failure that the target's sync gave, which `sessionSyncFailureText` names. */
export function isSessionSyncFailure(reason: SessionContinuationFailure): reason is SessionSyncFailure {
  return reason !== 'target-unreachable' && reason !== 'background-work'
}

/** One key for each finished continuation: a conversation follows it once. */
export function continuedKey(sessionId: string, continuation: SessionContinuation | null): string | null {
  return continuation?.state === 'continued' ? `${sessionId} ${continuation.targetHostId} ${continuation.at}` : null
}

/**
 * A setup card with the `sync` step (decision 13), as the phone shows it: each
 * sub-step with its label, and a failed step that says why. Any other card
 * returns unchanged.
 */
export function syncSetupCardView(card: StatusCardState, names: SessionSyncCardNames): StatusCardState {
  if (!card.steps.some((step) => step.id === SESSION_SYNC_SETUP_STEP.id)) return card
  const failure = card.syncFailureReason ? sessionSyncFailureText(card.syncFailureReason, names) : null
  return {
    ...card,
    steps: card.steps.map((step) => step.id !== SESSION_SYNC_SETUP_STEP.id ? step : {
      ...step,
      ...(step.status === 'error' && failure && { detail: failure.message }),
      ...(step.substeps && { substeps: step.substeps.map((substep) => ({ ...substep, label: sessionSyncStepLabel(substep.id, names) ?? substep.label })) }),
    }),
  }
}
