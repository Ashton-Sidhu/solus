import { matchesNotificationQuery } from '@solus/client-core/notifications/presentation'
import { createHash } from 'node:crypto'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import {
  asksForPerson,
  NOTIFICATION_COUNT_CAP,
  NOTIFICATION_EVENTS_KEPT,
  NOTIFICATION_PAGE_MAX,
  NOTIFICATION_KINDS,
  NOTIFICATION_TEXT_MAX,
  NOTIFICATION_TITLE_MAX,
  notificationEventsRequestSchema,
  notificationFactsSchema,
  notificationListRequestSchema,
  notificationSetDoneSchema,
  notificationSetReadSchema,
  notificationSubjectSchema,
  solusNotificationSchema,
  subjectEventSchema,
  subjectKey,
  type NotificationContent,
  type NotificationCount,
  type NotificationEvents,
  type NotificationEventsRequest,
  type NotificationFacts,
  type NotificationKind,
  type NotificationListRequest,
  type NotificationPage,
  type NotificationPeriod,
  type NotificationSetDone,
  type NotificationSetRead,
  type NotificationStateResult,
  type NotificationView,
  type SolusNotification,
  type SubjectEvent,
} from '@solus/contracts/notifications'
import { mentionsAsText } from '@solus/contracts/mentions'
import { ulid } from '@solus/contracts/ulid'
import { userKey, type Attribution } from '@solus/contracts/user'
import { afterDatabaseCommit, getDatabase, type Db } from '../../db/database'
import { isAnyOrganization, recordScopeOf } from '../../admission/principal'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { visibleTo } from '../../admission/access'
import { personalResourceState } from '../personal-state/schema'
import { session } from '../sessions/schema'
import { attributionJson, hostAttribution, parseStoredAttribution } from '../stored-attribution'
import { notifications } from './schema'



export type NotificationInput = NotificationContent & {
  organizationId: string
  eventId: string
  recipients: readonly string[]
  title: string
  text?: string | null
  by: Attribution
  createdAt?: number
}

export interface NotificationsChangedEvent {
  organizationId: string
  recipientKey: string
  added: string[]
}

type ChangedListener = (change: NotificationsChangedEvent) => void
const listeners = new Set<ChangedListener>()

