import { ApiRequestError, pages, solusApiOverSocket, type EntityTag, type SolusApi } from '@solus/client-core/sdk/solus-api'
import { sessionRecord } from '@solus/contracts/solus-api/records'
import type { SessionRecord } from '@solus/contracts/types'
import type { CallerCtx, SolusServer } from '../server'
import { settleFor } from '@solus/contracts/session-state'
import { selectPrewarmSessionIds, type HistoryPrewarm } from '../../execution/sessions/history-prewarm'

export function sessionApiClient(server: SolusServer, caller: CallerCtx): SolusApi {
  return solusApiOverSocket({
    contextKey: () => caller.clientId,
    send: request => server.handle('solusApiRequest', [request], caller),
  })
}

export async function readSessionMarks(server: SolusServer, caller: CallerCtx) {
  const [pins, attention] = await Promise.all([
    server.handle('pinnedSessionsList', [], caller),
    server.handle('listAttention', [], caller).catch(() => []),
  ])
  return { pins, attention }
}

export async function readAutomationNames(server: SolusServer, caller: CallerCtx) {
  const automations = await server.handle('automationList', [], caller).catch(() => [])
  return automations.map(({ id, name }) => ({ id, name }))
}

export async function readPinnedOutOfList(api: SolusApi, pinnedIds: readonly string[], listed: ReadonlySet<string>): Promise<SessionRecord[]> {
  const missing = new Set(pinnedIds.filter(id => !listed.has(id)))
  const pinnedRecords: SessionRecord[] = []
  if (!missing.size) return pinnedRecords
  for await (const page of pages(cursor => api.listSessions({ query: { scope: 'pinned', order: 'activity', limit: 200, cursor, include: ['earlierProviders'] } }))) {
    for (const item of page.items) if (missing.delete(item.id)) pinnedRecords.push(sessionRecord(item))
    if (!missing.size) break
  }
  return pinnedRecords
}

export function registerSessionDirectoryHandler(server: SolusServer, prewarm: Pick<HistoryPrewarm, 'warm'>): void {
  server.register('sessionDirectoryOpen', async (_args, caller) => {
    const api = sessionApiClient(server, caller)
    try {
      const entityTag: EntityTag = {}
      const [page, folders, projects, { pins, attention }, automations] = await Promise.all([
        api.listSessions({ query: { includeWorktrees: true, order: 'activity', limit: 32, include: ['earlierProviders'] }, entityTag }),
        server.handle('listFolders', [], caller),
        server.handle('projectList', [{ includeDeleted: true }], caller).catch(() => null),
        readSessionMarks(server, caller),
        readAutomationNames(server, caller),
      ])
      const records = page.items.map(sessionRecord)
      void prewarm.warm(selectPrewarmSessionIds(records.map(row => ({
        sessionId: row.sessionId,
        settled: settleFor(row.state, row.view).settledAt != null,
      }))))
      const pinnedRecords = await readPinnedOutOfList(api, pins.map(pin => pin.sessionId), new Set(records.map(row => row.sessionId)))
      return {
        records, pinnedRecords, nextCursor: page.nextCursor, indexing: page.indexing,
        revision: page.nextCursor === null ? entityTag.value : undefined,
        folders, projects, pins, attention, automations,
      }
    } catch (error) {
      if (!(error instanceof ApiRequestError)) throw error
      const { status, code, message, retryAfter } = error
      return { error: { status, code, message, retryAfter } }
    }
  })
}
