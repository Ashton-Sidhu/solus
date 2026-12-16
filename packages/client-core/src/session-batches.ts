import { SESSION_LIST_ACTION_MAX, SESSION_TREE_MAX, type WorkspaceSession, type WorkspaceSessionListAction, type WorkspaceSessionListResult, type WorkspaceUpdateSession } from '@solus/contracts/solus-api/schemas'
import { WORKSPACE_SESSION_IDS_MAX } from '@solus/contracts/solus-api/queries'
import { ApiRequestError, pages, type SolusApi } from './sdk/solus-api'

type Action = Omit<WorkspaceSessionListAction, 'sessionIds' | 'completedRemoteIds' | 'orderKeys'>
type ListResult = WorkspaceSessionListResult['items'][number]

type PendingChange = { update: WorkspaceUpdateSession } | { completedRemoteIds: string[] }

interface SessionBatch<T, Input> {
  pending: Map<string, Input>
  answers: Promise<Map<string, T | Error>>
}

function listAction(body: WorkspaceUpdateSession): Action | null {
  const keys = Object.keys(body)
  if (keys.length === 1 && body.activeOrderKey !== undefined) return { action: 'orderActive' }
  if (keys.length === 1 && body.pinOrderKey !== undefined) return { action: 'orderPinned' }
  if (keys.length === 1 && body.archived !== undefined) return { action: body.archived ? 'archive' : 'restore' }
  if (keys.length === 1 && body.settled === false) return { action: 'reopen' }
  if (body.snoozedUntil !== undefined && keys.every(key => key === 'snoozedUntil' || key === 'snoozeNote')) {
    return { action: 'snooze', snoozedUntil: body.snoozedUntil, snoozeNote: body.snoozeNote }
  }
  return null
}

function listActionBody(action: Action, sessionIds: string[], pending: Map<string, PendingChange>): WorkspaceSessionListAction {
  const body: WorkspaceSessionListAction = { ...action, sessionIds }
  if (action.action === 'complete') {
    const completed = sessionIds.flatMap(id => {
      const change = pending.get(id)!
      return 'completedRemoteIds' in change ? change.completedRemoteIds : []
    })
    if (completed.length) body.completedRemoteIds = completed
  }
  if (action.action === 'orderActive' || action.action === 'orderPinned') {
    body.orderKeys = sessionIds.map(id => {
      const change = pending.get(id)!
      if (!('update' in change)) throw new Error('Missing session order.')
      return change.update.activeOrderKey ?? change.update.pinOrderKey!
    })
  }
  return body
}

export class SessionBatches {
  private readonly reads = new Map<string, SessionBatch<WorkspaceSession, null>>()
  private readonly writes = new Map<string, SessionBatch<ListResult, PendingChange>>()

  constructor(private readonly api: SolusApi, private readonly contextKey: () => string) {}

  private async request<T, Input>(
    batches: Map<string, SessionBatch<T, Input>>, key: string, sessionId: string, input: Input,
    load: (pending: Map<string, Input>, check: () => void) => Promise<Map<string, T | Error>>,
    waitForEvents = false,
  ): Promise<T> {
    const context = this.contextKey()
    const group = JSON.stringify([context, key])
    let batch = batches.get(group)
    if (!batch) {
      const pending = new Map<string, Input>()
      const check = () => {
        if (context !== this.contextKey()) throw new ApiRequestError(409, 'context_changed', 'The connection changed.')
      }
      const start = waitForEvents ? new Promise<void>(resolve => setTimeout(resolve, 8)) : Promise.resolve()
      const answers = start.then(async () => {
        batches.delete(group)
        check()
        const results = await load(pending, check)
        check()
        return results
      })
      batch = { pending, answers }
      batches.set(group, batch)
    }
    batch.pending.set(sessionId, input)
    const answer = (await batch.answers).get(sessionId)
    if (answer instanceof Error) throw answer
    if (answer === undefined) throw new ApiRequestError(404, 'session_not_found', 'Resource not found.')
    return answer
  }

