import { SolusApiClient, WorkspaceRequestError } from '@solus/contracts/solus-api/client'
import type { WorkspaceSessionQuery } from '@solus/contracts/solus-api/queries'
import { sessionRecord } from '@solus/contracts/solus-api/records'
import type { SessionRecord } from '@solus/contracts/types'
import type { CallerCtx, SolusServer } from '../server'
import { settleFor } from '@solus/contracts/session-state'
import { selectPrewarmSessionIds, type HistoryPrewarm } from '../../execution/sessions/history-prewarm'

export function sessionApiClient(server: SolusServer, caller: CallerCtx): SolusApiClient {
  return new SolusApiClient({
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

export async function listSessionRows(client: SolusApiClient, query: Omit<Partial<WorkspaceSessionQuery>, 'includeProviderHistory'>, onEntityTag?: (tag: string) => void) {
  try {
    return await client.request('listSessions', { query: { ...query, includeProviderHistory: 'true' }, onEntityTag })
  } catch (error) {
    if (!(error instanceof WorkspaceRequestError) || error.status !== 400) throw error
    return client.request('listSessions', { query, onEntityTag })
  }
}

export async function readPinnedOutOfList(client: SolusApiClient, pinnedIds: readonly string[], listed: ReadonlySet<string>): Promise<SessionRecord[]> {
  const missing = new Set(pinnedIds.filter(id => !listed.has(id)))
  const pinnedRecords: SessionRecord[] = []
  let cursor: string | undefined
  while (missing.size) {
    const pinned = await listSessionRows(client, { scope: 'pinned', order: 'activity', limit: 200, cursor })
    for (const item of pinned.items) {
      if (missing.delete(item.id)) pinnedRecords.push(sessionRecord(item))
    }
    if (!pinned.nextCursor) break
    cursor = pinned.nextCursor
  }
  return pinnedRecords
}

export function registerSessionDirectoryHandler(server: SolusServer, prewarm: Pick<HistoryPrewarm, 'warm'>): void {
  server.register('sessionDirectoryOpen', async (_args, caller) => {
    const client = sessionApiClient(server, caller)
    try {
      let revision: string | undefined
      const [page, folders, projects, { pins, attention }, automations] = await Promise.all([
        listSessionRows(client, { includeWorktrees: 'true', order: 'activity', limit: 32 }, tag => { revision = tag }),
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
      const pinnedRecords = await readPinnedOutOfList(client, pins.map(pin => pin.sessionId), new Set(records.map(row => row.sessionId)))
      return {
        records, pinnedRecords, nextCursor: page.nextCursor, indexing: page.indexing,
        revision: page.nextCursor === null ? revision : undefined,
        folders, projects, pins, attention, automations,
      }
    } catch (error) {
      if (!(error instanceof WorkspaceRequestError)) throw error
      const { status, code, message, retryAfter } = error
      return { error: { status, code, message, retryAfter } }
    }
  })
}