export function onNotificationsChanged(listener: ChangedListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function announce(changes: readonly NotificationsChangedEvent[]): void {
  if (changes.length === 0) return
  void afterDatabaseCommit(async () => {
    for (const change of changes) for (const listener of listeners) listener(change)
  })
}

export function announceNotifications(organizationId: string, recipientKeys: Iterable<string>): void {
  announce([...new Set(recipientKeys)].map((recipientKey) => ({ organizationId, recipientKey, added: [] })))
}

export async function announceSubject(organizationIds: readonly string[], key: string, db: Db = getDatabase()): Promise<void> {
  const rows = z.array(z.object({ organization_id: z.string(), user_id: z.string() })).parse(await db.all(sql`
    SELECT DISTINCT organization_id, user_id FROM ${notifications} WHERE organization_id IN ${inList(organizationIds)} AND subject_key = ${key}
  `))
  announce(rows.map((row) => ({ organizationId: row.organization_id, recipientKey: row.user_id, added: [] })))
}

function personKeyOf(by: Attribution): string | null {
  if (by.kind === 'user') return userKey(by.user.id)
  if ((by.kind === 'agent' || by.kind === 'automation') && by.for) return userKey(by.for.id)
  return null
}

function plainText(text: string | null | undefined, max: number): string | null {
  const trimmed = text && mentionsAsText(text).trim()
  if (!trimmed) return null
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed
}

export async function notify(tx: Db, input: NotificationInput): Promise<void> {
  const facts = notificationFactsSchema.parse(input.facts)
  const subject = notificationSubjectSchema.parse(input.subject)
  const key = subjectKey(subject)
  const title = plainText(input.title, NOTIFICATION_TITLE_MAX) ?? ''
  const text = plainText(input.text, NOTIFICATION_TEXT_MAX)
  const actor = NOTIFICATION_KINDS[facts.kind].actorCanReceive ? null : personKeyOf(input.by)
  const createdAt = input.createdAt ?? Date.now()
  const changes: NotificationsChangedEvent[] = []
  for (const recipientKey of new Set(input.recipients)) {
    if (!recipientKey || recipientKey === actor) continue
    const id = ulid(createdAt)
    const inserted = await tx.run(sql`
      INSERT INTO ${notifications} (id, organization_id, user_id, subject_key, subject, title, event_id, kind, facts, by, text, asks, created_at)
      VALUES (
        ${id}, ${input.organizationId}, ${recipientKey}, ${key}, ${JSON.stringify(subject)}, ${title}, ${input.eventId},
        ${facts.kind}, ${JSON.stringify(facts)}, ${attributionJson(input.by)}, ${text}, ${asksForPerson(facts) ? sql`TRUE` : sql`FALSE`}, ${createdAt}
      )
      ON CONFLICT (organization_id, user_id, event_id) DO NOTHING
    `)
    if (inserted.changes === 0) continue
    const pruned = await pruneEvents(tx, input.organizationId, recipientKey, key)
    if (!pruned.has(id)) changes.push({ organizationId: input.organizationId, recipientKey, added: [id] })
  }
  announce(changes)
}

async function pruneEvents(tx: Db, organizationId: string, recipientKey: string, key: string): Promise<Set<string>> {
  const thread = sql`organization_id = ${organizationId} AND user_id = ${recipientKey} AND subject_key = ${key}`
  const rows = z.array(z.object({ id: z.string() })).parse(await tx.all(sql`
    DELETE FROM ${notifications}
    WHERE ${thread} AND id NOT IN (
      SELECT id FROM ${notifications} WHERE ${thread} ORDER BY created_at DESC, id DESC LIMIT ${NOTIFICATION_EVENTS_KEPT}
    )
    RETURNING id
  `))
  return new Set(rows.map((row) => row.id))
}

export async function hasOpenEvent(db: Db, organizationId: string, recipientKey: string, eventId: string): Promise<boolean> {
  const rows = await db.all(sql`
    SELECT 1 FROM ${notifications} WHERE organization_id = ${organizationId} AND user_id = ${recipientKey} AND event_id = ${eventId} AND resolved_at IS NULL LIMIT 1
  `)
  return rows.length > 0
}

interface ResolveScope {
  recipients?: readonly string[]
  eventIds?: readonly string[]
  kinds?: readonly NotificationKind[]
  until?: number
}

export async function resolve(tx: Db, organizationId: string, key: string, { recipients, eventIds, kinds, until }: ResolveScope = {}): Promise<void> {
  if (recipients?.length === 0 || eventIds?.length === 0 || kinds?.length === 0) return
  const people = recipients ? sql`AND user_id IN ${inList(recipients)}` : sql``
  const events = eventIds ? sql`AND event_id IN ${inList(eventIds)}` : sql``
  const ofKinds = kinds ? sql`AND kind IN ${inList(kinds)}` : sql``
  const before = until === undefined ? sql`` : sql`AND created_at <= ${until}`
  const rows = z.array(z.object({ user_id: z.string() })).parse(await tx.all(sql`
    UPDATE ${notifications} SET resolved_at = ${Date.now()}
    WHERE organization_id = ${organizationId} AND subject_key = ${key} AND asks AND resolved_at IS NULL ${people} ${events} ${ofKinds} ${before}
    RETURNING user_id
  `))
  announceNotifications(organizationId, rows.map((row) => row.user_id))
}

const openAskRowSchema = z.object({
  organization_id: z.string(),
  event_id: z.string(),
  subject: z.string().transform((value) => notificationSubjectSchema.parse(JSON.parse(value))),
  facts: z.string().transform((value) => notificationFactsSchema.parse(JSON.parse(value))),
})

export interface OpenSessionAsk {
  organizationId: string
  sessionId: string
  eventId: string
  requestId?: string
  facts: NotificationFacts
}

export async function openSessionAsks(db: Db, session?: { sessionId: string; organizationIds?: readonly string[] }): Promise<OpenSessionAsk[]> {
  const home = session?.organizationIds ? sql`organization_id IN ${inList(session.organizationIds)} AND ` : sql``
  const asked = session ? sql`${home}subject_key = ${subjectKey({ kind: 'session', sessionId: session.sessionId })}` : sql`subject_key LIKE 'session:%'`
  const rows = z.array(z.unknown()).parse(await db.all(sql`
    SELECT organization_id, event_id, subject, facts FROM ${notifications} WHERE ${asked} AND asks AND resolved_at IS NULL
  `))
  return rows.flatMap((row): OpenSessionAsk[] => {
    const ask = openAskRowSchema.safeParse(row).data
    if (ask?.subject.kind !== 'session') return []
    const { sessionId, requestId } = ask.subject
    return [{ organizationId: ask.organization_id, sessionId, eventId: ask.event_id, requestId, facts: ask.facts }]
  })
}

export interface NotificationReader {
  actor: Actor
  mayOpen?: (event: SubjectEvent) => Promise<boolean>
}

const eventRowSchema = z.object({
  id: z.string(),
  subject: z.string(),
  facts: z.string(),
  by: z.string(),
  text: z.string().nullable(),
  created_at: z.coerce.number(),
  resolved_at: z.coerce.number().nullable(),
})
type EventRow = z.infer<typeof eventRowSchema>

const headRowSchema = eventRowSchema.extend({
  organization_id: z.string(),
  subject_key: z.string(),
  title: z.string(),
  read_at: z.coerce.number().nullable(),
  done_at: z.coerce.number().nullable(),
  event_count: z.coerce.number(),
  ask_id: z.string().nullable(),
})
type HeadRow = z.infer<typeof headRowSchema>

const EVENT_COLUMNS = sql.raw('n.id, n.subject, n.facts, n.by, n.text, n.created_at, n.resolved_at')

function visibleRows(reader: NotificationReader): SQL {
  return visibleTo(reader.actor, 'notification', { id: sql`n.id`, organization: sql`n.organization_id`, owner: sql`n.user_id` })
}

const SAME_SUBJECT = sql.raw('other.organization_id = n.organization_id AND other.user_id = n.user_id AND other.subject_key = n.subject_key')
const IS_HEAD = sql`NOT EXISTS (
  SELECT 1 FROM ${notifications} AS other WHERE ${SAME_SUBJECT} AND (other.created_at, other.id) > (n.created_at, n.id)
)`
const OPEN_ASK = sql.raw('other.asks AND other.resolved_at IS NULL')
const NEEDS_YOU = sql`EXISTS (SELECT 1 FROM ${notifications} AS other WHERE ${SAME_SUBJECT} AND ${OPEN_ASK})`

const SESSION_KEY_PREFIX = subjectKey({ kind: 'session', sessionId: '' })
const SESSION_ID = sql`substr(n.subject_key, ${sql.raw(String(SESSION_KEY_PREFIX.length + 1))})`
const IN_INBOX = sql`n.done_at IS NULL AND NOT (n.subject_key LIKE ${sql.raw(`'${SESSION_KEY_PREFIX}%'`)} AND (
  n.kind NOT IN ('session.shared', 'session.unshared') OR
  EXISTS (
    SELECT 1 FROM ${session} AS completed
    WHERE completed.session_id = ${SESSION_ID} AND completed.settled_at IS NOT NULL
      AND n.created_at <= completed.settled_at
  ) OR EXISTS (
    SELECT 1 FROM ${personalResourceState} AS put_away
    WHERE put_away.resource_kind = 'session' AND put_away.resource_id = ${SESSION_ID} AND put_away.created_by = n.user_id
      AND (n.created_at <= put_away.settled_at OR n.created_at <= put_away.archived_at)
  )
))`

function headsWhere(reader: NotificationReader, where: SQL, limit: number): SQL {
  return sql`
    SELECT ${EVENT_COLUMNS}, n.organization_id, n.subject_key, n.title, n.read_at, n.done_at,
      (SELECT COUNT(*) FROM ${notifications} AS other WHERE ${SAME_SUBJECT}) AS event_count,
      (SELECT other.id FROM ${notifications} AS other WHERE ${SAME_SUBJECT} AND ${OPEN_ASK}
        ORDER BY other.created_at DESC, other.id DESC LIMIT 1) AS ask_id
    FROM ${notifications} AS n
    WHERE ${visibleRows(reader)} AND ${IS_HEAD} AND ${where}
    ORDER BY n.created_at DESC, n.id DESC
    LIMIT ${limit}
  `
}

function eventOf(row: EventRow): SubjectEvent | null {
  try {
    const parsed = subjectEventSchema.safeParse({
      id: row.id,
      subject: JSON.parse(row.subject),
      facts: JSON.parse(row.facts),
      by: parseStoredAttribution(row.by) ?? hostAttribution(),
      text: row.text,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
    })
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function notificationOf(row: HeadRow, ask: SubjectEvent | null): SolusNotification | null {
  const head = eventOf(row)
  if (!head) return null
  const parsed = solusNotificationSchema.safeParse({
    id: row.id,
    organizationId: row.organization_id,
    subjectKey: row.subject_key,
    title: row.title,
    head,
    eventCount: row.event_count,
    ask,
    readAt: row.read_at,
    doneAt: row.done_at,
  })
  return parsed.success ? parsed.data : null
}

function inList(values: readonly string[]): SQL {
  return sql`(${sql.join(values.map((value) => sql`${value}`), sql`, `)})`
}

function viewClause(view: NotificationView, kinds: readonly NotificationKind[] | undefined): SQL {
  const inView = view === 'done'
    ? sql`n.done_at IS NOT NULL`
    : view === 'needs_you' ? sql`${IN_INBOX} AND ${NEEDS_YOU}` : sql`${IN_INBOX} AND NOT ${NEEDS_YOU}`
  if (!kinds) return inView
  return sql`${inView} AND EXISTS (SELECT 1 FROM ${notifications} AS other WHERE ${SAME_SUBJECT} AND other.kind IN ${inList(kinds)})`
}

function scopeKey(reader: NotificationReader): string {
  const scope = recordScopeOf(reader.actor.principal)
  return isAnyOrganization(scope) ? '*' : `org:${scope}`
}

function binding(reader: NotificationReader, { view, kinds, query, unreadOnly, since }: NotificationListRequest): string {
  const parts = [ownerKeyOf(reader.actor) ?? '', scopeKey(reader), JSON.stringify([view, [...(kinds ?? [])].sort(), query, unreadOnly, since])]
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

async function allowedOnly<T>(reader: NotificationReader, items: readonly T[], eventIn: (item: T) => SubjectEvent): Promise<T[]> {
  if (!reader.mayOpen) return [...items]
  const allowed = await Promise.all(items.map((item) => reader.mayOpen!(eventIn(item))))
  return items.filter((_, index) => allowed[index])
}

async function earlierAsks(reader: NotificationReader, rows: readonly HeadRow[], db: Db): Promise<Map<string, SubjectEvent>> {
  const ids = rows.flatMap((row) => row.ask_id && row.ask_id !== row.id ? [row.ask_id] : [])
  if (!ids.length) return new Map()
  const asks = z.array(eventRowSchema).parse(await db.all(sql`SELECT ${EVENT_COLUMNS} FROM ${notifications} AS n WHERE n.id IN ${inList(ids)}`))
  const events = asks.map(eventOf).filter((event): event is SubjectEvent => event !== null)
  return new Map((await allowedOnly(reader, events, (event) => event)).map((event) => [event.id, event]))
}

async function visible(reader: NotificationReader, rows: readonly HeadRow[], db: Db): Promise<SolusNotification[]> {
  const asks = await earlierAsks(reader, rows, db)
  const parsed = rows.map((row) => {
    if (!row.ask_id) return notificationOf(row, null)
    return notificationOf(row, row.ask_id === row.id ? eventOf(row) : asks.get(row.ask_id) ?? null)
  }).filter((item): item is SolusNotification => item !== null)
  return allowedOnly(reader, parsed, (item) => item.head)
}

async function newestVisible(reader: NotificationReader, where: SQL, wanted: number, after: { at: number; id: string } | null, db: Db, query?: string): Promise<SolusNotification[]> {
  const items: SolusNotification[] = []
  let from = after
  let exhausted = false
  while (items.length < wanted && !exhausted) {
    const older = from ? sql`${where} AND (n.created_at, n.id) < (${from.at}, ${from.id})` : where
    const rows = z.array(headRowSchema).parse(await db.all(headsWhere(reader, older, wanted)))
    exhausted = rows.length < wanted
    const last = rows.at(-1)
    if (last) from = { at: last.created_at, id: last.id }
    const allowed = await visible(reader, rows, db)
    items.push(...(query ? allowed.filter(item => matchesNotificationQuery(item, query)) : allowed))
  }
  return items.slice(0, wanted)
}

// Count only authorized subjects, including when a shared work has since been revoked.
// Seed each period independently so opening Older never walks through today's pages.
async function timelinePage(reader: NotificationReader, request: NotificationListRequest, starts: number[], where: SQL, db: Db): Promise<NotificationPage> {
  const items: SolusNotification[] = []
  const periods: NotificationPeriod[] = starts.map(start => ({ start, total: 0, unread: 0, cursor: null }))
  const size = Math.max(1, Math.floor((request.limit ?? NOTIFICATION_PAGE_MAX) / starts.length))
  let after: { at: number; id: string } | null = null
  let index = 0
  let taken = 0
  for (;;) {
    const batch = await newestVisible(reader, where, NOTIFICATION_PAGE_MAX, after, db, request.query)
    for (const item of batch) {
      while (index + 1 < starts.length && item.head.createdAt < starts[index]) {
        index++
        taken = 0
      }
      const period = periods[index]
      period.total++
      if (item.readAt === null) period.unread++
      else if (request.unreadOnly && request.keepOpen !== item.id) continue
      if (taken < size) {
        items.push(item)
        taken++
      } else if (!period.cursor) {
        const tail = items[items.length - 1]
        const b = binding(reader, { ...request, since: period.start })
        period.cursor = encodeCursor({ b, at: tail.head.createdAt, id: tail.id })
      }
    }
    if (batch.length < NOTIFICATION_PAGE_MAX) break
    const tail = batch[batch.length - 1]
    after = { at: tail.head.createdAt, id: tail.id }
  }
  return { items, periods, cursor: null }
}

export async function listNotifications(reader: NotificationReader, input: NotificationListRequest, db: Db = getDatabase()): Promise<NotificationPage> {
  const request = notificationListRequestSchema.parse(input)
  const bound = binding(reader, request)
  let inView = viewClause(request.view, request.kinds)
  if (request.periods) {
    if (request.cursor || request.since !== undefined || request.limit < request.periods.length) throw new NotificationCursorError()
    return timelinePage(reader, request, request.periods, inView, db)
  }
  if (request.since !== undefined) inView = sql`${inView} AND n.created_at >= ${request.since}`
  if (request.unreadOnly) inView = sql`${inView} AND (n.read_at IS NULL OR n.id = ${request.keepOpen ?? null})`
  const after = request.cursor ? decodeCursor(request.cursor) : null
  if (after && after.b !== bound) throw new NotificationCursorError()
  const items = await newestVisible(reader, inView, request.limit + 1, after, db, request.query)
  const page = items.slice(0, request.limit)
  const tail = page.at(-1)
  return {
    items: page,
    cursor: items.length > request.limit && tail ? encodeCursor({ b: bound, at: tail.head.createdAt, id: tail.id }) : null,
  }
}

export async function countNotifications(reader: NotificationReader, db: Db = getDatabase()): Promise<NotificationCount> {
  const count = async (where: SQL) => (await newestVisible(reader, where, NOTIFICATION_COUNT_CAP, null, db)).length
  return {
    needsYou: await count(viewClause('needs_you', undefined)),
    unread: await count(sql`${IN_INBOX} AND n.read_at IS NULL`),
  }
}

export async function readNotification(reader: NotificationReader, id: string, db: Db = getDatabase()): Promise<SolusNotification | null> {
  const row = headRowSchema.optional().parse(await db.get(headsWhere(reader, sql`(n.organization_id, n.user_id, n.subject_key) = (
    SELECT organization_id, user_id, subject_key FROM ${notifications} WHERE id = ${id}
  )`, 1)))
  if (!row) return null
  return (await visible(reader, [row], db))[0] ?? null
}

export async function readNotificationEvent(reader: NotificationReader, id: string, db: Db = getDatabase()): Promise<{ organizationId: string; event: SubjectEvent } | null> {
  const row = eventRowSchema.extend({ organization_id: z.string() }).optional().parse(await db.get(sql`
    SELECT ${EVENT_COLUMNS}, n.organization_id FROM ${notifications} AS n WHERE ${visibleRows(reader)} AND n.id = ${id}
  `))
  const event = row && eventOf(row)
  if (!event || (await allowedOnly(reader, [event], (item) => item)).length === 0) return null
  return { organizationId: row.organization_id, event }
}

export async function listNotificationEvents(reader: NotificationReader, input: NotificationEventsRequest, db: Db = getDatabase()): Promise<NotificationEvents | null> {
  const { id } = notificationEventsRequestSchema.parse(input)
  const head = await readNotification(reader, id, db)
  if (!head) return null
  const rows = z.array(eventRowSchema).parse(await db.all(sql`
    SELECT ${EVENT_COLUMNS} FROM ${notifications} AS n
    WHERE ${visibleRows(reader)} AND n.organization_id = ${head.organizationId} AND n.subject_key = ${head.subjectKey}
    ORDER BY n.created_at DESC, n.id DESC
    LIMIT ${NOTIFICATION_EVENTS_KEPT}
  `))
  const events = rows.map(eventOf).filter((event): event is SubjectEvent => event !== null)
  return { notification: head, events: await allowedOnly(reader, events, (event) => event) }
}


export async function setNotificationRead(reader: NotificationReader, input: NotificationSetRead, db: Db = getDatabase()): Promise<NotificationStateResult> {
  const request = notificationSetReadSchema.parse(input)
  if ('automationRunId' in request) {
    const found = z.object({ id: z.string() }).nullish().parse(await db.get(sql`
      SELECT n.id FROM ${notifications} AS n WHERE ${visibleRows(reader)}
        AND n.event_id = ${'automation.finished:' + request.automationRunId} AND n.kind = 'automation.finished'
        AND n.read_at IS NULL AND ${IS_HEAD}
    `))
    if (!found) return { ok: false, reason: 'not_found' }
    return setState(reader, found.id, sql`read_at = COALESCE(read_at, ${Date.now()})`, db)
  }
  return setState(reader, request.id, request.read ? sql`read_at = COALESCE(read_at, ${Date.now()})` : sql`read_at = NULL`, db)
}

export function setNotificationDone(reader: NotificationReader, input: NotificationSetDone, db: Db = getDatabase()): Promise<NotificationStateResult> {
  const request = notificationSetDoneSchema.parse(input)
  return setState(reader, request.id, request.done ? sql`done_at = COALESCE(done_at, ${Date.now()})` : sql`done_at = NULL`, db)
}

async function setState(reader: NotificationReader, id: string, assignment: SQL, db: Db): Promise<NotificationStateResult> {
  const recipientKey = ownerKeyOf(reader.actor)
  if (!recipientKey) return { ok: false, reason: 'not_found' }
  return db.transaction(async (tx) => {
    const current = await readNotification(reader, id, tx)
    if (!current) return { ok: false, reason: 'not_found' }
    await tx.run(sql`
      UPDATE ${notifications} SET ${assignment}
      WHERE organization_id = ${current.organizationId} AND user_id = ${recipientKey} AND subject_key = ${current.subjectKey}
        AND (created_at, id) <= (SELECT created_at, id FROM ${notifications} WHERE id = ${id})
    `)
    const updated = await readNotification(reader, id, tx)
    if (!updated) return { ok: false, reason: 'not_found' }
    announceNotifications(updated.organizationId, [recipientKey])
    return { ok: true, notification: updated }
  })
}
