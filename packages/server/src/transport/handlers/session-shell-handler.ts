import { z } from 'zod'
import { WORKSPACE_SESSION_IDS_MAX } from '@solus/contracts/solus-api/queries'
import { sessionRecord } from '@solus/contracts/solus-api/records'
import type { SessionShellRow } from '@solus/contracts/session-shell'
import type { SessionRecord } from '@solus/contracts/types'
import { sessionRecordsIndexing } from '../../data/sessions/session-records'
import { settleFor } from '@solus/contracts/session-state'
import { selectPrewarmSessionIds, type HistoryPrewarm } from '../../execution/sessions/history-prewarm'
import type { SessionShell, SessionShellReads } from '../events/session-shell'
import type { SolusServer } from '../server'
import { listSessionRows, readPinnedOutOfList, readSessionRowFacts, sessionApiClient } from './session-directory-handler'

type RowFacts = Awaited<ReturnType<typeof readSessionRowFacts>>

interface RowFactsIndex {
  pins: Map<string, number>
  attention: Map<string, RowFacts['attention'][number]>
  automations: Map<string, string>
}

function indexRowFacts(facts: RowFacts): RowFactsIndex {
  return {
    pins: new Map(facts.pins.map(pin => [pin.sessionId, pin.pinnedAt])),
    attention: new Map(facts.attention.map(entry => [entry.sessionId, entry])),
    automations: new Map(facts.automations.map(automation => [automation.id, automation.name])),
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
    async snapshot(caller) {
      const client = sessionApiClient(server, caller)
      const listing = (async () => {
        const records: SessionRecord[] = []
        const seen = new Set<string>()
        let cursor: string | undefined
        let indexing = false
        do {
          const page = await listSessionRows(client, { includeWorktrees: 'true', order: 'activity', limit: 200, cursor })
          indexing = page.indexing
          for (const item of page.items) {
            if (seen.has(item.id)) continue
            seen.add(item.id)
            records.push(sessionRecord(item))
          }
          cursor = page.nextCursor ?? undefined
        } while (cursor)
        return { records, seen, indexing }
      })()
      const [listed, projects, codebases, facts] = await Promise.all([
        listing,
        server.handle('listProjects', [], caller),
        server.handle('codebaseList', [{ includeDeleted: true }], caller).catch(() => null),
        readSessionRowFacts(server, caller),
      ])
      const pinnedRecords = await readPinnedOutOfList(client, facts.pins.map(pin => pin.sessionId), listed.seen)
      const indexedFacts = indexRowFacts(facts)
      return {
        rows: [...listed.records, ...pinnedRecords].map(record => shellRow(record, indexedFacts)),
        projects, codebases, indexing: listed.indexing,
      }
    },

    async sessions(caller, sessionIds) {
      const client = sessionApiClient(server, caller)
      const factsPromise = readSessionRowFacts(server, caller)
      void factsPromise.catch(() => {})
      const records: SessionRecord[] = []
      for (let start = 0; start < sessionIds.length; start += WORKSPACE_SESSION_IDS_MAX) {
        const ids = sessionIds.slice(start, start + WORKSPACE_SESSION_IDS_MAX)
        const page = await listSessionRows(client, { scope: 'all', sessionIds: ids.join(','), limit: ids.length })
        for (const item of page.items) records.push(sessionRecord(item))
      }
      const facts = indexRowFacts(await factsPromise)
      const rows = new Map<string, SessionShellRow>()
      for (const record of records) {
        if (record.parentSessionId === null && (record.listed !== false || facts.pins.has(record.sessionId))) {
          rows.set(record.sessionId, shellRow(record, facts))
        }
      }
      return rows
    },

    projects: caller => server.handle('listProjects', [], caller),
    codebases: caller => server.handle('codebaseList', [{ includeDeleted: true }], caller).catch(() => null),
    indexing: sessionRecordsIndexing,
  }
}

const cursorSchema = z.object({ epoch: z.string(), scopeKey: z.string(), sequence: z.number().int().min(0) })

export function registerSessionShellHandler(
  server: SolusServer,
  shell: Pick<SessionShell, 'open'>,
  prewarm?: Pick<HistoryPrewarm, 'warm'>,
): void {
  server.register('sessionShellOpen', async ([request], caller) => {
    const after = cursorSchema.safeParse(request?.after)
    const result = await shell.open(caller, after.success ? after.data : undefined)
    if (prewarm) {
      if (result.kind === 'snapshot') {
        void prewarm.warm(selectPrewarmSessionIds(result.snapshot.rows.map(row => ({
          sessionId: row.record.sessionId,
          settled: settleFor(row.record.state, row.record.view).settledAt != null,
        }))))
      } else {
        const updatedIds = result.changes.flatMap(change => change.kind === 'row.updated' ? [change.row.record.sessionId] : [])
        if (updatedIds.length) void prewarm.warm(updatedIds)
      }
    }
    return result
  })
}
