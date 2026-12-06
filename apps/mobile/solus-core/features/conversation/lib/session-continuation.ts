import { continueHostOutcome, type ContinueHostAsk, type SessionContinuation, type SessionContinuationTarget } from '@solus/contracts/session-continuation'
import { SESSION_SYNC_SETUP_STEP } from '@solus/contracts/setup-card'
import type { StatusCardState } from '@solus/contracts/types'
import { sessionSyncFailureText, sessionSyncStepLabel, type SessionSyncCardNames } from '@solus/client-core/session-sync-card'


export type ContinueBlock =
  | { readonly kind: 'pending' | 'continuing'; readonly host: string }
  | { readonly kind: 'no-drive' }
  | { readonly kind: 'unsent' }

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

export function continueHostChoice(ask: ContinueHostAsk, pickedHostId: string | null): SessionContinuationTarget | null {
  const hostId = pickedHostId ?? ask.chosenHostId
  const target = ask.targets.find((candidate) => candidate.hostId === hostId)
  return target && target.reason === null ? target : null
}

export function answeredContinueHost(ask: ContinueHostAsk | undefined, answers: Readonly<Record<string, string>>): { kind: 'chosen'; label: string } | { kind: 'declined' } {
  return continueHostOutcome(answers, ask?.targets) ?? { kind: 'declined' }
}

export function continuedKey(sessionId: string, continuation: SessionContinuation | null): string | null {
  return continuation?.state === 'continued' ? `${sessionId} ${continuation.targetHostId} ${continuation.at}` : null
}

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
