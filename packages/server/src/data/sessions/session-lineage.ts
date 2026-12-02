import type { DatabaseSync } from 'node:sqlite'
import type { AgentId, SessionLineageMember, SessionLineageResolution } from '@solus/contracts/types'
import { getDb } from '../../db'
import { recordSessionChange } from '../tasks/task-revisions'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import type { Db } from '../../db/database'
import { agentIdSchema } from '@solus/contracts/types'

interface SessionLineageMemberRow {
  session_id: string
  position: number
  provider: AgentId
  provider_session_id: string | null
  cwd: string
  started_at: number
  ended_at: number | null
  updated_at: number
}

const sessionLineageMemberRowSchema = z.object({
  session_id: z.string(),
  position: z.number(),
  provider: agentIdSchema,
  provider_session_id: z.string().nullable(),
  cwd: z.string(),
  started_at: z.number(),
  ended_at: z.number().nullable(),
  updated_at: z.number(),
})

const lineageIdRowSchema = z.object({ session_id: z.string() })
const threadBindingRowSchema = z.object({ provider_session_id: z.string(), session_id: z.string() })

export interface BeginSessionHandoffInput {
  sessionId: string
  sourceProvider: AgentId
  sourceProviderSessionId: string
  targetProvider: AgentId
  cwd: string
  now?: number
}

function memberFromRow(row: SessionLineageMemberRow): SessionLineageMember {
  return {
    position: row.position,
    provider: row.provider,
    providerSessionId: row.provider_session_id,
    cwd: row.cwd,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  }
}

function resolutionFromRows(rows: SessionLineageMemberRow[]): SessionLineageResolution | null {
  if (rows.length === 0) return null
  const members = rows.map(memberFromRow)
  return {
    sessionId: rows[0].session_id,
    members,
    active: members[members.length - 1],
    lineageToken: rows
      .map((row) => `${row.position}:${row.provider}:${row.provider_session_id ?? ''}:${row.updated_at}`)
      .join('|'),
  }
}

/**
 * Reads this module answered, per connection. Submit, handoff check and launch
 * each ask on every turn, and every write to these tables goes through a
 * function below that clears the cache, so an answer stays true until then.
 */
interface LineageReads {
  byId: Map<string, SessionLineageResolution | null>
  /** Thread id → its session; holds every bound thread once `everyThread` is set. */
  byThread: Map<string, string>
  everyThread: boolean
}
const lineageReads = new WeakMap<DatabaseSync, LineageReads>()

function readsFor(db: DatabaseSync): LineageReads {
  let reads = lineageReads.get(db)
  if (!reads) {
    reads = { byId: new Map(), byThread: new Map(), everyThread: false }
    lineageReads.set(db, reads)
  }
  return reads
}

function forgetLineageReads(db: DatabaseSync): void {
  lineageReads.delete(db)
}

function rowsForLineage(db: DatabaseSync, sessionId: string): SessionLineageMemberRow[] {
  return z.array(sessionLineageMemberRowSchema).parse(db.prepare(`
    SELECT session_id, position, provider, provider_session_id, cwd, started_at, ended_at, updated_at
    FROM session_lineage_members
    WHERE session_id = ?
    ORDER BY position
  `).all(sessionId))
}

export function resolveSessionLineage(
  provider: AgentId,
  providerSessionId: string,
  db: DatabaseSync = getDb(),
): SessionLineageResolution | null {
  const parsed = lineageIdRowSchema.safeParse(db.prepare(`
    SELECT session_id
    FROM session_lineage_members
    WHERE provider = ? AND provider_session_id = ?
    UNION ALL
    SELECT session_id FROM session_thread_aliases WHERE provider = ? AND provider_session_id = ?
    LIMIT 1
  `).get(provider, providerSessionId, provider, providerSessionId))
  return parsed.success ? resolutionFromRows(rowsForLineage(db, parsed.data.session_id)) : null
}

