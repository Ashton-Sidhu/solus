import { sql } from 'drizzle-orm'
import type { SessionRecord } from '@solus/contracts/types'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { visibleSessionId } from '../links/visible-links'
import { getDatabase } from '../../db/database'
import { session } from './schema'
import { readSessionMetadataPage } from './session-records'

const MAX_TREE_SESSIONS = 200

export async function visibleChildSessionIds(actor: Actor, sessionId: string): Promise<string[]> {
  const children = await getDatabase().all<{ session_id: string }>(sql`
    SELECT session_id FROM ${session}
    WHERE parent_session_id = ${sessionId} AND started_at IS NOT NULL
      AND ${visibleSessionId(actor, sql`session_records.session_id`, sql`session_records.organization_id`)}
  `)
  return children.map(child => child.session_id)
}

export async function readVisibleSessionTree(actor: Actor, rootId: string): Promise<SessionRecord[]> {
  return levelOrder(rootId, await readSessionMetadataPage(sql`${visibleSessionId(actor, sql`session_records.session_id`, sql`session_records.organization_id`)} AND session_records.session_id IN (
    WITH RECURSIVE tree(session_id, depth) AS (
      SELECT root_row.session_id, 0 FROM ${session} root_row WHERE root_row.session_id = ${rootId}
      UNION ALL
      SELECT child.session_id, tree.depth + 1 FROM ${session} child JOIN tree ON child.parent_session_id = tree.session_id
      WHERE tree.depth < ${MAX_TREE_SESSIONS}
    )
    SELECT session_id FROM tree
  )`, MAX_TREE_SESSIONS + 1, 'created_at', { personKey: ownerKeyOf(actor), now: Date.now() }))
}

function levelOrder(rootId: string, records: SessionRecord[]): SessionRecord[] {
  const children = new Map<string, SessionRecord[]>()
  let root: SessionRecord | undefined
  for (const record of records) {
    if (record.sessionId === rootId) root = record
    else if (record.parentSessionId) children.set(record.parentSessionId, [...children.get(record.parentSessionId) ?? [], record])
  }
  if (!root) return []
  const ordered = [root]
  const seen = new Set([rootId])
  for (let level = [root]; level.length > 0;) {
    const next = level.flatMap((record) => children.get(record.sessionId) ?? [])
      .filter((record) => !seen.has(record.sessionId))
      .sort((a, b) => a.createdAt - b.createdAt)
    for (const record of next) seen.add(record.sessionId)
    ordered.push(...next)
    level = next
  }
  return ordered
}
