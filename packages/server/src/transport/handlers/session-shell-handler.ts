import { z } from 'zod'
import { pages, solusApiOverSocket, type SolusApi } from '@solus/client-core/sdk/solus-api'
import { WORKSPACE_SESSION_IDS_MAX } from '@solus/contracts/solus-api/queries'
import { sessionRecord } from '@solus/contracts/solus-api/records'
import type { SessionShellRow } from '@solus/contracts/session-shell'
import type { SessionRecord } from '@solus/contracts/types'
import { sessionRecordsIndexing } from '../../data/sessions/session-records'
import { settleFor } from '@solus/contracts/session-state'
import { selectPrewarmSessionIds, type HistoryPrewarm } from '../../execution/sessions/history-prewarm'
import type { SessionShell, SessionShellReads } from '../events/session-shell'
import type { CallerCtx, SolusServer } from '../server'

function sessionApiClient(server: SolusServer, caller: CallerCtx): SolusApi {
  return solusApiOverSocket({
    contextKey: () => caller.clientId,
    send: request => server.handle('solusApiRequest', [request], caller),
  })
}

async function readSessionMarks(server: SolusServer, caller: CallerCtx) {
  const [pins, attention] = await Promise.all([
    server.handle('pinnedSessionsList', [], caller),
    server.handle('listAttention', [], caller).catch(() => []),
  ])
  return { pins, attention }
}

async function readAutomationNames(server: SolusServer, caller: CallerCtx) {
  const automations = await server.handle('automationList', [], caller).catch(() => [])
  return automations.map(({ id, name }) => ({ id, name }))
}

async function readPinnedOutOfList(api: SolusApi, pinnedIds: readonly string[], listed: ReadonlySet<string>): Promise<SessionRecord[]> {
  const missing = new Set(pinnedIds.filter(id => !listed.has(id)))
  const pinnedRecords: SessionRecord[] = []
  if (!missing.size) return pinnedRecords
  for await (const page of pages(cursor => api.listSessions({ query: { scope: 'pinned', order: 'activity', limit: 200, cursor, include: ['earlierProviders'] } }))) {
    for (const item of page.items) if (missing.delete(item.id)) pinnedRecords.push(sessionRecord(item))
    if (!missing.size) break
  }
  return pinnedRecords
}

type SessionMarks = Awaited<ReturnType<typeof readSessionMarks>>
type AutomationNames = Awaited<ReturnType<typeof readAutomationNames>>

interface RowFactsIndex {
  pins: Map<string, number>
  attention: Map<string, SessionMarks['attention'][number]>
  automations: Map<string, string>
}

function indexRowFacts(marks: SessionMarks, automations: AutomationNames): RowFactsIndex {
  return {
    pins: new Map(marks.pins.map(pin => [pin.sessionId, pin.pinnedAt])),
    attention: new Map(marks.attention.map(entry => [entry.sessionId, entry])),
    automations: new Map(automations.map(automation => [automation.id, automation.name])),
  }
}

function shellRow(record: SessionRecord, facts: RowFactsIndex): SessionShellRow {
  const starter = record.startedBy
  return {
    record,
    pinnedAt: facts.pins.get(record.sessionId) ?? null,
    attention: facts.attention.get(record.sessionId) ?? null,
    automationName: starter?.kind === 'automation' ? facts.automations.get(starter.automationId) ?? null : null,
    agentActivity: null,
  }
}

export function sessionShellReads(server: SolusServer): SessionShellReads {
  return {
    async snapshot(caller, settledAfter) {
      const api = sessionApiClient(server, caller)
      const listing = (async () => {
        const records: SessionRecord[] = []
        const seen = new Set<string>()
        let indexing = false
        for await (const page of pages(cursor => api.listSessions({ query: {
          includeChildren: true, includeWorktrees: true, order: 'activity', limit: 200, cursor, include: ['earlierProviders'],
          ...(settledAfter !== undefined && { settledAfter: new Date(settledAfter).toISOString() }),
        } }))) {
          indexing = page.indexing
          for (const item of page.items) {
            if (seen.has(item.id)) continue
            seen.add(item.id)
            records.push(sessionRecord(item))
          }
        }
        return { records, seen, indexing }
      })()
      const [listed, folders, projects, marks, automations] = await Promise.all([
        listing,
        server.handle('listFolders', [], caller),
        server.handle('projectList', [{ includeDeleted: true }], caller).catch(() => null),
        readSessionMarks(server, caller),
        readAutomationNames(server, caller),
      ])
      const pinnedRecords = await readPinnedOutOfList(api, marks.pins.map(pin => pin.sessionId), listed.seen)
      const indexedFacts = indexRowFacts(marks, automations)
      return {
        rows: [...listed.records, ...pinnedRecords].map(record => shellRow(record, indexedFacts)),
        folders, projects, indexing: listed.indexing,
      }
    },

    async sessions(caller, sessionIds) {
      const api = sessionApiClient(server, caller)
      const marksRead = readSessionMarks(server, caller)
      void marksRead.catch(() => {})
      const records: SessionRecord[] = []
      for (let start = 0; start < sessionIds.length; start += WORKSPACE_SESSION_IDS_MAX) {
        const ids = sessionIds.slice(start, start + WORKSPACE_SESSION_IDS_MAX)
        const page = await api.listSessions({ query: { scope: 'all', includeChildren: true, sessionIds: [...ids], limit: ids.length, include: ['earlierProviders'] } })
        for (const item of page.items) records.push(sessionRecord(item))
      }
      const startedByAutomation = records.some(record => record.startedBy?.kind === 'automation')
      const facts = indexRowFacts(await marksRead, startedByAutomation ? await readAutomationNames(server, caller) : [])
      const rows = new Map<string, SessionShellRow>()
      for (const record of records) {
        if (record.listed !== false || facts.pins.has(record.sessionId)) {
          rows.set(record.sessionId, shellRow(record, facts))
        }
      }
      return rows
    },

    folders: caller => server.handle('listFolders', [], caller),
    projects: caller => server.handle('projectList', [{ includeDeleted: true }], caller).catch(() => null),
    indexing: sessionRecordsIndexing,
  }
}

const cursorSchema = z.object({ epoch: z.string(), scopeKey: z.string(), sequence: z.number().int().min(0) })
const settledAfterSchema = z.number().int().min(0)

export function registerSessionShellHandler(
  server: SolusServer,
  shell: Pick<SessionShell, 'open'>,
  prewarm?: Pick<HistoryPrewarm, 'warm'>,
): void {
  server.register('sessionShellOpen', async ([request], caller) => {
    const after = cursorSchema.safeParse(request?.after)
    const settledAfter = settledAfterSchema.safeParse(request?.settledAfter)
    const result = await shell.open(caller, after.success ? after.data : undefined, settledAfter.success ? settledAfter.data : undefined)
    if (prewarm) {
      if (result.kind === 'snapshot') {
        void prewarm.warm(selectPrewarmSessionIds(result.snapshot.rows.filter(row => !row.record.parentSessionId).map(row => ({
          sessionId: row.record.sessionId,
          settled: settleFor(row.record.state, row.record.view).settledAt != null,
        }))))
      } else {
        const updatedIds = result.changes.flatMap(change => change.kind === 'row.updated' && !change.row.record.parentSessionId ? [change.row.record.sessionId] : [])
        if (updatedIds.length) void prewarm.warm(updatedIds)
      }
    }
    return result
  })
}
