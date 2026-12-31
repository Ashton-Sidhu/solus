import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { SessionExecution } from '@solus/contracts/session-execution'
import type { WorkspaceSessionListAction } from '@solus/contracts/solus-api'
import type { RecordScope } from '../../admission/principal'
import { readSessionExecution, readSessionExecutions } from './session-executions'
import { EMPTY_SESSION_VIEW, type SessionReadState, type SessionView } from '@solus/contracts/session-state'
import { storedExecutionPreferencesSchema, type ExecutionPreferences } from '@solus/contracts/settings'
import { afterDatabaseCommit, getDatabase } from '../../db/database'
import { personalResourceState } from '../personal-state/schema'
import { session } from './schema'
import { ensureSessionRow } from './session-identity'
import { organizationOfSession } from './session-records'
import { changeSessionStates } from './session-lifecycle'
import { stateFromColumns, viewFromColumns, type SessionStateColumns, type SessionViewColumns } from './session-state-columns'

const viewRowSchema = z.object({
  active_order_key: z.string().nullable(),
  pin_order_key: z.string().nullable(),
  view_settled_at: z.number().nullable(),
  archived_at: z.number().nullable(),
  snoozed_until: z.number().nullable(),
  snooze_note: z.string().nullable(),
  viewed_at: z.number().nullable(),
  read_revision: z.number(),
})

export interface SessionViewChange {
  isChild?: boolean
  sessionId: string
  personKey: string
  organizationId: string
  view: SessionView
}

type ViewListener = (change: SessionViewChange, action?: WorkspaceSessionListAction['action']) => void
const viewListeners = new Set<ViewListener>()

export function onSessionViewChanged(listener: ViewListener): () => void {
  viewListeners.add(listener)
  return () => viewListeners.delete(listener)
}

export interface SessionReadStateChange {
  sessionId: string
  personKey: string
  organizationId: string
  viewedAt: number | null
}

type ReadStateListener = (change: SessionReadStateChange) => void
const readStateListeners = new Set<ReadStateListener>()

export function onSessionReadStateChanged(listener: ReadStateListener): () => void {
  readStateListeners.add(listener)
  return () => readStateListeners.delete(listener)
}

/** A prompt makes the session active for all, and puts it back in the list of the person who sent it. */
export async function recordSessionPrompt(sessionId: string, personKey: string | null, options: { followsEndedPullRequest?: boolean } = {}): Promise<void> {
  await changeSessionStates([sessionId], { kind: 'prompt', ...options })
  if (personKey) await new SessionViewer(sessionId, personKey).returnToList()
}

export async function replicateSessionView(home: { sessionId: string; organizationId: string; personKey: string }, view: SessionView | null): Promise<void> {
  const { sessionId, organizationId, personKey } = home
  const shown = view ?? EMPTY_SESSION_VIEW
  await getDatabase().run(sql`
    INSERT INTO ${personalResourceState} (organization_id, resource_kind, resource_id, created_by, settled_at, archived_at, snoozed_until, snooze_note, viewed_at, pin_order_key, active_order_key)
    VALUES (${organizationId}, 'session', ${sessionId}, ${personKey}, ${shown.settledAt}, ${shown.archivedAt}, ${shown.snoozedUntil}, ${shown.snoozeNote}, ${shown.viewedAt ?? null}, ${shown.pinOrderKey ?? null}, ${shown.activeOrderKey ?? null})
    ON CONFLICT (organization_id, resource_kind, resource_id, created_by) DO UPDATE SET
      settled_at = excluded.settled_at, archived_at = excluded.archived_at, snoozed_until = excluded.snoozed_until, snooze_note = excluded.snooze_note,
      read_revision = ${personalResourceState}.read_revision + CASE WHEN ${personalResourceState}.viewed_at IS DISTINCT FROM excluded.viewed_at THEN 1 ELSE 0 END,
      viewed_at = excluded.viewed_at, pin_order_key = excluded.pin_order_key, active_order_key = excluded.active_order_key
  `)
}

function personRow(sessionId: string, personKey: string): SQL {
  return sql`resource_kind = 'session' AND resource_id = ${sessionId} AND created_by = ${personKey}`
}

