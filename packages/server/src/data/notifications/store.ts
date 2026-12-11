import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import {
  hubNotificationSchema,
  NOTIFICATION_COUNT_CAP,
  notificationFactsSchema,
  notificationListRequestSchema,
  notificationResourceSchema,
  notificationSetArchivedSchema,
  notificationSetReadSchema,
  notificationSummarySchema,
  OTHER_PERSON_KINDS,
  type HubNotification,
  type NotificationCount,
  type NotificationFacts,
  type NotificationFilter,
  type NotificationListRequest,
  type NotificationPage,
  type NotificationResource,
  type NotificationSetArchived,
  type NotificationSetRead,
  type NotificationStateResult,
  type NotificationSummary,
} from '@solus/contracts/notification-hub'
import { ulid } from '@solus/contracts/ulid'
import { userKey, type Attribution } from '@solus/contracts/user'
import { afterDatabaseCommit, getDatabase, type Db } from '../../db/database'
import { isAnyOrganization, recordScopeOf } from '../../admission/principal'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { visibleTo } from '../../admission/access'
import { attributionJson, hostAttribution, parseStoredAttribution } from '../stored-attribution'
import { notifications } from './schema'



export interface NotificationInput {
  organizationId: string
  eventId: string
  recipients: readonly string[]
  facts: NotificationFacts
  resource: NotificationResource
  by: Attribution
  summary: NotificationSummary
  activityId?: string
  createdAt?: number
}

export interface NotificationsChangedEvent {
  organizationId: string
  recipientKey: string
}

type ChangedListener = (change: NotificationsChangedEvent) => void
const listeners = new Set<ChangedListener>()

