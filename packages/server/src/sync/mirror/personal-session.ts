import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { SESSION_LIST_IDLE_MS } from '@solus/contracts/session-state'
import { getDatabase } from '../../db/database'
import { isOrganizationWork, readSessionMetadataPage } from '../../data/sessions/session-records'
import { getDb } from '../../db'
import type { DeliveryDestination } from '../delivery-queue'
import { sessionRecordUpsertSchema, type PersonalSessionPayload } from '../runner-protocol'
import { mirrorDestinationOf } from './transcript-mirror'

const sessionIdRowSchema = z.object({ session_id: z.string() })

export async function readPersonalSessions(sessionIds: string[]) {
  const owners = await getDatabase().all<{ session_id: string; created_by: string; active_since: number | null; kept_open_at: number | null }>(sql`
    SELECT r.session_id, r.created_by, r.active_since, r.kept_open_at FROM session_records AS r
    JOIN session_storage AS storage ON storage.session_id = r.session_id
    WHERE r.session_id IN (${sql.join(sessionIds.map(id => sql`${id}`), sql`, `)})
      AND storage.reported_head <> '' AND r.runner_host_id IS NULL
  `)
  const reports: { destination: DeliveryDestination; payload: PersonalSessionPayload }[] = []
  const lifecycles = new Map(owners.map(row => [row.session_id, { activeSince: row.active_since, keptOpenAt: row.kept_open_at }]))
  for (const [personKey, rows] of Map.groupBy(owners, row => row.created_by)) {
    const records = await readSessionMetadataPage(sql`
      session_records.created_by = ${personKey} AND session_records.session_id IN (${sql.join(rows.map(row => sql`${row.session_id}`), sql`, `)})
    `, rows.length, 'created_at', { personKey, now: Date.now() })
    for (const record of records) {
      const { state = null, view = null, ...facts } = record
      if (record.runnerHostId !== null || isOrganizationWork(record)) continue
      const destination = mirrorDestinationOf(record)
      if (!destination) continue
      reports.push({ destination, payload: { record: sessionRecordUpsertSchema.parse(facts), state, ...lifecycles.get(facts.sessionId), view } })
    }
  }
  return reports
}

export function listedCloudCopies(): string[] {
  return sessionIdRowSchema.array().parse(getDb().prepare(`
    SELECT session_storage.session_id FROM session_storage
    JOIN session_records ON session_records.session_id = session_storage.session_id
    WHERE session_storage.reported_head IS NOT NULL AND session_records.last_activity_at >= ?
  `).all(Date.now() - SESSION_LIST_IDLE_MS)).map((row) => row.session_id)
}
