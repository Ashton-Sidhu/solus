import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { activityKindSchema, type Activity, type ActivityKind, type ActivitySubject } from '@solus/contracts/activity'
import type { SessionHistoryPage, WireSessionLoadMessage } from '@solus/contracts/session-history'
import { ulid } from '@solus/contracts/ulid'
import { userKey, type Attribution, type UserId } from '@solus/contracts/user'
import { getDatabase, type Db } from '../../db/database'
import type { RecordScope } from '../../admission/principal'
import { scopeClause } from '../scope'
import { actingPersonKey, attributionJson, hostAttribution, parseStoredAttribution } from '../stored-attribution'
import { activity as activityTable } from './schema'


const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
let lastActivityAt = -1
let lastActivityId = ''

function nextId(id: string): string {
  for (let index = id.length - 1; index >= 0; index--) {
    const digit = CROCKFORD.indexOf(id[index])
    if (digit < CROCKFORD.length - 1) return id.slice(0, index) + CROCKFORD[digit + 1] + '0'.repeat(id.length - index - 1)
  }
  return id
}

function activityId(at: number): string {
  const id = at === lastActivityAt ? nextId(lastActivityId) : ulid(at)
  lastActivityAt = at
  lastActivityId = id
  return id
}

export function newActivity<Kind extends ActivityKind>(subject: ActivitySubject, by: Attribution, kind: Kind, at = Date.now()): Pick<Activity, 'id' | 'subject' | 'at' | 'by' | 'turnId'> & Kind {
  return { ...kind, id: activityId(at), subject, at, by }
}

export async function appendActivity(organizationId: string, activity: Activity, db: Db = getDatabase()): Promise<void> {
  await insertActivity(organizationId, activity, db, sql``)
}

export async function storeMirroredActivity(organizationId: string, activity: Activity, db: Db = getDatabase()): Promise<void> {
  await insertActivity(organizationId, activity, db, sql`
    ON CONFLICT (id) DO UPDATE SET subject_id = excluded.subject_id
    WHERE ${activityTable}.organization_id = excluded.organization_id AND ${activityTable}.subject_kind = excluded.subject_kind
  `)
}

async function insertActivity(organizationId: string, activity: Activity, db: Db, onConflict: SQL): Promise<void> {
  const { id, subject, at, by, turnId, ...kind } = activity
  const target = targetUserOf(kind)
  await db.run(sql`
    INSERT INTO ${activityTable} (id, organization_id, subject_kind, subject_id, at, turn_id, kind, by_kind, created_by, user_id, by, data)
    VALUES (
      ${id}, ${organizationId}, ${subject.kind}, ${subject.id}, ${at}, ${turnId ?? null}, ${kind.kind},
      ${by.kind}, ${await actingPersonKey(by, db)}, ${target ? userKey(target) : null},
      ${attributionJson(by)}, ${JSON.stringify(kind)}
    )
    ${onConflict}
  `)
}

function targetUserOf(kind: ActivityKind): UserId | null {
  if (kind.kind === 'mentioned') return kind.userId
  if (kind.kind === 'shared') return kind.userId ?? null
  return null
}

export type ActivityUserQuery = { userId: UserId; since: number } | { targetUserId: UserId; since: number }

export interface ActivityWindow {
  from?: number
  until?: number
}

export interface ActivityReadOptions {
  limit?: number
  kind?: ActivityKind['kind']
  window?: ActivityWindow
  visible?: SQL
  db?: Db
}

export function activityFor(scope: RecordScope, subject: ActivitySubject, options?: ActivityReadOptions): Promise<Activity[]>
export function activityFor(scope: RecordScope, query: ActivityUserQuery, options?: { limit?: number; db?: Db }): Promise<Activity[]>
export async function activityFor(
  scope: RecordScope,
  target: ActivitySubject | ActivityUserQuery,
  options: ActivityReadOptions = {},
): Promise<Activity[]> {
  const where = 'userId' in target
    ? sql`created_by = ${userKey(target.userId)} AND at >= ${target.since}`
    : 'targetUserId' in target
      ? sql`user_id = ${userKey(target.targetUserId)} AND at >= ${target.since}`
      : sql`subject_kind = ${target.kind} AND subject_id = ${target.id}`
  const filters = [
    ...(options.kind ? [sql`kind = ${options.kind}`] : []),
    ...(options.visible ? [options.visible] : []),
    ...(options.window?.from !== undefined && Number.isFinite(options.window.from) ? [sql`at >= ${options.window.from}`] : []),
    ...(options.window?.until !== undefined && Number.isFinite(options.window.until) ? [sql`at < ${options.window.until}`] : []),
  ]
  const limit = options.limit ? sql`LIMIT ${options.limit}` : sql``
  const rows = z.array(activityRowSchema).parse(await (options.db ?? getDatabase()).all(sql`
    SELECT id, subject_kind, subject_id, at, turn_id, by, data FROM ${activityTable}
    WHERE ${sql.join([where, scopeClause(scope), ...filters], sql` AND `)}
    ORDER BY at DESC, id DESC
    ${limit}
  `))
  const activity: Activity[] = []
  for (let index = rows.length - 1; index >= 0; index--) {
    const read = activityFromRow(rows[index])
    if (read) activity.push(read)
  }
  return activity
}

export async function deleteActivityFor(subject: ActivitySubject, db: Db = getDatabase()): Promise<void> {
  await db.run(sql`DELETE FROM ${activityTable} WHERE subject_kind = ${subject.kind} AND subject_id = ${subject.id}`)
}

