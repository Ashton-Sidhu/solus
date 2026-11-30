import { continueHostOutcome, type ContinueHostAsk, type SessionContinuation, type SessionContinuationTarget } from '@solus/contracts/session-continuation'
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
  /** A continuation is pending or continuing on `host`: one at a time. */
  | { readonly kind: 'pending' | 'continuing'; readonly host: string }
  /** The person's role does not allow a prompt on the session. */
  | { readonly kind: 'no-drive' }
  /** A prompt waits on this device: it would go to the host that the session leaves. */
  | { readonly kind: 'unsent' }

/** One object for each block, so an atom that reads it again changes only when the block does. */
const blocks = new Map<string, ContinueBlock>()
function block(kind: ContinueBlock['kind'], host = ''): ContinueBlock {
  const key = `${kind}\u0000${host}`
  const known = blocks.get(key)
  if (known) return known
  const made: ContinueBlock = kind === 'pending' || kind === 'continuing' ? { kind, host } : { kind }
  blocks.set(key, made)
  return made
}

export function continueBlock(input: {
  continuation: SessionContinuation | null
  mayDrive: boolean
  hasUnsentPrompts: boolean
}): ContinueBlock | null {
  if (!input.mayDrive) return block('no-drive')
  const continuation = input.continuation
  if (continuation?.state === 'pending' || continuation?.state === 'continuing') return block(continuation.state, continuation.targetLabel)
  if (input.hasUnsentPrompts) return block('unsent')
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

/**
 * A row of the host picker in its continue mode (the draft's Environment
 * screen): the session's host first, marked current, then each target, a
 * host that cannot take the session disabled with its reason.
 */
export interface ContinuePickerRow {
  hostId: string
  label: string
  reason: string | null
  isCurrent: boolean
  disabled: boolean
}

export function continuePickerRows(
  current: { hostId: string; label: string },
  targets: readonly SessionContinuationTarget[],
  block: ContinueBlock | null,
  startingHostId: string | null,
): ContinuePickerRow[] {
  return [
    { ...current, reason: null, isCurrent: true, disabled: startingHostId !== null },
    ...continueTargetRows(targets, block, startingHostId).map(({ target, disabled }) => ({
      hostId: target.hostId, label: target.label, reason: target.reason, isCurrent: false, disabled,
    })),
  ]
}

/** The target that Continue on an agent's card uses: the person's pick, else the host the agent named. Null when it cannot take the session. */
export function continueHostChoice(ask: ContinueHostAsk, pickedHostId: string | null): SessionContinuationTarget | null {
  const hostId = pickedHostId ?? ask.chosenHostId
  const target = ask.targets.find((candidate) => candidate.hostId === hostId)
  return target && target.reason === null ? target : null
}

/** What an answered card says, from its `respondQuestion` answers, as desktop and web say it (`continueHostOutcome`). */
export function answeredContinueHost(ask: ContinueHostAsk | undefined, answers: Readonly<Record<string, string>>): { kind: 'chosen'; label: string } | { kind: 'declined' } {
  return continueHostOutcome(answers, ask?.targets) ?? { kind: 'declined' }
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