export function unreadResult(execution: SessionExecution | null | undefined, viewedAt: number | undefined): SessionReadState['unread'] {
  const turn = execution?.lastTurn
  const pending = turn && !execution.current && turn.outcome !== 'interrupted' && turn.endedAt > (viewedAt ?? 0)
  if (pending && turn.outcome !== 'completed') return 'failed'
  if (viewedAt === 0) return 'marked'
  return pending ? 'finished' : null
}

export function sessionViewFor(view: SessionView | null | undefined, execution: SessionExecution | null | undefined): SessionView {
  const unread = unreadResult(execution, view?.viewedAt)
  return {
    ...(view ?? EMPTY_SESSION_VIEW),
    readState: { unread, turnId: execution?.lastTurn?.runId ?? null, revision: (execution?.revision ?? 0) + (view?.readState?.revision ?? 0) },
  }
}

export interface SessionViewTarget {
  sessionId: string
  organizationId: string
  canEdit: boolean
}

function listWrite(input: WorkspaceSessionListAction) {
  switch (input.action) {
    case 'complete':
      return { columns: sql`settled_at`, values: sql`${Date.now()}`, update: sql`settled_at = excluded.settled_at WHERE personal_resource_state.settled_at IS NULL` }
    case 'archive':
      return { columns: sql`archived_at`, values: sql`${Date.now()}`, update: sql`archived_at = excluded.archived_at, pinned_at = NULL WHERE personal_resource_state.archived_at IS NULL` }
    case 'snooze': {
      const until = input.snoozedUntil ? Date.parse(input.snoozedUntil) : null
      const note = until === null ? null : input.snoozeNote?.trim() || null
      return { columns: sql`snoozed_until, snooze_note`, values: sql`${until}, ${note}`, update: sql`snoozed_until = excluded.snoozed_until, snooze_note = excluded.snooze_note` }
    }
    case 'orderActive':
    case 'orderPinned': {
      const column = input.action === 'orderActive' ? sql`active_order_key` : sql`pin_order_key`
      const keys = new Map(input.sessionIds.map((id, index) => [id, input.orderKeys![index]]))
      return { columns: column, keys, update: sql`${column} = excluded.${column}` }
    }
    case 'restore':
      return { clear: sql`archived_at = NULL, pinned_at = NULL`, when: sql`archived_at IS NOT NULL` }
    case 'reopen':
      return { clear: sql`settled_at = NULL`, when: sql`settled_at IS NOT NULL` }
  }
}

export async function changeSessionViews(
  personKey: string,
  targets: SessionViewTarget[],
  scope: RecordScope,
  input: WorkspaceSessionListAction,
) {
  if (!targets.length) return []
  const db = getDatabase()
  const ids = targets.map(target => target.sessionId)
  const listed = sql.join(ids.map(id => sql`${id}`), sql`, `)
  if (input.action === 'reopen') await changeSessionStates(targets.filter(target => target.canEdit).map(target => target.sessionId), { kind: 'reopen' })
  const write = listWrite(input)
  const changed = await db.all<{ resource_id: string }>(write.clear ? sql`
    UPDATE ${personalResourceState} SET ${write.clear}
    WHERE resource_kind = 'session' AND created_by = ${personKey} AND ${write.when}
      AND (organization_id, resource_id) IN (VALUES ${sql.join(targets.map(target => sql`(${target.organizationId}, ${target.sessionId})`), sql`, `)})
    RETURNING resource_id
  ` : sql`
    INSERT INTO ${personalResourceState} (organization_id, resource_kind, resource_id, created_by, ${write.columns})
    VALUES ${sql.join(targets.map(target => sql`(${target.organizationId}, 'session', ${target.sessionId}, ${personKey}, ${write.keys ? write.keys.get(target.sessionId) : write.values})`), sql`, `)}
    ON CONFLICT (organization_id, resource_kind, resource_id, created_by) DO UPDATE SET ${write.update}
    RETURNING resource_id
  `)
  const rows = await db.all<SessionViewColumns & SessionStateColumns & { session_id: string; organization_id: string; parent_session_id: string | null }>(sql`
    SELECT session_records.session_id, session_records.organization_id, parent_session_id, session_records.settled_at,
      settled_by, auto_settle_disabled_at, v.settled_at AS view_settled_at, v.archived_at, v.snoozed_until, v.snooze_note,
      v.viewed_at, v.read_revision, v.pin_order_key, v.active_order_key
    FROM ${session} LEFT JOIN ${personalResourceState} AS v ON v.resource_kind = 'session' AND v.resource_id = session_records.session_id
      AND v.organization_id = session_records.organization_id AND v.created_by = ${personKey}
    WHERE session_records.session_id IN (${listed})
  `)
  const executions = await readSessionExecutions(scope, ids)
  const changedIds = new Set(changed.map(row => row.resource_id))
  const results = rows.map(row => ({
    sessionId: row.session_id, personKey, organizationId: row.organization_id, isChild: row.parent_session_id !== null,
    state: stateFromColumns(row), view: sessionViewFor(viewFromColumns(row), executions.get(row.session_id)?.execution),
  }))
  await afterDatabaseCommit(async () => {
    for (const change of results) {
      if (changedIds.has(change.sessionId)) for (const listener of viewListeners) listener(change, input.action)
    }
  })
  return results
}

