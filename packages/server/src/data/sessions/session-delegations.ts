import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { getDb } from '../../db'
import { activeThreadOf } from './session-lineage'

export interface SessionDelegationStart {
  parentSessionId: string
  messageId: string
  createdAt: number
}

export interface SessionDelegationColumns {
  parentSessionId: string
  rootSessionId: string
  messageId: string
  depth: number
  createdAt: number
}

const parentRowSchema = z.object({
  root_session_id: z.string().nullable(),
  delegation_depth: z.number().nullable(),
})

const parentSessionRowSchema = z.object({ parent_session_id: z.string().nullable() })

export function indexedParentSessionId(sessionId: string, db: DatabaseSync = getDb()): string | null {
  const row = db.prepare('SELECT parent_session_id FROM transcript_index WHERE session_id = ?')
    .get(activeThreadOf(sessionId, db) ?? sessionId)
  return parentSessionRowSchema.nullish().parse(row)?.parent_session_id ?? null
}

export type SessionChildColumns = Pick<SessionDelegationColumns, 'parentSessionId' | 'rootSessionId' | 'depth'>

export function childColumnsFor(parentSessionId: string, db: DatabaseSync = getDb()): SessionChildColumns {
  const parent = parentRowSchema.nullish().parse(db.prepare(`
    SELECT root_session_id, delegation_depth
    FROM transcript_index
    WHERE session_id = ?
  `).get(activeThreadOf(parentSessionId, db) ?? parentSessionId))
  return {
    parentSessionId,
    rootSessionId: parent?.root_session_id ?? parentSessionId,
    depth: (parent?.delegation_depth ?? 0) + 1,
  }
}

export type SessionChildStart = SessionChildColumns & Partial<Pick<SessionDelegationColumns, 'messageId' | 'createdAt'>>
