import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { SessionExecution } from '@solus/contracts/session-execution'
import type { WorkspaceSessionListAction } from '@solus/contracts/solus-api'
import type { RecordScope } from '../../admission/principal'
import { readSessionExecution, readSessionExecutions } from './session-executions'
import { EMPTY_SESSION_VIEW, UNSETTLED_SESSION_STATE, type SessionReadState, type SessionSettledBy, type SessionState, type SessionView } from '@solus/contracts/session-state'
import { storedExecutionPreferencesSchema, type ExecutionPreferences } from '@solus/contracts/settings'
import { afterDatabaseCommit, getDatabase } from '../../db/database'
import { personalResourceState } from '../personal-state/schema'
import { resourceLinks } from '../links/schema'
import { OBSERVATION_JOIN } from '../links/pull-request-observations'
import { session } from './schema'
import { ensureSessionRow, machineSessionHome } from './session-identity'
import { organizationOfSession } from './session-records'
import { isDeliveringPullRequestMergeWake, stopSessionPullRequestWatches } from './pull-request-watches'
import { stateFromColumns, viewFromColumns, type SessionStateColumns, type SessionViewColumns } from './session-state-columns'


const rowSchema = z.object({
  session_id: z.string(),
  settled_at: z.number().nullable(),
  auto_settle_disabled_at: z.number().nullable(),
  settled_by: z.enum(['person', 'pull-request', 'issue', 'idle']).nullable(),
  active_since: z.number().nullable(),
})
type Row = z.infer<typeof rowSchema>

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

type ChangeListener = (sessionId: string, state: SessionState, justSettled?: boolean) => void
const listeners = new Set<ChangeListener>()

