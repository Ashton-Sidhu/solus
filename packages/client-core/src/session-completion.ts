import type { HostApi } from './host-api'
import type { SessionRecord } from '@solus/contracts/types'
import { settleFor } from '@solus/contracts/session-state'

export interface SessionCompletionTarget {
  serverId: string
  sessionId: string
}

interface SessionCompletion {
  apiFor(serverId: string): Pick<HostApi, 'sessionRecordList' | 'sessionRecordGet'>
  childHome(parentServerId: string, child: SessionRecord): string
  settle(target: SessionCompletionTarget): Promise<void>
  checkScope?(): void
}

/** Discover children from their saved records and write each completion at its home.
 * Complete the parent last so a failed child write leaves the action available to retry. */
export async function completeSessionTree(
  root: SessionCompletionTarget,
  completion: SessionCompletion,
): Promise<SessionCompletionTarget[]> {
  const seen = new Set([root.sessionId])
  const targets: SessionCompletionTarget[] = []

  async function collectChildren(parent: SessionCompletionTarget): Promise<void> {
    completion.checkScope?.()
    const { records } = await completion.apiFor(parent.serverId).sessionRecordList({
      parentSessionId: parent.sessionId,
      scope: 'all',
    })
    completion.checkScope?.()
    for (const child of records) {
      if (seen.has(child.sessionId)) continue
      seen.add(child.sessionId)
      const serverId = completion.childHome(parent.serverId, child)
      const target = { serverId, sessionId: child.sessionId }
      const record = serverId === parent.serverId
        ? child
        : await completion.apiFor(serverId).sessionRecordGet(child.sessionId)
      if (!record) throw new Error('Could not read a child session from its host.')
      await collectChildren(target)
      if (settleFor(record.state, record.view).settledAt == null) targets.push(target)
    }
  }

  await collectChildren(root)
  targets.push(root)
  for (const target of targets) {
    completion.checkScope?.()
    await completion.settle(target)
  }
  return targets
}
