import type { QueuedComposer } from '@solus/contracts/session-queue'
import { isSessionBusyStatus, isSteerableStatus, type SessionStatus } from '@solus/contracts/types'
import { parseComposerContext, type ComposerContext } from './composer-context'

export type FollowUpAction = 'queue' | 'steer' | 'restart'

export function queuedComposer(text: string, context: ComposerContext): QueuedComposer {
  return { text, contextJson: JSON.stringify(context) }
}

export function queuedComposerContext(composer: QueuedComposer | undefined): ComposerContext | undefined {
  if (composer === undefined) return undefined
  try {
    return parseComposerContext(JSON.parse(composer.contextJson))
  } catch {
    return undefined
  }
}

export function composerDelivery(input: {
  readonly status: SessionStatus
  readonly othersRunning: boolean
  readonly followUp: FollowUpAction
}): 'queue' | 'steer' | undefined {
  if (input.othersRunning) return 'queue'
  if (!isSessionBusyStatus(input.status)) return undefined
  if (!isSteerableStatus(input.status)) return 'queue'
  return input.followUp === 'steer' ? 'steer' : 'queue'
}
