import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { SESSION_LIST_IDLE_MS } from '@solus/contracts/session-state'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { getSessionRecord, isOrganizationWork, readSessionMetadataPage } from '../../data/sessions/session-records'
import { getDb } from '../../db'
import type { DeliveryDestination } from '../delivery-queue'
import { sessionRecordUpsertSchema, type PersonalSessionPayload } from '../runner-protocol'
import { mirrorDestination } from './transcript-mirror'

const copyRowSchema = z.object({ reported_head: z.string().nullable() })
const sessionIdRowSchema = z.object({ session_id: z.string() })

function hasCloudCopy(sessionId: string): boolean {
  return !!copyRowSchema.nullish().parse(getDb().prepare('SELECT reported_head FROM session_storage WHERE session_id = ?').get(sessionId))?.reported_head
}

export async function readPersonalSession(sessionId: string): Promise<{ destination: DeliveryDestination; payload: PersonalSessionPayload } | null> {
  if (!hasCloudCopy(sessionId)) return null
  const known = await getSessionRecord(ANY_ORGANIZATION, sessionId)
  if (!known || known.runnerHostId !== null) return null
  const { ownerKey } = known
  if (isOrganizationWork(known)) return null
  const destination = await mirrorDestination(sessionId)
  if (!destination) return null
  const [record] = await readSessionMetadataPage(sql`session_records.session_id = ${sessionId}`, 1, 'created_at', { personKey: ownerKey, now: Date.now() })
  if (!record) return null
  const { state = null, view = null, ...facts } = record
  return { destination, payload: { record: sessionRecordUpsertSchema.parse(facts), state, view } }
}

export function listedCloudCopies(): string[] {
  return sessionIdRowSchema.array().parse(getDb().prepare(`
    SELECT session_storage.session_id FROM session_storage
    JOIN session_records ON session_records.session_id = session_storage.session_id
    WHERE session_storage.reported_head IS NOT NULL AND session_records.last_activity_at >= ?
  `).all(Date.now() - SESSION_LIST_IDLE_MS)).map((row) => row.session_id)
}