export async function sessionForkActivity(scope: RecordScope, sessionId: string, sourceIds: readonly string[]): Promise<Extract<Activity, { kind: 'forked' }>[]> {
  const db = getDatabase()
  const where = sql`${scopeClause(scope)} AND subject_kind = 'session' AND kind = 'forked'`
  const source = db.engine === 'postgres'
    ? sql`data::jsonb->>'sourceSessionId'`
    : sql`json_extract(data, '$.sourceSessionId')`
  const ids = sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)
  const rows = await db.all(sql`
    SELECT * FROM (
      SELECT id, subject_kind, subject_id, at, turn_id, by, data FROM ${activityTable}
      WHERE ${where} AND subject_id = ${sessionId}
      ORDER BY at DESC, id DESC LIMIT 1
    ) origin
    UNION ALL
    SELECT * FROM (
      SELECT id, subject_kind, subject_id, at, turn_id, by, data FROM ${activityTable}
      WHERE ${where} AND ${source} IN (${ids}) AND subject_id <> ${sessionId}
      ORDER BY at DESC, id DESC LIMIT 32
    ) forks
  `)
  return activityRowSchema.array().parse(rows).flatMap((row) => {
    const entry = activityFromRow(row)
    return entry?.kind === 'forked' ? [entry] : []
  })
}

const activityRowSchema = z.object({
  id: z.string(),
  subject_kind: z.enum(['session', 'issue', 'work']),
  subject_id: z.string(),
  at: z.coerce.number(),
  turn_id: z.string().nullable(),
  by: z.string(),
  data: z.string(),
})

function activityFromRow(row: z.infer<typeof activityRowSchema>): Activity | null {
  let data: unknown
  try {
    data = JSON.parse(row.data)
  } catch {
    return null
  }
  const kind = activityKindSchema.safeParse(data)
  if (!kind.success) return null
  const read: Activity = {
    ...kind.data,
    id: row.id,
    subject: { kind: row.subject_kind, id: row.subject_id },
    at: row.at,
    by: parseStoredAttribution(row.by) ?? hostAttribution(),
  }
  if (row.turn_id) read.turnId = row.turn_id
  return read
}

export const LINEAGE_SWITCH_ID_PREFIX = 'handoff:'

export function mergeSessionActivity(messages: WireSessionLoadMessage[], allActivity: Activity[]): WireSessionLoadMessage[] {
  const activity = allActivity.filter((entry) => entry.kind !== 'prompt_sent')
  if (!activity.length) return messages
  const recordedSwitches = new Map<string, Extract<Activity, { kind: 'agent_switched' }>>()
  for (const entry of activity) {
    if (entry.kind === 'agent_switched') recordedSwitches.set(`${entry.at}:${entry.provider}`, entry)
  }
  const merged: WireSessionLoadMessage[] = []
  let next = 0
  for (const message of messages) {
    while (next < activity.length && activity[next].at < message.timestamp) merged.push(activityMessage(activity[next++]))
    const rebuilt = message.activity?.kind === 'agent_switched' && message.activity.id.startsWith(LINEAGE_SWITCH_ID_PREFIX) ? message.activity : null
    const recorded = rebuilt ? recordedSwitches.get(`${rebuilt.at}:${rebuilt.provider}`) : undefined
    if (rebuilt && recorded) {
      recorded.model ??= rebuilt.model
      recorded.fromModel ??= rebuilt.fromModel
      continue
    }
    merged.push(message)
  }
  while (next < activity.length) merged.push(activityMessage(activity[next++]))
  return merged
}

export function historyWindow(history: WireSessionLoadMessage[], isCut: boolean): ActivityWindow {
  return isCut && history.length ? { from: history[0].timestamp } : {}
}

export function mergeWindowActivity(history: WireSessionLoadMessage[], activity: Activity[], isCut: boolean): WireSessionLoadMessage[] {
  const from = historyWindow(history, isCut).from ?? -Infinity
  return mergeSessionActivity(history, activity.filter((entry) => entry.at >= from))
}

const activityPageCursorSchema = z.object({ before: z.string(), at: z.number() })

export interface ActivityPageCursor {
  before?: string
  at: number
}

export function readActivityPageCursor(before: string | undefined): ActivityPageCursor {
  if (before === undefined) return { at: Infinity }
  return activityPageCursorSchema.parse(JSON.parse(before))
}

export function pageWindow(page: SessionHistoryPage, newerPageAt: number): ActivityWindow {
  const window: ActivityWindow = {}
  if (page.before !== null && page.messages.length) window.from = page.messages[0].timestamp
  if (Number.isFinite(newerPageAt)) window.until = newerPageAt
  return window
}

export function mergePageActivity(page: SessionHistoryPage, activity: Activity[], newerPageAt: number): SessionHistoryPage {
  const from = pageWindow(page, newerPageAt).from ?? -Infinity
  return {
    messages: mergeSessionActivity(page.messages, activity.filter((entry) => entry.at >= from && entry.at < newerPageAt)),
    before: page.before === null ? null : JSON.stringify({ before: page.before, at: Number.isFinite(from) ? from : 0 }),
  }
}

function activityMessage(activity: Activity): WireSessionLoadMessage {
  return { messageId: `activity:${activity.id}`, role: 'system', content: '', activity, timestamp: activity.at }
}
