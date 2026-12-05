import type { AgentId } from '@solus/contracts/types'
import { threadKey } from './thread-directory'

export interface NewThreadTarget {
  readonly sessionId: string
  readonly provider: AgentId
  readonly workingDirectory: string
}

const targets = new Map<string, NewThreadTarget>()

export function rememberNewThreadTarget(hostId: string, target: NewThreadTarget): void {
  targets.set(threadKey(hostId, target.sessionId), target)
}

export function newThreadTarget(hostId: string, sessionId: string): NewThreadTarget | null {
  return targets.get(threadKey(hostId, sessionId)) ?? null
}
