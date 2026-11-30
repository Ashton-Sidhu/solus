import type { SessionContinuation } from '@solus/contracts/session-continuation'
import { continuationFailureReason } from '@solus/client-core/session-sync-card'

/** The label of the action on every entry point (docs/plans/continue-on-another-host.md §6). */
export const CONTINUE_ON_HOST_LABEL = 'Continue on another host…'

/**
 * Why "Continue on another host" cannot run now, or null when it can. A
 * running turn does not block it: the continuation is then `pending` and
 * starts when the turn ends (decision 6).
 */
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

/** The names the notice speaks in. The host knows ids; the client knows labels. */
export interface ContinuationNoticeNames {
  /** The host the session continues from: its run host now. */
  sourceHost: string
  /** "Claude" or "Codex". */
  provider: string
}

/** The notice above the composer: its callout kind and its one line. */
export interface ContinuationNotice {
  kind: 'info' | 'caution' | 'note'
  text: string
}

/** What the notice above the composer says about a continuation, or null for none. */
export function continuationNotice(continuation: SessionContinuation | null, names: ContinuationNoticeNames): ContinuationNotice | null {
  if (!continuation) return null
  const host = continuation.targetLabel
  switch (continuation.state) {
    case 'pending':
      return { kind: 'info', text: `Continues on ${host} after this turn.` }
    case 'continuing':
      return { kind: 'info', text: `Continuing on ${host}…` }
    case 'continued':
      return { kind: 'note', text: `This session continues on ${host}.` }
    case 'failed': {
      const reason = continuationFailureReason(continuation.reason, names)
      return { kind: 'caution', text: reason ? `Could not continue on ${host}. ${reason}` : `Could not continue on ${host}.` }
    }
  }
}

/** The next target that can take the session, from `from` in steps of `delta`; `from` when there is none. */
export function nextOpenTarget(targets: ReadonlyArray<{ reason: string | null }>, from: number, delta: 1 | -1): number {
  for (let step = 1; step <= targets.length; step++) {
    const index = (from + delta * step + targets.length * step) % targets.length
    if (targets[index]?.reason === null) return index
  }
  return from
}
