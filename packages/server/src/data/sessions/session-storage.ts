import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { getDb } from '../../db'

const rowSchema = z.object({
  repository: z.string(), head: z.string().nullable(), turn_count: z.number(), push_refused_head: z.string().nullable(),
  newer_copy_host_id: z.string().nullable(),
})

export interface SessionStorageRow {
  repository: string
  head: string | null
  turnCount: number
  pushRefusedHead: string | null
  newerCopyHostId: string | null
}

export function readSessionStorage(sessionId: string, database: DatabaseSync = getDb()): SessionStorageRow | null {
  const row = rowSchema.nullish().parse(database.prepare(
    'SELECT repository, head, turn_count, push_refused_head, newer_copy_host_id FROM session_storage WHERE session_id = ?').get(sessionId))
  return row ? { repository: row.repository, head: row.head, turnCount: row.turn_count, pushRefusedHead: row.push_refused_head, newerCopyHostId: row.newer_copy_host_id } : null
}