export class SessionViewer {
  constructor(readonly sessionId: string, readonly personKey: string) {}

  async view(execution?: SessionExecution | null): Promise<SessionView> {
    const row = viewRowSchema.nullish().parse(await getDatabase().get(sql`
      SELECT settled_at AS view_settled_at, archived_at, snoozed_until, snooze_note, viewed_at, read_revision, pin_order_key, active_order_key FROM ${personalResourceState}
      WHERE ${personRow(this.sessionId, this.personKey)}
    `))
    const saved = execution === undefined ? await readSessionExecution(await organizationOfSession(this.sessionId), this.sessionId, '') : execution
    return sessionViewFor(row && viewFromColumns(row), saved)
  }

  async settle(at = Date.now()): Promise<boolean> {
    return this.write(sql`settled_at = ${at}`, sql`settled_at IS NULL`, { settled_at: at }, 'complete')
  }

  async unsettle(): Promise<boolean> {
    return this.write(sql`settled_at = NULL`, sql`settled_at IS NOT NULL`)
  }

  async archive(at = Date.now()): Promise<boolean> {
    return this.write(sql`archived_at = ${at}, pinned_at = NULL`, sql`archived_at IS NULL`, { archived_at: at }, 'archive')
  }

  async unarchive(): Promise<boolean> {
    return this.write(sql`archived_at = NULL, pinned_at = NULL`, sql`archived_at IS NOT NULL`)
  }

  async snooze(until: number | null, note = ''): Promise<void> {
    const snoozeNote = until === null ? null : note.trim() || null
    await this.write(sql`snoozed_until = ${until}, snooze_note = ${snoozeNote}`, undefined, { snoozed_until: until, snooze_note: snoozeNote }, 'snooze')
  }

  async returnToList(): Promise<void> {
    await this.write(
      sql`settled_at = NULL, archived_at = NULL, snoozed_until = NULL, snooze_note = NULL,
        pinned_at = CASE WHEN archived_at IS NULL THEN pinned_at ELSE NULL END`,
      sql`(settled_at IS NOT NULL OR archived_at IS NOT NULL OR snoozed_until IS NOT NULL)`,
      {},
    )
  }

  async reorder(section: 'active' | 'pinned', key: string): Promise<void> {
    if (section === 'active') await this.write(sql`active_order_key = ${key}`, undefined, { active_order_key: key })
    else await this.write(sql`pin_order_key = ${key}`, undefined, { pin_order_key: key })
  }