export function onNotificationsChanged(listener: ChangedListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function announceNotifications(organizationId: string, recipientKeys: Iterable<string>): void {
  const changes = [...new Set(recipientKeys)].map((recipientKey) => ({ organizationId, recipientKey }))
  if (changes.length === 0) return
  void afterDatabaseCommit(async () => {
    for (const change of changes) for (const listener of listeners) listener(change)
  })
}

function personKeyOf(by: Attribution): string | null {
  if (by.kind === 'user') return userKey(by.user.id)
  if ((by.kind === 'agent' || by.kind === 'automation') && by.for) return userKey(by.for.id)
  return null
}

function resourceKeyOf(resource: NotificationResource): string {
  switch (resource.kind) {
    case 'work': return `work:${resource.workId}`
    case 'issue': return `issue:${resource.issueId}`
    case 'session': return `session:${resource.sessionId}`
    case 'pr': return `pr:${prKey(resource.pr)}`
    case 'automation': return `automation:${resource.automationId}`
    case 'review_job': return `review_job:${resource.job}:${prKey(resource.pr)}`
    case 'app': return `app:${resource.appId}`
  }
}

function prKey(pr: { host: string; owner: string; repo: string; number: number }): string {
  return `${pr.host}/${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase()
}

interface NotificationRow {
  id: string
  organization_id: string
  user_id: string
  event_id: string
  activity_id: string | null
  kind: string
  resource_key: string
  facts: string
  resource: string
  by: string
  summary: string
  created_at: number
}

function rowsFor(input: NotificationInput): NotificationRow[] {
  const facts = notificationFactsSchema.parse(input.facts)
  const resource = notificationResourceSchema.parse(input.resource)
  const summary = notificationSummarySchema.parse(input.summary)
  const actor = personKeyOf(input.by)
  const createdAt = input.createdAt ?? Date.now()
  const rows: NotificationRow[] = []
  for (const recipientKey of new Set(input.recipients)) {
    if (!recipientKey) continue
    if (OTHER_PERSON_KINDS.has(facts.kind) && recipientKey === actor) continue
    rows.push({
      id: ulid(createdAt), organization_id: input.organizationId, user_id: recipientKey, event_id: input.eventId,
      activity_id: input.activityId ?? null, kind: facts.kind, resource_key: resourceKeyOf(resource),
      facts: JSON.stringify(facts), resource: JSON.stringify(resource), by: attributionJson(input.by),
      summary: JSON.stringify(summary), created_at: createdAt,
    })
  }
  return rows
}

export async function recordNotification(tx: Db, input: NotificationInput): Promise<string[]> {
  const created: NotificationRow[] = []
  for (const row of rowsFor(input)) {
    const inserted = await tx.run(sql`
      INSERT INTO ${notifications} (id, organization_id, user_id, event_id, activity_id, kind, resource_key, facts, resource, by, summary, created_at)
      VALUES (
        ${row.id}, ${row.organization_id}, ${row.user_id}, ${row.event_id}, ${row.activity_id}, ${row.kind},
        ${row.resource_key}, ${row.facts}, ${row.resource}, ${row.by}, ${row.summary}, ${row.created_at}
      )
      ON CONFLICT (organization_id, user_id, event_id) DO NOTHING
    `)
    if (inserted.changes > 0) created.push(row)
  }
  announceNotifications(input.organizationId, created.map((row) => row.user_id))
  return created.map((row) => row.id)
}

export function recordNotificationSync(sqlite: DatabaseSync, input: NotificationInput): string[] {
  const statement = sqlite.prepare(`
    INSERT INTO notifications (id, organization_id, user_id, event_id, activity_id, kind, resource_key, facts, resource, by, summary, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (organization_id, user_id, event_id) DO NOTHING
  `)
  const recipients: string[] = []
  for (const row of rowsFor(input)) {
    const result = statement.run(row.id, row.organization_id, row.user_id, row.event_id, row.activity_id, row.kind,
      row.resource_key, row.facts, row.resource, row.by, row.summary, row.created_at)
    if (Number(result.changes) > 0) recipients.push(row.user_id)
  }
  return recipients
}

export async function removeNotificationsFor(tx: Db, organizationId: string, resource: NotificationResource): Promise<void> {
  await removeWhere(tx, organizationId, sql`resource_key = ${resourceKeyOf(resource)}`)
}

async function removeWhere(tx: Db, organizationId: string, where: SQL): Promise<void> {
  const recipients = z.array(z.object({ user_id: z.string() })).parse(await tx.all(sql`
    DELETE FROM ${notifications} WHERE organization_id = ${organizationId} AND ${where} RETURNING user_id
  `))
  announceNotifications(organizationId, recipients.map((row) => row.user_id))
}


export interface NotificationReader {
  actor: Actor
  mayOpen?: (notification: HubNotification) => Promise<boolean>
}

function visibleRows(reader: NotificationReader): SQL {
  return visibleTo(reader.actor, 'notification', { id: sql`id`, organization: sql`organization_id`, owner: sql`user_id` })
}

const rowSchema = z.object({
  id: z.string(),
  organization_id: z.string(),
  event_id: z.string(),
  activity_id: z.string().nullable(),
  facts: z.string(),
  resource: z.string(),
  by: z.string(),
  summary: z.string(),
  created_at: z.coerce.number(),
  read_at: z.coerce.number().nullable(),
  archived_at: z.coerce.number().nullable(),
})
type Row = z.infer<typeof rowSchema>

const COLUMNS = sql.raw('id, organization_id, event_id, activity_id, facts, resource, by, summary, created_at, read_at, archived_at')

function fromRow(row: Row): HubNotification | null {
  try {
    const candidate = {
      id: row.id,
      eventId: row.event_id,
      activityId: row.activity_id ?? undefined,
      organizationId: row.organization_id,
      facts: JSON.parse(row.facts),
      resource: JSON.parse(row.resource),
      by: parseStoredAttribution(row.by) ?? hostAttribution(),
      createdAt: row.created_at,
      summary: JSON.parse(row.summary),
      readAt: row.read_at,
      archivedAt: row.archived_at,
    }
    if (candidate.activityId === undefined) delete candidate.activityId
    const parsed = hubNotificationSchema.safeParse(candidate)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function inList(values: readonly string[]): SQL {
  return sql`(${sql.join(values.map((value) => sql`${value}`), sql`, `)})`
}

function viewClause(filter: NotificationFilter): SQL {
  const view = filter.view === 'unread'
    ? sql`read_at IS NULL AND archived_at IS NULL`
    : filter.view === 'archived' ? sql`archived_at IS NOT NULL` : sql`archived_at IS NULL`
  return filter.kinds?.length ? sql`${view} AND kind IN ${inList(filter.kinds)}` : view
}

function scopeKey(reader: NotificationReader): string {
  const scope = recordScopeOf(reader.actor.principal)
  return isAnyOrganization(scope) ? '*' : `org:${scope}`
}

function binding(reader: NotificationReader, filter: NotificationFilter): string {
  const parts = [ownerKeyOf(reader.actor) ?? '', scopeKey(reader), JSON.stringify([filter.view, [...(filter.kinds ?? [])].sort()])]
  return createHash('sha256').update(parts.join('\n')).digest('base64url').slice(0, 22)
}

export class NotificationCursorError extends Error {
  constructor() {
    super('This notification cursor belongs to another reader or filter.')
  }
}

const pageCursorSchema = z.object({ b: z.string(), at: z.number(), id: z.string() })

function encodeCursor(value: z.infer<typeof pageCursorSchema>): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function decodeCursor(cursor: string): z.infer<typeof pageCursorSchema> {
  try {
    return pageCursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')))
  } catch {
    throw new NotificationCursorError()
  }
}

async function visible(reader: NotificationReader, rows: readonly Row[]): Promise<HubNotification[]> {
  const parsed = rows.map(fromRow).filter((item): item is HubNotification => item !== null)
  if (!reader.mayOpen) return parsed
  const allowed = await Promise.all(parsed.map((item) => reader.mayOpen!(item)))
  return parsed.filter((_, index) => allowed[index])
}

async function newestVisible(reader: NotificationReader, where: SQL, wanted: number, after: { at: number; id: string } | null, db: Db): Promise<HubNotification[]> {
  const items: HubNotification[] = []
  let from = after
  let exhausted = false
  while (items.length < wanted && !exhausted) {
    const rows = z.array(rowSchema).parse(await db.all(sql`
      SELECT ${COLUMNS} FROM ${notifications}
      WHERE ${visibleRows(reader)} AND ${where}
        ${from ? sql`AND (created_at < ${from.at} OR (created_at = ${from.at} AND id < ${from.id}))` : sql``}
      ORDER BY created_at DESC, id DESC
      LIMIT ${wanted}
    `))
    exhausted = rows.length < wanted
    const last = rows.at(-1)
    if (last) from = { at: last.created_at, id: last.id }
    items.push(...await visible(reader, rows))
  }
  return items
}

export async function listNotifications(reader: NotificationReader, input: NotificationListRequest, db: Db = getDatabase()): Promise<NotificationPage> {
  const request = notificationListRequestSchema.parse(input)
  const bound = binding(reader, request.filter)
  const after = request.cursor ? decodeCursor(request.cursor) : null
  if (after && after.b !== bound) throw new NotificationCursorError()
  const items = await newestVisible(reader, viewClause(request.filter), request.limit + 1, after, db)
  const page = items.slice(0, request.limit)
  const tail = page.at(-1)
  return {
    items: page,
    cursor: items.length > request.limit && tail ? encodeCursor({ b: bound, at: tail.createdAt, id: tail.id }) : null,
  }
}

export async function countNotifications(reader: NotificationReader, db: Db = getDatabase()): Promise<NotificationCount> {
  const counted = await newestVisible(reader, sql`read_at IS NULL AND archived_at IS NULL`, NOTIFICATION_COUNT_CAP + 1, null, db)
  return { unread: Math.min(counted.length, NOTIFICATION_COUNT_CAP), isCapped: counted.length > NOTIFICATION_COUNT_CAP }
}

export async function getNotification(reader: NotificationReader, id: string, db: Db = getDatabase()): Promise<HubNotification | null> {
  const row = rowSchema.optional().parse(await db.get(sql`
    SELECT ${COLUMNS} FROM ${notifications} WHERE id = ${id} AND ${visibleRows(reader)}
  `))
  if (!row) return null
  return (await visible(reader, [row]))[0] ?? null
}


export function setNotificationRead(reader: NotificationReader, input: NotificationSetRead, db: Db = getDatabase()): Promise<NotificationStateResult> {
  const request = notificationSetReadSchema.parse(input)
  return setState(reader, request.id, request.read ? sql`read_at = COALESCE(read_at, ${Date.now()})` : sql`read_at = NULL`, db)
}

export function setNotificationArchived(reader: NotificationReader, input: NotificationSetArchived, db: Db = getDatabase()): Promise<NotificationStateResult> {
  const request = notificationSetArchivedSchema.parse(input)
  return setState(reader, request.id, request.archived ? sql`archived_at = COALESCE(archived_at, ${Date.now()})` : sql`archived_at = NULL`, db)
}

async function setState(reader: NotificationReader, id: string, assignment: SQL, db: Db): Promise<NotificationStateResult> {
  return db.transaction(async (tx) => {
    const current = await getNotification(reader, id, tx)
    if (!current) return { ok: false, reason: 'not_found' }
    await tx.run(sql`UPDATE ${notifications} SET ${assignment} WHERE id = ${id} AND ${visibleRows(reader)}`)
    const updated = await getNotification(reader, id, tx)
    if (!updated) return { ok: false, reason: 'not_found' }
    const recipientKey = ownerKeyOf(reader.actor)
    if (recipientKey) announceNotifications(updated.organizationId, [recipientKey])
    return { ok: true, notification: updated }
  })
}