/**
 * The session a thread belongs to (docs/plans/session-identity.md): its
 * lineage's session, else the thread's own id. A transcript that never ran in
 * Solus has no lineage, and its session id is its thread id. Thread ids are
 * provider-issued uuids, so matching on the id alone is unambiguous.
 */
export function sessionIdOfThread(
  threadId: string,
  db: DatabaseSync = getDb(),
): string {
  const reads = readsFor(db)
  if (!reads.everyThread) {
    // Every binding at once: a search asks about every indexed thread, most of
    // which never ran in Solus and have none. One read of these small tables
    // answers them all, misses included, until a write below forgets it.
    for (const row of threadBindingRowSchema.array().parse(db.prepare(`
      SELECT provider_session_id, session_id FROM session_lineage_members WHERE provider_session_id IS NOT NULL
      UNION ALL
      SELECT provider_session_id, session_id FROM session_thread_aliases
    `).all())) {
      if (!reads.byThread.has(row.provider_session_id)) reads.byThread.set(row.provider_session_id, row.session_id)
    }
    reads.everyThread = true
  }
  return reads.byThread.get(threadId) ?? threadId
}

/** All provider ids that can name a session as the source of a fork, including before a checkout move. */
export function providerThreadsOf(sessionId: string, db: DatabaseSync = getDb()): string[] {
  return threadBindingRowSchema.array().parse(db.prepare(`
    SELECT provider_session_id, session_id FROM session_lineage_members WHERE session_id = ? AND provider_session_id IS NOT NULL
    UNION
    SELECT provider_session_id, session_id FROM session_thread_aliases WHERE session_id = ?
  `).all(sessionId, sessionId)).map((row) => row.provider_session_id)
}

/** Earlier providers of the indexed thread. A provisional handoff has no
 * thread yet and does not change the indexed provider. */
export function earlierSessionProviders(sessionId: string, provider: AgentId): AgentId[] | undefined {
  const members = resolveSessionLineageById(sessionId)?.members
  if (!members || members.length < 2) return undefined
  const active = members.findLastIndex(member => member.providerSessionId !== null)
  if (members[active]?.provider !== provider) return undefined
  const seen = new Set<AgentId>([provider])
  const earlier: AgentId[] = []
  for (let index = active - 1; index >= 0; index--) {
    const member = members[index]
    if (!member.providerSessionId || seen.has(member.provider)) continue
    seen.add(member.provider)
    earlier.push(member.provider)
  }
  return earlier.length ? earlier.reverse() : undefined
}

/** The thread a session runs on now: its lineage's active thread, else the
 *  session's own id. Undefined while a provider switch waits for its thread. */
export function activeThreadOf(sessionId: string, db: DatabaseSync = getDb()): string | undefined {
  const lineage = resolveSessionLineageById(sessionId, db)
  if (!lineage) return sessionId
  return lineage.active.providerSessionId ?? undefined
}

/** Whether a thread is the one its session runs on now. The session's record
 *  shows this thread; an earlier thread of a provider switch or a fork does
 *  not write it. */
export function isActiveThread(threadId: string, db: DatabaseSync = getDb()): boolean {
  return activeThreadOf(sessionIdOfThread(threadId, db), db) === threadId
}

export function resolveSessionLineageById(
  sessionId: string,
  db: DatabaseSync = getDb(),
): SessionLineageResolution | null {
  const reads = readsFor(db)
  if (!reads.byId.has(sessionId)) reads.byId.set(sessionId, resolutionFromRows(rowsForLineage(db, sessionId)))
  const resolution = reads.byId.get(sessionId) ?? null
  // Callers own what they are given; the cached answer stays untouched.
  return resolution ? structuredClone(resolution) : null
}

/**
 * Bind a provider thread to a stable session id, durably and once.
 *
 * First writer wins. If the thread is already registered — because another client
 * named it first, or because this server registered it before a restart — the
 * registered id is returned and the proposed one is discarded. Callers must route
 * by the returned id, never by the one they passed in. This is what stops two
 * clients holding two names for one conversation.
 *
 * Registering an already-registered thread under its own id is a no-op, so this is
 * safe to call on every session_init.
 */
