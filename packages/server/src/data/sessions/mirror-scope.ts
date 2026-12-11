import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { SessionActionLeaf } from '@solus/contracts/permissions'
import { formatSessionCloudScope, parseSessionCloudScope } from '@solus/contracts/session-repositories'
import { recordScopeOf, type RecordScope } from '../../admission/principal'
import { visibleTo } from '../../admission/access'
import type { Actor } from '../../admission/actor'
import { getDatabase } from '../../db/database'
import { scopeClause } from '../scope'
import { session } from './schema'
import { SESSION_RECORD_ACCESS_COLUMNS } from './session-records'
import { sessionTranscripts } from './transcript-schema'

export function personMirrorScope(accountId: string): string {
  return formatSessionCloudScope('person', accountId)
}

export function personOfMirrorScope(scope: string): string | null {
  const parsed = parseSessionCloudScope(scope)
  return parsed?.kind === 'person' ? parsed.id : null
}

const placeSchema = z.object({ place: z.enum(['record', 'person']).nullable() })

export async function readerMirrorScope(actor: Actor, sessionId: string, action: SessionActionLeaf = 'read.transcript'): Promise<RecordScope | null> {
  const principal = actor.principal
  const scope = recordScopeOf(principal)
  const person = principal.kind === 'org-member' ? personMirrorScope(principal.userId) : null
  const personalCopy = person === null ? sql`1 = 0` : sql`EXISTS (SELECT 1 FROM ${sessionTranscripts} WHERE ${scopeClause(person)} AND session_id = ${sessionId})`
  const row = placeSchema.parse(await getDatabase().get(sql`
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM ${session} WHERE ${scopeClause(scope, sql`session_records.organization_id`)} AND session_records.session_id = ${sessionId}
        AND session_records.started_at IS NOT NULL
        AND ${visibleTo(actor, 'session', SESSION_RECORD_ACCESS_COLUMNS, Date.now(), action)}) THEN 'record'
      WHEN ${personalCopy} THEN 'person'
    END AS place
  `))
  if (row.place === 'record') return scope
  return row.place === 'person' ? person : null
}
