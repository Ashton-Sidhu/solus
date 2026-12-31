import type { HostApi } from './host-api'
import type { SessionTreeCompletion } from '@solus/contracts/session-state'

export interface SessionCompletionTarget {
  serverId: string
  sessionId: string
}

type CompletionApi = Pick<HostApi, 'sessionCompleteTree'>

interface SessionCompletion {
  apiFor(serverId: string): CompletionApi
  childHome(parentServerId: string, child: SessionTreeCompletion['remote'][number]): string
  apply(serverId: string, completed: SessionTreeCompletion['completed']): void
  checkScope?(): void
}

export async function completeSessionTree(
  root: SessionCompletionTarget,
  completion: SessionCompletion,
): Promise<SessionCompletionTarget[]> {
  const seen = new Set([root.sessionId])
  const targets: SessionCompletionTarget[] = []

  function checkConnection(serverId: string, api: CompletionApi) {
    completion.checkScope?.()
    if (completion.apiFor(serverId) !== api) throw new Error('The connection changed.')
  }

  async function complete(serverId: string, sessionId: string): Promise<void> {
    const completedRemoteIds: string[] = []
    const api = completion.apiFor(serverId)
    for (;;) {
      checkConnection(serverId, api)
      const { remote, completed } = await api.sessionCompleteTree(sessionId, completedRemoteIds)
      checkConnection(serverId, api)
      if (!remote.length) {
        completion.apply(serverId, completed)
        for (const item of completed) targets.push({ serverId, sessionId: item.sessionId })
        return
      }
      for (const child of remote) {
        if (!seen.has(child.sessionId)) {
          seen.add(child.sessionId)
          await complete(completion.childHome(serverId, child), child.sessionId)
        }
        completedRemoteIds.push(child.sessionId)
      }
    }
  }

  await complete(root.serverId, root.sessionId)
  return targets
}
