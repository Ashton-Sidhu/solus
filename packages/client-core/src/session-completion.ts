import type { HostApi } from './host-api'
import { settleFor, type SessionTreeCompletion } from '@solus/contracts/session-state'
import { ApiRequestError } from './sdk/api-client'

export interface SessionCompletionTarget {
  serverId: string
  sessionId: string
}

type CompletionApi = Pick<HostApi, 'sessionCompleteTree' | 'sessionRecordList' | 'sessionRecordGet' | 'sessionUpdate'>

const legacyRequests = new WeakMap<CompletionApi, Promise<void>>()

function legacyRequest<T>(api: CompletionApi, request: () => Promise<T>): Promise<T> {
  const result = (legacyRequests.get(api) ?? Promise.resolve()).then(request)
  legacyRequests.set(api, result.then(() => {}, () => {}))
  return result
}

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

  async function completeOnOlderHost(serverId: string, sessionId: string, api: CompletionApi): Promise<SessionTreeCompletion> {
    const completed: SessionTreeCompletion['completed'] = []
    async function visit(parentSessionId: string, isSettled: boolean): Promise<void> {
      const { records } = await legacyRequest(api, () => {
        checkConnection(serverId, api)
        return api.sessionRecordList({ parentSessionId, scope: 'all' })
      })
      for (const child of records) {
        if (seen.has(child.sessionId)) continue
        seen.add(child.sessionId)
        const { runnerHostId } = child
        const home = runnerHostId ? completion.childHome(serverId, { ...child, runnerHostId }) : serverId
        if (home !== serverId) await complete(home, child.sessionId)
        else await visit(child.sessionId, settleFor(child.state, child.view).settledAt != null)
      }
      if (isSettled) return
      const { view } = await legacyRequest(api, () => {
        checkConnection(serverId, api)
        return api.sessionUpdate(parentSessionId, { settled: true })
      })
      if (view) completed.push({ sessionId: parentSessionId, view })
    }
    await visit(sessionId, false)
    return { completed, remote: [] }
  }

  async function complete(serverId: string, sessionId: string): Promise<void> {
    const completedRemoteIds: string[] = []
    const api = completion.apiFor(serverId)
    for (;;) {
      checkConnection(serverId, api)
      let answer: SessionTreeCompletion
      try {
        answer = await api.sessionCompleteTree(sessionId, completedRemoteIds)
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.status !== 404 || error.code !== 'not_found') throw error
        checkConnection(serverId, api)
        if (!await api.sessionRecordGet(sessionId)) throw error
        answer = await completeOnOlderHost(serverId, sessionId, api)
      }
      checkConnection(serverId, api)
      const { remote, completed } = answer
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