  private async write(
    set: SQL, when: SQL | undefined,
    insert?: { active_order_key?: string; pin_order_key?: string; settled_at?: number | null; archived_at?: number | null; snoozed_until?: number | null; snooze_note?: string | null },
    action?: WorkspaceSessionListAction['action'],
  ): Promise<boolean> {
    const organizationId = await organizationOfSession(this.sessionId)
    const database = getDatabase()
    let changed = false
    if (insert) {
      changed = (await database.run(sql`
        INSERT INTO ${personalResourceState} (organization_id, resource_kind, resource_id, created_by, settled_at, archived_at, snoozed_until, snooze_note, pin_order_key, active_order_key)
        VALUES (${organizationId}, 'session', ${this.sessionId}, ${this.personKey}, ${insert.settled_at ?? null}, ${insert.archived_at ?? null}, ${insert.snoozed_until ?? null}, ${insert.snooze_note ?? null}, ${insert.pin_order_key ?? null}, ${insert.active_order_key ?? null})
        ON CONFLICT (organization_id, resource_kind, resource_id, created_by) DO NOTHING
      `)).changes > 0
    }
    if (!changed) {
      changed = (await database.run(sql`
        UPDATE ${personalResourceState} SET ${set}
        WHERE ${personRow(this.sessionId, this.personKey)}${when ? sql` AND ${when}` : sql``}
      `)).changes > 0
    }
    if (changed) {
      const change: SessionViewChange = { sessionId: this.sessionId, personKey: this.personKey, organizationId, view: await this.view() }
      await afterDatabaseCommit(async () => {
        for (const listener of viewListeners) listener(change, action)
      })
    }
    return changed
  }
}

export async function recordSessionExecutionPreferences(sessionId: string, preferences: ExecutionPreferences | undefined): Promise<void> {
  if (preferences) await ensureSessionRow(sessionId)
  await getDatabase().run(sql`
    UPDATE ${session} SET execution_preferences = ${preferences ? JSON.stringify(preferences) : null}
    WHERE session_id = ${sessionId}
  `)
}

export async function sessionExecutionPreferences(sessionId: string): Promise<ExecutionPreferences | undefined> {
  const row = z.object({ execution_preferences: z.string().nullable() }).nullish().parse(await getDatabase().get(sql`
    SELECT execution_preferences FROM ${session} WHERE session_id = ${sessionId}
  `))
  if (!row?.execution_preferences) return undefined
  const parsed = storedExecutionPreferencesSchema.safeParse(JSON.parse(row.execution_preferences))
  return parsed.success ? parsed.data : undefined
}

async function readViewedAt(sessionId: string, personKey: string): Promise<number | null> {
  const row = z.object({ viewed_at: z.number().nullable() }).nullish().parse(await getDatabase().get(sql`
    SELECT viewed_at FROM ${personalResourceState} WHERE ${personRow(sessionId, personKey)}
  `))
  return row?.viewed_at ?? null
}

async function writeViewedAt(sessionId: string, personKey: string, viewedAt: number | null): Promise<boolean> {
  const organizationId = await organizationOfSession(sessionId)
  const result = await getDatabase().run(sql`
    INSERT INTO ${personalResourceState} (organization_id, resource_kind, resource_id, created_by, viewed_at, read_revision)
    VALUES (${organizationId}, 'session', ${sessionId}, ${personKey}, ${viewedAt ?? 0}, 1)
    ON CONFLICT (organization_id, resource_kind, resource_id, created_by) DO UPDATE SET viewed_at = excluded.viewed_at, read_revision = ${personalResourceState}.read_revision + 1
    WHERE excluded.viewed_at = 0 OR ${personalResourceState}.viewed_at IS NULL
      OR ${personalResourceState}.viewed_at < excluded.viewed_at
  `)
  if (!result.changes) return false
  const change: SessionReadStateChange = { sessionId, personKey, organizationId, viewedAt }
  for (const listener of readStateListeners) listener(change)
  return true
}

export async function markSessionViewed(sessionId: string, personKey: string, at: number): Promise<number> {
  const bounded = Math.min(at, Date.now())
  if (await writeViewedAt(sessionId, personKey, bounded)) return bounded
  return await readViewedAt(sessionId, personKey) ?? bounded
}

export async function markSessionUnread(sessionId: string, personKey: string): Promise<void> {
  await writeViewedAt(sessionId, personKey, null)
}

export async function viewedAtFor(personKey: string, sessionIds: readonly string[]): Promise<Map<string, number>> {
  if (!sessionIds.length) return new Map()
  const rows = z.object({ resource_id: z.string(), viewed_at: z.number() }).array().parse(await getDatabase().all(sql`
    SELECT resource_id, viewed_at FROM ${personalResourceState}
    WHERE created_by = ${personKey} AND resource_kind = 'session' AND viewed_at IS NOT NULL
      AND resource_id IN (${sql.join(sessionIds.map((sessionId) => sql`${sessionId}`), sql`, `)})
  `))
  return new Map(rows.map((row) => [row.resource_id, row.viewed_at]))
}
