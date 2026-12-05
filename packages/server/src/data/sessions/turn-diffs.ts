import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { SessionHistoryPage, SessionTurnDiffRef } from '@solus/contracts/session-history'
import type { SessionTurnDiff } from '@solus/contracts/session-repositories'
import type { RecordScope } from '../../admission/principal'
import { getDatabase } from '../../db/database'
import { scopeClause } from '../scope'
import { transcriptRowTimestamp } from './transcript-reads'
import { sessionTurnDiffs } from './transcript-schema'


const diffRowSchema = z.object({ patch: z.string().nullable(), files_changed: z.coerce.number(), additions: z.coerce.number(), deletions: z.coerce.number() })
const refRowSchema = z.object({ turn_index: z.coerce.number(), ended_at: z.coerce.number() })

export async function readTurnDiff(scope: RecordScope, sessionId: string, turnIndex: number): Promise<SessionTurnDiff> {
  const row = diffRowSchema.nullish().parse(await getDatabase().get(sql`
    SELECT patch, files_changed, additions, deletions FROM ${sessionTurnDiffs}
    WHERE ${scopeClause(scope)} AND session_id = ${sessionId} AND turn_index = ${turnIndex}
  `))
  if (!row) return { status: 'not-available' }
  if (row.patch === null) return { status: 'too-large', filesChanged: row.files_changed, additions: row.additions, deletions: row.deletions }
  return { status: 'available', patch: row.patch }
}

export async function turnDiffsEndedIn(scope: RecordScope, sessionId: string, window: { from: number; until?: number }): Promise<SessionTurnDiffRef[]> {
  const before = window.until === undefined ? sql`` : sql`AND ended_at < ${window.until}`
  const rows = refRowSchema.array().parse(await getDatabase().all(sql`
    SELECT turn_index, ended_at FROM ${sessionTurnDiffs}
    WHERE ${scopeClause(scope)} AND session_id = ${sessionId} AND ended_at >= ${window.from} ${before}
    ORDER BY turn_index
  `))
  return rows.map((row) => ({ turnIndex: row.turn_index, endedAt: row.ended_at }))
}

export async function turnDiffsOfPage(scope: RecordScope, sessionId: string, page: SessionHistoryPage, before?: string): Promise<SessionTurnDiffRef[]> {
  const from = page.messages[0]?.timestamp
  if (from === undefined) return []
  const until = before === undefined ? undefined : await transcriptRowTimestamp(scope, sessionId, before)
  return turnDiffsEndedIn(scope, sessionId, { from, until })
}
