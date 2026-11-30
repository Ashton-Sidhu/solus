import type { SessionContinuation, SessionContinuationStep } from '@solus/contracts/session-continuation'
import type { SessionSyncFailure } from '@solus/contracts/rpc'
import { sessionSyncFailureText } from '@solus/client-core/session-sync-card'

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
  if (continuation?.state === 'pending') return `Continuing on ${continuation.targetLabel} when this turn ends`
  if (continuation?.state === 'continuing') return `Continuing on ${continuation.targetLabel}…`
  return null
}

const STEP_TEXT = {
  checkpoint: 'saving the code',
  transfer: 'sending the session',
  sync: 'getting the host ready',
} as const satisfies Record<SessionContinuationStep, string>

/** The names the notice speaks in. The host knows ids; the client knows labels. */
export interface ContinuationNoticeNames {
  /** The host the session continues from: its run host now. */
  sourceHost: string
  /** "Claude" or "Codex". */
  provider: string
  /** This device reaches the target host, so the tab follows the session there. */
  reachesTarget: boolean
}

const SYNC_FAILURES = new Set<string>([
  'provider-unavailable', 'seat-required', 'model-unavailable', 'provider-too-old', 'not-signed-in',
  'commit-failed', 'source-offline', 'no-repository', 'no-project-checkout', 'diverged', 'code-restore',
  'thread-conflict', 'interrupted', 'failed',
] satisfies SessionSyncFailure[])

function isSyncFailure(reason: string): reason is SessionSyncFailure {
  return SYNC_FAILURES.has(reason)
}

/** What the notice above the composer says about a continuation, or null for none. */
export function continuationNoticeText(continuation: SessionContinuation | null, names: ContinuationNoticeNames): string | null {
  if (!continuation) return null
  const target = continuation.targetLabel
  switch (continuation.state) {
    case 'pending':
      return `Continuing on ${target} when this turn ends`
    case 'continuing':
      return `Continuing on ${target}: ${STEP_TEXT[continuation.step]}…`
    case 'continued':
      return names.reachesTarget
        ? `Continued on ${target}. Opening it here…`
        : `This session continued on ${target}. This device does not reach ${target}.`
    case 'failed': {
      const reason = continuation.reason
      const why = isSyncFailure(reason)
        ? sessionSyncFailureText(reason, { sourceHost: names.sourceHost, runHost: target, provider: names.provider }).message
        : reason === 'target-unreachable'
          ? `${names.sourceHost} could not reach ${target}.`
          : 'Background work still runs. Stop it or let it end, then try again.'
      return `The session stays on ${names.sourceHost}. ${why}`
    }
  }
}

/** The answers of a `continue-host` card: the chosen host's installation id
 *  continues; any other answer declines, and Not now sends `decline`. */
export function continueHostAnswers(choice: { hostId: string } | 'declined'): Record<string, string> {
  return choice === 'declined' ? { decline: 'true' } : { hostId: choice.hostId }
}

/** The next target that can take the session, from `from` in steps of `delta`; `from` when there is none. */
export function nextOpenTarget(targets: ReadonlyArray<{ reason: string | null }>, from: number, delta: 1 | -1): number {
  for (let step = 1; step <= targets.length; step++) {
    const index = (from + delta * step + targets.length * step) % targets.length
    if (targets[index]?.reason === null) return index
  }
  return from
}
