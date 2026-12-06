import type { SessionContinuation } from '@solus/contracts/session-continuation'
import { continuationFailureReason } from '@solus/client-core/session-sync-card'

export const CONTINUE_ON_HOST_LABEL = 'Continue on another host…'

export function continueOnHostBlockedReason(input: {
  mayDrive: boolean
  readOnlyReason: string | null | undefined
  continuation: SessionContinuation | null
}): string | null {
  if (!input.mayDrive) return 'Only a person who may send prompts can continue this session on another host'
  if (input.readOnlyReason) return input.readOnlyReason
  const continuation = input.continuation
  if (continuation?.state === 'pending') return `Continues on ${continuation.targetLabel} after this turn`
  if (continuation?.state === 'continuing') return `Continuing on ${continuation.targetLabel}…`
  return null
}

export interface ContinuationNoticeNames {
  sourceHost: string
  provider: string
}

export interface ContinuationNotice {
  kind: 'info' | 'caution' | 'note'
  title: string
  detail: string | null
}

export function continuationNotice(continuation: SessionContinuation | null, names: ContinuationNoticeNames): ContinuationNotice | null {
  if (!continuation) return null
  const host = continuation.targetLabel
  switch (continuation.state) {
    case 'pending':
      return { kind: 'info', title: `Continues on ${host} after this turn`, detail: 'Sending a message keeps it here instead.' }
    case 'continuing':
      return { kind: 'info', title: `Continuing on ${host}…`, detail: null }
    case 'continued':
      return { kind: 'note', title: `This session continues on ${host}`, detail: 'Its next turn runs there.' }
    case 'failed':
      return { kind: 'caution', title: `Could not continue on ${host}`, detail: continuationFailureReason(continuation.reason, names) || null }
  }
}

export function nextOpenTarget(targets: ReadonlyArray<{ reason: string | null }>, from: number, delta: 1 | -1): number {
  for (let step = 1; step <= targets.length; step++) {
    const index = (from + delta * step + targets.length * step) % targets.length
    if (targets[index]?.reason === null) return index
  }
  return from
}