  read(sessionId: string) {
    return this.request(this.reads, 'sessions', sessionId, null, async (pending, check) => {
      const ids = [...pending.keys()]
      const include = ['earlierProviders', 'dismissedPullRequests'] as const
      if (ids.length === 1) {
        const item = await this.api.getSession({ path: { sessionId }, query: { include: [...include] } })
        return new Map([[item.id, item]])
      }
      const records = new Map<string, WorkspaceSession>()
      for (let start = 0; start < ids.length;) {
        const sessionIds: string[] = []
        let length = 0
        while (start < ids.length && sessionIds.length < WORKSPACE_SESSION_IDS_MAX && length < 7000) {
          const id = ids[start++]!
          sessionIds.push(id)
          length += encodeURIComponent(id).length + 3
        }
        for await (const page of pages(cursor => {
          check()
          return this.api.listSessions({ query: { scope: 'all', includeChildren: true, sessionIds, limit: sessionIds.length, include: [...include], cursor } })
        })) {
          for (const item of page.items) records.set(item.id, item)
        }
      }
      return records
    }, true)
  }

  async update(sessionId: string, body: WorkspaceUpdateSession): Promise<ListResult> {
    const action = listAction(body)
    if (!action) return this.updateOne(sessionId, body)
    return this.change(sessionId, action, { update: body })
  }

  private async updateOne(sessionId: string, body: WorkspaceUpdateSession): Promise<ListResult> {
    const { view, state } = await this.api.updateSession({ path: { sessionId }, body })
    return { sessionId, view: view ?? undefined, state: state ?? undefined }
  }

  async complete(sessionId: string, completedRemoteIds: string[]) {
    const { completion } = await this.change(sessionId, { action: 'complete' }, { completedRemoteIds })
    if (!completion) throw new Error('The host did not return a session completion.')
    return completion
  }

  private change(sessionId: string, action: Action, change: PendingChange) {
    return this.request(this.writes, JSON.stringify(action), sessionId, change, async (pending, check) => {
      const ids = [...pending.keys()]
      const results = new Map<string, ListResult | Error>()
      for (let start = 0; start < ids.length; start += SESSION_LIST_ACTION_MAX) {
        await this.sendChanges(action, ids.slice(start, start + SESSION_LIST_ACTION_MAX), pending, results, check)
      }
      return results
    })
  }

  private async sendChanges(
    action: Action, sessionIds: string[], pending: Map<string, PendingChange>,
    results: Map<string, ListResult | Error>, check: () => void,
  ): Promise<void> {
    check()
    const patch = async () => {
      for (const id of sessionIds) {
        check()
        const change = pending.get(id)!
        if (!('update' in change)) throw new Error('A session completion requires the list action endpoint.')
        try { results.set(id, await this.updateOne(id, change.update)) }
        catch (error) { results.set(id, error instanceof Error ? error : new Error(String(error))) }
      }
    }
    if (sessionIds.length === 1 && action.action !== 'complete') return patch()
    const body = listActionBody(action, sessionIds, pending)
    const split = async () => {
      const middle = Math.floor(sessionIds.length / 2)
      await this.sendChanges(action, sessionIds.slice(0, middle), pending, results, check)
      await this.sendChanges(action, sessionIds.slice(middle), pending, results, check)
    }
    if (sessionIds.length > 1 && (body.completedRemoteIds?.length ?? 0) > SESSION_TREE_MAX) return split()
    try {
      const { items } = await this.api.changeSessionList({ body })
      for (const item of items) results.set(item.sessionId, item)
    } catch (error) {
      if (error instanceof ApiRequestError) {
        if (error.status === 413 && sessionIds.length > 1) return split()
        if (error.status === 404 && action.action !== 'complete') return patch()
      }
      const failure = error instanceof Error ? error : new Error(String(error))
      for (const id of sessionIds) results.set(id, failure)
    }
  }
}