export function onSessionStateChanged(listener: ChangeListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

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

const COLUMNS = sql`session_id, auto_settle_disabled_at, settled_at, settled_by, active_since`

export class SessionShelf {
  constructor(readonly sessionId: string) {}

  async state(): Promise<SessionState> {
    const row = await this.row()
    return (row && stateFromColumns(row)) ?? UNSETTLED_SESSION_STATE
  }

  async settle(by: Exclude<SessionSettledBy, 'person'>, at = Date.now()): Promise<SessionState | null> {
    if (isDeliveringPullRequestMergeWake(this.sessionId)) return null
    const home = machineSessionHome()
    const row = rowSchema.nullish().parse(await getDatabase().get(sql`
      INSERT INTO ${session} (session_id, organization_id, created_by, created_at, settled_at, settled_by)
      VALUES (${this.sessionId}, ${home.organizationId}, ${home.ownerKey}, ${at}, ${at}, ${by})
      ON CONFLICT(session_id) DO UPDATE SET settled_at = excluded.settled_at, settled_by = excluded.settled_by
      WHERE session_records.settled_at IS NULL AND session_records.auto_settle_disabled_at IS NULL
        AND (${by} <> 'pull-request' OR NOT EXISTS (
          SELECT 1 FROM ${resourceLinks} ${OBSERVATION_JOIN}
          WHERE resource_links.source_id = session_records.session_id
            AND resource_links.source_kind = 'session' AND resource_links.watch_id IS NOT NULL AND o.state = 'merged'
        ))
      RETURNING ${COLUMNS}
    `))
    const state = row && stateFromColumns(row)
    if (!state) return null
    await stopSessionPullRequestWatches(this.sessionId)
    await afterDatabaseCommit(async () => {
      for (const listener of listeners) listener(this.sessionId, state, true)
    })
    return state
  }

  async unsettle(at = Date.now()): Promise<boolean> {
    const changed = await this.update(sql`settled_at = NULL, settled_by = NULL, active_since = ${at}`, sql`settled_at IS NOT NULL`)
    if (changed) await this.announce()
    return changed
  }

  async reopenFromTask(at = Date.now()): Promise<boolean> {
    const changed = await this.update(sql`settled_at = NULL, settled_by = NULL, active_since = ${at}`, sql`settled_by = 'issue'`)
    if (changed) await this.announce()
    return changed
  }

  async recordPrompt(personKey: string | null, at = Date.now(), preservesSettlement = false): Promise<void> {
    const before = await this.row()
    if (!before) await ensureSessionRow(this.sessionId)
    await this.update(preservesSettlement
      ? sql`settled_at = NULL, settled_by = NULL`
      : sql`active_since = ${at}, settled_at = NULL, settled_by = NULL`)
    if (before?.settled_at != null) await this.announce()
    if (personKey) await new SessionViewer(this.sessionId, personKey).returnToList()
  }

  async setAutoSettle(enabled: boolean): Promise<SessionState> {
    await this.update(sql`auto_settle_disabled_at = ${enabled ? null : Date.now()}`)
    return this.announce()
  }

  private async row(): Promise<Row | null> {
    return rowSchema.nullish().parse(await getDatabase().get(sql`
      SELECT ${COLUMNS} FROM ${session} WHERE session_id = ${this.sessionId}
    `)) ?? null
  }

  private async update(set: SQL, when?: SQL): Promise<boolean> {
    return (await getDatabase().run(sql`
      UPDATE ${session} SET ${set}
      WHERE session_id = ${this.sessionId}${when ? sql` AND ${when}` : sql``}
    `)).changes > 0
  }

  private async announce(): Promise<SessionState> {
    const state = await this.state()
    for (const listener of listeners) listener(this.sessionId, state)
    return state
  }
}

export async function writeReportedSessionState(home: { sessionId: string; organizationId: string; personKey: string }, state: SessionState | null, view: SessionView | null): Promise<void> {
  const { sessionId, organizationId, personKey } = home
  const shown = view ?? EMPTY_SESSION_VIEW
  await getDatabase().run(sql`
    UPDATE ${session} SET settled_at = ${state?.settledAt ?? null}, settled_by = ${state?.settledBy ?? null}, auto_settle_disabled_at = ${state?.autoSettleDisabledAt ?? null}
    WHERE session_id = ${sessionId} AND organization_id = ${organizationId}
  `)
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

async function reopenSharedSessions(targets: SessionViewTarget[]): Promise<void> {
  const ids = targets.filter(target => target.canEdit).map(target => sql`${target.sessionId}`)
  if (!ids.length) return
  const rows = rowSchema.array().parse(await getDatabase().all(sql`
    UPDATE ${session} SET settled_at = NULL, settled_by = NULL, active_since = ${Date.now()}
    WHERE session_id IN (${sql.join(ids, sql`, `)}) AND settled_at IS NOT NULL RETURNING ${COLUMNS}
  `))
  await afterDatabaseCommit(async () => {
    for (const row of rows) {
      const state = stateFromColumns(row) ?? UNSETTLED_SESSION_STATE
      for (const listener of listeners) listener(row.session_id, state)
    }
  })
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
  if (input.action === 'reopen') await reopenSharedSessions(targets)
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
    return this.write(sql`settled_at = ${at}`, sql`settled_at IS NULL`, { settled_at: at })
  }

  async unsettle(): Promise<boolean> {
    return this.write(sql`settled_at = NULL`, sql`settled_at IS NOT NULL`)
  }

  async archive(at = Date.now()): Promise<boolean> {
    return this.write(sql`archived_at = ${at}, pinned_at = NULL`, sql`archived_at IS NULL`, { archived_at: at })
  }

  async unarchive(): Promise<boolean> {
    return this.write(sql`archived_at = NULL, pinned_at = NULL`, sql`archived_at IS NOT NULL`)
  }

  async snooze(until: number | null, note = ''): Promise<void> {
    const snoozeNote = until === null ? null : note.trim() || null
    await this.write(sql`snoozed_until = ${until}, snooze_note = ${snoozeNote}`, undefined, { snoozed_until: until, snooze_note: snoozeNote })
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

  private async write(set: SQL, when: SQL | undefined, insert?: { active_order_key?: string; pin_order_key?: string; settled_at?: number | null; archived_at?: number | null; snoozed_until?: number | null; snooze_note?: string | null }): Promise<boolean> {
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
      const action = insert?.settled_at != null ? 'complete' : insert?.archived_at != null ? 'archive' : undefined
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

export async function settledSessionIds(sessionIds: readonly string[]): Promise<Set<string>> {
  if (!sessionIds.length) return new Set()
  const rows = z.object({ session_id: z.string() }).array().parse(await getDatabase().all(sql`
    SELECT session_id FROM ${session}
    WHERE settled_at IS NOT NULL
      AND session_id IN (${sql.join(sessionIds.map((sessionId) => sql`${sessionId}`), sql`, `)})
  `))
  return new Set(rows.map((row) => row.session_id))
}

const linkedSessionRowSchema = z.object({
  session_id: z.string(),
  open_links: z.coerce.number(),
  ended_at: z.string().nullable(),
  active_since: z.number().nullable(),
})

export async function settleSessionsWithEndedPullRequests(isSessionBusy: (sessionId: string) => boolean): Promise<string[]> {
  const rows = linkedSessionRowSchema.array().parse(await getDatabase().all(sql`
    SELECT resource_links.source_id AS session_id,
      SUM(resource_links.keeps_session) AS open_links,
      MAX(o.updated_at) AS ended_at,
      MAX(session_records.active_since) AS active_since
    FROM ${resourceLinks}
    JOIN ${session} ON session_records.session_id = resource_links.source_id
    ${OBSERVATION_JOIN}
    WHERE resource_links.source_kind = 'session' AND resource_links.target_kind = 'pr' AND resource_links.relation = 'pull-request'
      AND resource_links.status = 'active' AND session_records.settled_at IS NULL
    GROUP BY resource_links.source_id
  `))
  const settled: string[] = []
  for (const row of rows) {
    if (row.open_links > 0 || !row.ended_at || isSessionBusy(row.session_id)) continue
    const endedAt = Date.parse(row.ended_at)
    if (!Number.isFinite(endedAt) || endedAt < (row.active_since ?? 0)) continue
    if (await new SessionShelf(row.session_id).settle('pull-request')) settled.push(row.session_id)
  }
  return settled
}