export function registerSessionLineage(
  input: { sessionId: string; provider: AgentId; providerSessionId: string; cwd: string; now?: number },
  db: DatabaseSync = getDb(),
): SessionLineageResolution {
  const now = input.now ?? Date.now()
  forgetLineageReads(db)
  // A task row shows the session through its active thread (docs/plans/task-snapshot-resume.md).
  recordSessionChange(input.sessionId)
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = resolveSessionLineage(input.provider, input.providerSessionId, db)
    if (existing) {
      db.exec('COMMIT')
      return existing
    }
    // The session may already have a lineage this thread is not in yet — a handoff
    // whose provisional target just started. completeSessionHandoff owns that row;
    // do not append a competing one.
    const rows = rowsForLineage(db, input.sessionId)
    if (rows.length > 0) {
      const resolution = resolutionFromRows(rows)
      if (!resolution) throw new Error(`Session ${input.sessionId} lineage vanished mid-transaction`)
      db.exec('COMMIT')
      return resolution
    }
    db.prepare(`
      INSERT INTO session_lineage_members(
        session_id, position, provider, provider_session_id, cwd, started_at, ended_at, updated_at
      ) VALUES (?, 0, ?, ?, ?, ?, NULL, ?)
    `).run(input.sessionId, input.provider, input.providerSessionId, input.cwd, now, now)
    const resolution = resolutionFromRows(rowsForLineage(db, input.sessionId))
    if (!resolution) throw new Error(`Failed to register session ${input.sessionId}`)
    db.exec('COMMIT')
    return resolution
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** A same-provider fork contains its source transcript. Replace the active
 * member instead of concatenating that copied history twice. Old references
 * remain aliases, but cannot move the active endpoint backwards. */
export function replaceSessionLineageThread(
  input: { sessionId: string; provider: AgentId; sourceThreadId: string; providerSessionId: string; cwd: string },
  db: DatabaseSync = getDb(),
  now = Date.now(),
): SessionLineageResolution {
  forgetLineageReads(db)
  recordSessionChange(input.sessionId)
  db.exec('BEGIN IMMEDIATE')
  try {
    const current = resolutionFromRows(rowsForLineage(db, input.sessionId))
    if (!current) throw new Error(`Session ${input.sessionId} has no lineage`)
    if (current.active.provider === input.provider && current.active.providerSessionId === input.providerSessionId) {
      db.exec('COMMIT')
      return current
    }
    if (current.active.provider !== input.provider || current.active.providerSessionId !== input.sourceThreadId) {
      throw new Error('The fork source is no longer the active session thread.')
    }
    if (resolveSessionLineage(input.provider, input.providerSessionId, db)) {
      throw new Error('The fork thread already belongs to a session.')
    }
    db.prepare(`INSERT INTO session_thread_aliases(provider, provider_session_id, session_id)
      VALUES (?, ?, ?)`).run(input.provider, input.sourceThreadId, input.sessionId)
    db.prepare(`UPDATE session_lineage_members SET provider_session_id = ?, cwd = ?, updated_at = ?
      WHERE session_id = ? AND position = ?`)
      .run(input.providerSessionId, input.cwd, now, input.sessionId, current.active.position)
    const result = resolutionFromRows(rowsForLineage(db, input.sessionId))
    if (!result) throw new Error(`Session ${input.sessionId} disappeared during its fork`)
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** A thread that resumes in another directory keeps its id: only the folder of
 *  the active member changes. A thread that is no longer active is left as it is. */
export function moveSessionLineageThread(
  input: { sessionId: string; providerSessionId: string; cwd: string },
  db: DatabaseSync = getDb(),
  now = Date.now(),
): void {
  forgetLineageReads(db)
  recordSessionChange(input.sessionId)
  db.prepare(`UPDATE session_lineage_members SET cwd = ?, updated_at = ?
    WHERE session_id = ? AND provider_session_id = ?
      AND position = (SELECT MAX(position) FROM session_lineage_members WHERE session_id = ?)`)
    .run(input.cwd, now, input.sessionId, input.providerSessionId, input.sessionId)
}

/** Start a fresh thread on the same provider while retaining the old transcript. */
export async function provisionWorkspaceThread(db: Db, lineage: SessionLineageResolution, cwd: string): Promise<void> {
  const { sessionId, active } = lineage
  const now = Date.now()
  if (!active.providerSessionId) {
    await db.run(sql`UPDATE session_lineage_members SET cwd = ${cwd}, updated_at = ${now}
      WHERE session_id = ${sessionId} AND position = ${active.position} AND provider_session_id IS NULL`)
    return
  }
  if (lineage.lineageToken) {
    await db.run(sql`UPDATE session_lineage_members SET ended_at = ${now}, updated_at = ${now}
      WHERE session_id = ${sessionId} AND position = ${active.position}`)
  } else {
    await db.run(sql`INSERT INTO session_lineage_members
      (session_id, position, provider, provider_session_id, cwd, started_at, ended_at, updated_at)
      VALUES (${sessionId}, 0, ${active.provider}, ${active.providerSessionId}, ${active.cwd}, ${active.startedAt}, ${now}, ${now})`)
  }
  await db.run(sql`INSERT INTO session_lineage_members
    (session_id, position, provider, provider_session_id, cwd, started_at, ended_at, updated_at)
    VALUES (${sessionId}, ${active.position + 1}, ${active.provider}, NULL, ${cwd}, ${now}, NULL, ${now})`)
}

export function announceWorkspaceThread(sessionId: string): void {
  forgetLineageReads(getDb())
  recordSessionChange(sessionId)
}

export function workspaceThreadWasMoved(lineage: SessionLineageResolution | null): boolean {
  return !!lineage?.members.some((member, index, members) => index > 0 && members[index - 1].provider === member.provider)
}

export function beginSessionHandoff(
  input: BeginSessionHandoffInput,
  db: DatabaseSync = getDb(),
): SessionLineageResolution {
  const now = input.now ?? Date.now()
  forgetLineageReads(db)
  recordSessionChange(input.sessionId)
  db.exec('BEGIN IMMEDIATE')
  try {
    let rows = rowsForLineage(db, input.sessionId)
    if (rows.length === 0) {
      db.prepare(`
        INSERT INTO session_lineage_members(
          session_id, position, provider, provider_session_id, cwd, started_at, ended_at, updated_at
        ) VALUES (?, 0, ?, ?, ?, ?, ?, ?)
      `).run(
        input.sessionId,
        input.sourceProvider,
        input.sourceProviderSessionId,
        input.cwd,
        now,
        now,
        now,
      )
      rows = rowsForLineage(db, input.sessionId)
    }

    const active = rows[rows.length - 1]
    if (active.provider_session_id === null) {
      throw new Error(`Handoff ${input.sessionId} already has a provisional target`)
    }
    if (active.provider !== input.sourceProvider || active.provider_session_id !== input.sourceProviderSessionId) {
      throw new Error(`Handoff ${input.sessionId} source is not its active provider session`)
    }

    db.prepare(`
      UPDATE session_lineage_members
      SET ended_at = ?, updated_at = ?
      WHERE session_id = ? AND position = ?
    `).run(now, now, input.sessionId, active.position)
    db.prepare(`
      INSERT INTO session_lineage_members(
        session_id, position, provider, provider_session_id, cwd, started_at, ended_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, NULL, ?)
    `).run(input.sessionId, active.position + 1, input.targetProvider, input.cwd, now, now)

    const resolution = resolutionFromRows(rowsForLineage(db, input.sessionId))
    if (!resolution) throw new Error(`Failed to create handoff ${input.sessionId}`)
    db.exec('COMMIT')
    return resolution
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function completeSessionHandoff(
  sessionId: string,
  provider: AgentId,
  providerSessionId: string,
  cwd: string,
  db: DatabaseSync = getDb(),
  now = Date.now(),
): SessionLineageResolution {
  forgetLineageReads(db)
  recordSessionChange(sessionId)
  db.exec('BEGIN IMMEDIATE')
  try {
    const rows = rowsForLineage(db, sessionId)
    const active = rows.at(-1)
    if (!active) throw new Error(`Session ${sessionId} has no lineage`)
    if (active.provider !== provider) throw new Error(`Session ${sessionId} is not targeting ${provider}`)
    if (active.provider_session_id && active.provider_session_id !== providerSessionId) {
      throw new Error(`Session ${sessionId} already targets another provider session`)
    }
    db.prepare(`
      UPDATE session_lineage_members
      SET provider_session_id = ?, cwd = ?, updated_at = ?
      WHERE session_id = ? AND position = ?
    `).run(providerSessionId, cwd, now, sessionId, active.position)
    const resolution = resolutionFromRows(rowsForLineage(db, sessionId))
    if (!resolution) throw new Error(`Failed to complete handoff ${sessionId}`)
    db.exec('COMMIT')
    return resolution
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function cancelProvisionalSessionHandoff(
  sessionId: string,
  db: DatabaseSync = getDb(),
  now = Date.now(),
): SessionLineageResolution | null {
  forgetLineageReads(db)
  recordSessionChange(sessionId)
  db.exec('BEGIN IMMEDIATE')
  try {
    const rows = rowsForLineage(db, sessionId)
    const provisional = rows.at(-1)
    if (!provisional || provisional.provider_session_id !== null) {
      throw new Error(`Session ${sessionId} has no provisional target`)
    }
    db.prepare('DELETE FROM session_lineage_members WHERE session_id = ? AND position = ?')
      .run(sessionId, provisional.position)
    const previous = rows.at(-2)
    if (rows.length === 2) {
      db.prepare('DELETE FROM session_lineage_members WHERE session_id = ?').run(sessionId)
    } else if (previous) {
      db.prepare(`
        UPDATE session_lineage_members
        SET ended_at = NULL, updated_at = ?
        WHERE session_id = ? AND position = ?
      `).run(now, sessionId, previous.position)
    }
    const resolution = resolutionFromRows(rowsForLineage(db, sessionId))
    db.exec('COMMIT')
    return resolution
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Bind a restored thread before its Claude transcript can be indexed. */
export function ensureImportedSessionLineage(
  input: { sessionId: string; provider: AgentId; threadId: string; cwd: string },
  db: DatabaseSync = getDb(),
): SessionLineageResolution {
  const bound = resolveSessionLineage(input.provider, input.threadId, db)
  if (bound) {
    if (bound.sessionId !== input.sessionId) throw new Error(`Thread ${input.threadId} belongs to another session`)
    return bound
  }
  const current = resolveSessionLineageById(input.sessionId, db)
  if (!current) return registerSessionLineage({ sessionId: input.sessionId, provider: input.provider, providerSessionId: input.threadId, cwd: input.cwd }, db)
  if (current.active.providerSessionId === null) {
    return completeSessionHandoff(input.sessionId, input.provider, input.threadId, input.cwd, db)
  }
  forgetLineageReads(db)
  recordSessionChange(input.sessionId)
  db.exec('BEGIN IMMEDIATE')
  try {
    const rows = rowsForLineage(db, input.sessionId)
    const last = rows.at(-1)
    if (!last) throw new Error(`Session ${input.sessionId} lineage vanished`)
    const now = Date.now()
    db.prepare(`UPDATE session_lineage_members SET ended_at = ?, updated_at = ? WHERE session_id = ? AND position = ?`)
      .run(now, now, input.sessionId, last.position)
    db.prepare(`INSERT INTO session_lineage_members(session_id, position, provider, provider_session_id, cwd, started_at, ended_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`).run(input.sessionId, last.position + 1, input.provider, input.threadId, input.cwd, now, now)
    const result = resolutionFromRows(rowsForLineage(db, input.sessionId))
    if (!result) throw new Error(`Failed to import lineage for ${input.sessionId}`)
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
