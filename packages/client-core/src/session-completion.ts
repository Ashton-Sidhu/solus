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
    const unseen: SessionRecord[] = []
    for (const child of records) {
      if (seen.has(child.sessionId)) continue
      seen.add(child.sessionId)
      unseen.push(child)
    }
    await Promise.all(unseen.map(async (child) => {
      const serverId = completion.childHome(parent.serverId, child)
      const target = { serverId, sessionId: child.sessionId }
      const record = serverId === parent.serverId
        ? child
        : await completion.apiFor(serverId).sessionRecordGet(child.sessionId)
      if (!record) throw new Error('Could not read a child session from its host.')
      await collectChildren(target)
      if (settleFor(record.state, record.view).settledAt == null) targets.push(target)
    }))
  }

  await collectChildren(root)
  targets.push(root)
  completion.checkScope?.()
  await Promise.all(targets.map((target) => completion.settle(target)))
  return targets
}
