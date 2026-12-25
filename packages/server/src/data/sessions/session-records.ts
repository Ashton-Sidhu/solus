import { reasoningEffortSchema } from '@solus/contracts/reasoning-effort'
import { basename } from 'node:path'
import { sql, type SQL } from 'drizzle-orm'
import { announceWorkspaceThread, provisionWorkspaceThread, resolveSessionLineageById, workspaceThreadWasMoved } from './session-lineage'
import { z } from 'zod'
import { placeOfFolder } from '@solus/contracts/chat'
import {
  agentIdSchema,
  encodePathAsFolder,
  type SessionLineageResolution,
  type SessionRecord,
  type SessionRecordDelegation,
  type SessionRecordStatus,
  type SessionRecordUpsert,
} from '@solus/contracts/types'
import { getDatabase, type Db } from '../../db/database'
import { getDb, withTx } from '../../db'
import { isApiMode } from '../../host/api-mode'
import { removeAttachmentFolder } from '../assets/attachment-store'
import { ANY_ORGANIZATION, isAnyOrganization, LOCAL_ORGANIZATION_ID, recordScopeOf, type RecordScope } from '../../admission/principal'
import { visibleTo } from '../../admission/access'
import type { Actor } from '../../admission/actor'
import { scopeClause } from '../scope'
import { SESSION_LIST_IDLE_MS } from '@solus/contracts/session-state'
import { parseStoredStarter } from '@solus/contracts/session-starter'
import { sessionAttachedFolderSchema, type SessionAttachedFolder } from '@solus/contracts/projects'
import { aclEntry } from '../../sharing/schema'
import { shareRoleSchema } from '@solus/contracts/sharing'
import { sessionActionLeafSchema, standingAllows } from '@solus/contracts/permissions'
import type { Activity } from '@solus/contracts/activity'
import { appendActivity, deleteActivityFor } from '../activity/activity'
import { personalResourceState } from '../personal-state/schema'
import { resourceLinks } from '../links/schema'
import { deleteEdgesOf } from '../links/resource-links'
import type { SessionExecution } from '@solus/contracts/session-execution'
import { writeSessionExecution } from './session-executions'
import { session, sessionArtifactCopies, sessionDigests, sessionExecutions } from './schema'
import { machineSessionHome, sessionIdentityOf, type SessionHome } from './session-identity'
import { stateFromColumns, viewFromColumns } from './session-state-columns'
import { sessionTranscripts, sessionTurnDiffs } from './transcript-schema'


const statusSchema = z.enum(['idle', 'running', 'interrupted'])
const publicationSchema = z.enum(['local', 'published'])
const recordRowSchema = z.object({
  session_id: z.string(),
  organization_id: z.string(),
  publication: publicationSchema.catch('local'),
  created_by: z.string(),
  provider: agentIdSchema,
  project_path: z.string(),
  project_remote: z.string().nullable(),
  runner_host_id: z.string().nullable(),
  title: z.string().nullable(),
  custom_title: z.string().nullable(),
  status: statusSchema,
  model: z.string().nullable(),
  reasoning_effort: reasoningEffortSchema.nullable().catch(null),
  parent_session_id: z.string().nullable(),
  root_session_id: z.string().nullable(),
  created_at: z.number(),
  last_activity_at: z.number(),
  size: z.number(),
  cwd: z.string().nullable(),
  slug: z.string().nullable(),
  is_worktree: z.number(),
  branch: z.string().nullable(),
  project_root: z.string().nullable(),
  delegation_exchange_id: z.string().nullable(),
  delegation_depth: z.number().nullable(),
  delegation_created_at: z.number().nullable(),
  place: z.enum(['chat', 'project']).nullable().catch(null),
  started_by: z.string().nullable(),
  codebase_id: z.string().nullable(),
  attached_folders: z.string(),
})

type RecordRow = z.infer<typeof recordRowSchema>

const storedRowSchema = recordRowSchema.extend({
  provider: agentIdSchema.nullable(),
  project_path: z.string().nullable(),
  started_at: z.number().nullable(),
  checkout_moved: z.number(),
})

const RECORD_COLUMN_NAMES = [
  'session_id', 'organization_id', 'publication', 'created_by', 'provider', 'project_path', 'project_remote', 'runner_host_id', 'title', 'custom_title',
  'status', 'model', 'reasoning_effort', 'parent_session_id', 'root_session_id', 'created_at', 'last_activity_at', 'size',
  'cwd', 'slug', 'is_worktree', 'branch', 'project_root', 'delegation_exchange_id', 'delegation_depth', 'delegation_created_at',
  'place', 'started_by', 'codebase_id', 'attached_folders',
]
const RECORD_COLUMNS = sql.raw(RECORD_COLUMN_NAMES.map((name) => `session_records.${name}`).join(', '))
const RECORD_WITH_STATE_COLUMNS = sql.raw([
  ...RECORD_COLUMN_NAMES.map((name) => `session_records.${name}`),
  'session_records.settled_at', 'session_records.settled_by', 'session_records.auto_settle_disabled_at', 'reader_view.active_order_key', 'reader_view.pin_order_key',
  'reader_view.settled_at AS view_settled_at', 'reader_view.archived_at', 'reader_view.snoozed_until', 'reader_view.snooze_note', 'reader_view.viewed_at', 'reader_view.read_revision',
].join(', '))

const STARTED = sql.raw('session_records.started_at IS NOT NULL')

const recordWithStateRowSchema = recordRowSchema.extend({
  settled_at: z.number().nullable(),
  auto_settle_disabled_at: z.number().nullable(),
  settled_by: z.enum(['person', 'pull-request', 'issue', 'idle']).nullable(),
  active_order_key: z.string().nullable(),
  pin_order_key: z.string().nullable(),
  view_settled_at: z.number().nullable(),
  archived_at: z.number().nullable(),
  snoozed_until: z.number().nullable(),
  snooze_note: z.string().nullable(),
  viewed_at: z.number().nullable(),
  read_revision: z.number().nullable(),
  shared_by: z.string().nullable(),
  granted_at: z.coerce.number().nullable(),
  listed: z.coerce.number(),
})

function directShare(reader: SessionPageReader, column: SQL): SQL {
  const { personKey, teamIds = [], now } = reader
  if (!personKey) return sql`NULL`
  const subjects = [sql`(acl.subject_kind = 'user' AND acl.subject_id = ${personKey})`]
  if (teamIds.length) subjects.push(sql`(acl.subject_kind = 'team' AND acl.subject_id IN (${sql.join(teamIds.map((teamId) => sql`${teamId}`), sql`, `)}))`)
  return sql`(SELECT ${column} FROM ${aclEntry} AS acl
    WHERE acl.resource_kind = 'session' AND acl.resource_id = session_records.session_id
      AND (${sql.join(subjects, sql` OR `)}) AND (acl.expires_at IS NULL OR acl.expires_at > ${now})
    ORDER BY COALESCE(acl.granted_at, acl.created_at) DESC LIMIT 1)`
}

const GRANTED_AT = sql`COALESCE(acl.granted_at, acl.created_at)`

const OPEN_PULL_REQUEST = sql.raw('resource_links.keeps_session = 1')

function readerViewJoin(reader: SessionPageReader): SQL {
  return sql`LEFT JOIN ${personalResourceState} AS reader_view
    ON reader_view.resource_kind = 'session' AND reader_view.resource_id = session_records.session_id
    AND reader_view.organization_id = session_records.organization_id AND reader_view.created_by = ${reader.personKey ?? ''}`
}

export function sessionListedClause(reader: SessionPageReader): SQL {
  const { personKey, now } = reader
  const since = now - SESSION_LIST_IDLE_MS
  const grantedAt = directShare(reader, GRANTED_AT)
  const active = sql`(
    session_records.last_activity_at >= ${since}
    OR reader_view.snoozed_until IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM ${resourceLinks}
      WHERE resource_links.source_id = session_records.session_id AND resource_links.organization_id = session_records.organization_id AND ${OPEN_PULL_REQUEST}
    )
  )`
  const owned = isApiMode()
    ? sql`session_records.created_by = ${personKey ?? ''}`
    : sql`(session_records.created_by = ${personKey ?? ''} AND session_records.started_by IS NOT NULL)`
  return sql`((reader_view.archived_at IS NULL
  AND (${owned} OR reader_view.created_by IS NOT NULL)
  AND ${active})
  OR (${grantedAt} > COALESCE(reader_view.archived_at, -1)
  AND (${active} OR ${grantedAt} >= ${since})))`
}

function parseStoredAttachedFolders(stored: string): SessionAttachedFolder[] {
  try {
    return sessionAttachedFolderSchema.array().catch([]).parse(JSON.parse(stored))
  } catch {
    return []
  }
}

function delegationFromRow(row: RecordRow): SessionRecordDelegation | null {
  if (row.delegation_exchange_id === null || row.delegation_depth === null || row.delegation_created_at === null) return null
  return { messageId: row.delegation_exchange_id, depth: row.delegation_depth, createdAt: row.delegation_created_at }
}

function recordFromRow(row: RecordRow): SessionRecord {
  const record: SessionRecord = {
    sessionId: row.session_id,
    organizationId: row.organization_id,
    publication: row.publication,
    ownerKey: row.created_by,
    provider: row.provider,
    projectPath: row.project_path,
    projectRemote: row.project_remote,
    runnerHostId: row.runner_host_id,
    title: row.title,
    customTitle: row.custom_title,
    status: row.status,
    model: row.model,
    reasoningEffort: row.reasoning_effort,
    parentSessionId: row.parent_session_id,
    rootSessionId: row.root_session_id,
    createdAt: row.created_at,
    lastActivityAt: row.last_activity_at,
    size: row.size,
    cwd: row.cwd,
    slug: row.slug,
    isWorktree: row.is_worktree === 1,
    branch: row.branch,
    projectRoot: row.project_root,
    delegation: delegationFromRow(row),
    place: row.place,
    startedBy: parseStoredStarter(row.started_by),
    projectId: row.codebase_id,
    attachedFolders: parseStoredAttachedFolders(row.attached_folders),
  }
  return record
}

async function readRecord(db: Db, scope: RecordScope, sessionId: string): Promise<SessionRecord | null> {
  const row = recordRowSchema.nullish().parse(await db.get(sql`
    SELECT ${RECORD_COLUMNS} FROM ${session}
    WHERE ${scopeClause(scope)} AND session_id = ${sessionId} AND ${STARTED}
  `))
  const record = row ? recordFromRow(row) : null
  remember(record)
  return record
}

export async function getSessionRecord(scope: RecordScope, sessionId: string): Promise<SessionRecord | null> {
  return readRecord(getDatabase(), scope, sessionId)
}

export const SESSION_RECORD_ACCESS_COLUMNS = { id: sql`session_records.session_id`, organization: sql`session_records.organization_id`, owner: sql`session_records.created_by` }

export async function readVisibleSessionRecord(actor: Actor, sessionId: string): Promise<SessionRecord | null> {
  const row = recordRowSchema.nullish().parse(await getDatabase().get(sql`
    SELECT ${RECORD_COLUMNS} FROM ${session}
    WHERE ${scopeClause(recordScopeOf(actor.principal))} AND session_id = ${sessionId} AND ${STARTED}
      AND ${visibleTo(actor, 'session', SESSION_RECORD_ACCESS_COLUMNS, Date.now(), 'read.transcript')}
  `))
  const record = row ? recordFromRow(row) : null
  remember(record)
  return record
}

export async function isSessionHiddenFrom(actor: Actor, sessionId: string): Promise<boolean> {
  return !!await getDatabase().get(sql`
    SELECT session_id FROM ${session}
    WHERE session_id = ${sessionId} AND NOT ${visibleTo(actor, 'session', SESSION_RECORD_ACCESS_COLUMNS, Date.now(), 'read.transcript')}
  `)
}

export function isOrganizationWork<T extends Pick<SessionRecord, 'organizationId' | 'publication'>>(record: T | null | undefined): record is T {
  return !!record && record.organizationId !== LOCAL_ORGANIZATION_ID && record.publication === 'published'
}

export async function sessionIsOrganizationWork(sessionId: string): Promise<boolean> {
  return isOrganizationWork(await sessionIdentityOf(sessionId))
}


export async function sessionIdsLastActiveBetween(from: number, to: number): Promise<string[]> {
  const rows = z.object({ session_id: z.string() }).array().parse(await getDatabase().all(sql`
    SELECT session_id FROM ${session} WHERE last_activity_at >= ${from} AND last_activity_at < ${to}
  `))
  return rows.map(row => row.session_id)
}

export function readVisibleSessionRecords(actor: Actor, sessionIds: readonly string[]): Promise<Map<string, SessionRecord>> {
  return recordsWhere(sql`${scopeClause(recordScopeOf(actor.principal))} AND ${visibleTo(actor, 'session', SESSION_RECORD_ACCESS_COLUMNS, Date.now(), 'read.transcript')}`, sessionIds)
}

const VISIBLE_ID_CHUNK = 500

export async function visibleSessionIds(actor: Actor, sessionIds: readonly string[]): Promise<Set<string>> {
  const visible = new Set<string>()
  for (let start = 0; start < sessionIds.length; start += VISIBLE_ID_CHUNK) {
    const chunk = sessionIds.slice(start, start + VISIBLE_ID_CHUNK)
    const rows = z.object({ session_id: z.string() }).array().parse(await getDatabase().all(sql`
      SELECT session_id FROM ${session}
      WHERE session_id IN (${sql.join(chunk.map((id) => sql`${id}`), sql`, `)})
        AND ${visibleTo(actor, 'session', SESSION_RECORD_ACCESS_COLUMNS, Date.now(), 'read.transcript')}
    `))
    for (const row of rows) visible.add(row.session_id)
  }
  return visible
}

export async function visibleProjectRoots(actor: Actor): Promise<Array<{ projectRoot: string; name: string; count: number }>> {
  const rows = z.object({ project_root: z.string(), sessions: z.coerce.number() }).array().parse(await getDatabase().all(sql`
    SELECT project_root, COUNT(*) AS sessions FROM ${session}
    WHERE project_root IS NOT NULL AND project_root <> '' AND ${STARTED}
      AND ${visibleTo(actor, 'session', SESSION_RECORD_ACCESS_COLUMNS, Date.now(), 'read.transcript')}
    GROUP BY project_root
    ORDER BY MAX(last_activity_at) DESC
  `))
  return rows.map((row) => ({ projectRoot: row.project_root, name: basename(row.project_root), count: row.sessions }))
}

async function recordsWhere(where: SQL, sessionIds: readonly string[]): Promise<Map<string, SessionRecord>> {
  const unique = [...new Set(sessionIds)]
  if (!unique.length) return new Map()
  const rows = recordRowSchema.array().parse(await getDatabase().all(sql`
    SELECT ${RECORD_COLUMNS} FROM ${session}
    WHERE ${where} AND session_id IN (${sql.join(unique.map((id) => sql`${id}`), sql`, `)}) AND ${STARTED}
  `))
  const records = new Map<string, SessionRecord>()
  for (const row of rows) {
    const record = recordFromRow(row)
    remember(record)
    records.set(record.sessionId, record)
  }
  return records
}

export interface SessionPageReader {
  personKey: string | null
  teamIds?: readonly string[]
  now: number
}

export async function readSessionMetadataPage(where: SQL, limit: number, time: 'created_at' | 'last_activity_at' = 'created_at', reader: SessionPageReader = { personKey: null, now: Date.now() }): Promise<SessionRecord[]> {
  return readPage(sql`FROM ${session}`, sql`${where} AND ${STARTED}`, sql`CASE WHEN ${sessionListedClause(reader)} THEN 1 ELSE 0 END`, limit, time, reader)
}

function listCandidates(where: SQL, reader: SessionPageReader): SQL {
  const { personKey, teamIds = [], now } = reader
  const parts = [
    sql`SELECT session_id FROM ${session} WHERE last_activity_at >= ${now - SESSION_LIST_IDLE_MS} AND ${where}`,
    sql`SELECT resource_id AS session_id FROM ${personalResourceState} WHERE created_by = ${personKey ?? ''} AND resource_kind = 'session' AND snoozed_until IS NOT NULL`,
    sql`SELECT source_id AS session_id FROM ${resourceLinks} WHERE ${OPEN_PULL_REQUEST}`,
  ]
  if (personKey) {
    const subjects = [sql`(subject_kind = 'user' AND subject_id = ${personKey})`]
    if (teamIds.length) subjects.push(sql`(subject_kind = 'team' AND subject_id IN (${sql.join(teamIds.map((teamId) => sql`${teamId}`), sql`, `)}))`)
    parts.push(sql`SELECT resource_id FROM ${aclEntry} WHERE resource_kind = 'session' AND (${sql.join(subjects, sql` OR `)})`)
  }
  return sql.join(parts, sql` UNION `)
}

function settledWindowClause(reader: SessionPageReader, settledAfter: number | undefined): SQL {
  if (settledAfter === undefined) return sql`1 = 1`
  const settledAt = sql`COALESCE(reader_view.settled_at, session_records.settled_at)`
  return sql`(${settledAt} IS NULL OR ${settledAt} >= ${settledAfter}
    OR reader_view.snoozed_until IS NOT NULL OR reader_view.pinned_at IS NOT NULL
    OR ${directShare(reader, GRANTED_AT)} IS NOT NULL)`
}

export async function readSessionListPage(where: SQL, limit: number, time: 'created_at' | 'last_activity_at', reader: SessionPageReader, settledAfter?: number): Promise<SessionRecord[]> {
  const order = sql`ORDER BY session_records.${sql.identifier(time)} DESC, session_records.session_id DESC`
  const ids = sql`SELECT session_records.session_id FROM (${listCandidates(where, reader)}) AS list_candidates
    CROSS JOIN ${session}
    ${readerViewJoin(reader)}
    WHERE session_records.session_id = list_candidates.session_id AND ${where} AND ${STARTED} AND ${sessionListedClause(reader)}
      AND ${settledWindowClause(reader, settledAfter)}
    ${order} LIMIT ${limit}`
  return readPage(sql`FROM (${ids}) AS list_page CROSS JOIN ${session}`, sql`session_records.session_id = list_page.session_id`, sql`1`, limit, time, reader)
}

async function readPage(from: SQL, where: SQL, listed: SQL, limit: number, time: 'created_at' | 'last_activity_at', reader: SessionPageReader): Promise<SessionRecord[]> {
  const rows = recordWithStateRowSchema.array().parse(await getDatabase().all(sql`
    SELECT ${RECORD_WITH_STATE_COLUMNS},
      ${directShare(reader, sql`acl.created_by`)} AS shared_by, ${directShare(reader, GRANTED_AT)} AS granted_at,
      ${listed} AS listed
    ${from}
    ${readerViewJoin(reader)}
    WHERE ${where} ORDER BY session_records.${sql.identifier(time)} DESC, session_records.session_id DESC LIMIT ${limit}
  `))
  return rows.map((row) => {
    const record: SessionRecord = { ...recordFromRow(row), state: stateFromColumns(row), view: viewFromColumns(row), listed: row.listed === 1 }
    if (row.shared_by !== null && row.granted_at !== null && row.created_by !== reader.personKey) {
      record.sharedBy = row.shared_by
      record.grantedAt = row.granted_at
    }
    return record
  })
}

const inFlight = new Map<string, Promise<unknown>>()

function serialized<T>(sessionId: string, work: () => Promise<T>): Promise<T> {
  const previous = inFlight.get(sessionId) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(work)
  inFlight.set(sessionId, next)
  void next.catch(() => undefined).finally(() => {
    if (inFlight.get(sessionId) === next) inFlight.delete(sessionId)
  })
  return next
}

type SessionRecordListener = (record: SessionRecord) => void
const changedListeners = new Set<SessionRecordListener>()

export function onSessionRecordChanged(listener: SessionRecordListener): () => void {
  changedListeners.add(listener)
  return () => changedListeners.delete(listener)
}

type SessionDeletedListener = (sessionId: string) => void
const deletedListeners = new Set<SessionDeletedListener>()

export function onSessionRecordDeleted(listener: SessionDeletedListener): () => void {
  deletedListeners.add(listener)
  return () => deletedListeners.delete(listener)
}

function emitChanged(record: SessionRecord | null): void {
  remember(record)
  if (!record || record.runnerHostId !== null) return
  for (const listener of changedListeners) listener(record)
}

export function moveSessionRecord(
  record: SessionRecord, lineage: SessionLineageResolution, cwd: string, projectRoot: string | null,
): Promise<void> {
  return serialized(record.sessionId, async () => {
    const current = resolveSessionLineageById(record.sessionId)
    if ((current?.lineageToken ?? '') !== lineage.lineageToken) throw new Error('The session changed. Open the folder picker again.')
    const database = getDatabase()
    if (database.engine !== 'sqlite') throw new Error('Move the session on its host.')
    await database.transaction(async (db) => {
      const link = z.object({ role: shareRoleSchema, actions: z.string().nullable() }).optional().parse(await db.get(sql`
        SELECT role, actions FROM ${aclEntry}
        WHERE resource_kind = 'session' AND resource_id = ${record.sessionId}
          AND organization_id = ${record.organizationId} AND subject_kind = 'everyone'
          AND (expires_at IS NULL OR expires_at > ${Date.now()})
      `))
      if (link) {
        const actions = link.actions ? sessionActionLeafSchema.array().parse(JSON.parse(link.actions)) : undefined
        const standing = { role: link.role, actions }
        if (standingAllows(standing, 'read.files') || standingAllows(standing, 'read.diffs') || standingAllows(standing, 'drive.prompt')) {
          throw new Error('The guest link gives access to this workspace. Remove that access before moving the session.')
        }
      }
      const updated = await db.run(sql`
        UPDATE ${session} SET cwd = ${cwd}, project_path = ${encodePathAsFolder(cwd)},
          project_root = ${projectRoot}, project_remote = NULL, branch = NULL, is_worktree = 0,
          place = ${projectRoot ? 'project' : 'chat'}, codebase_id = NULL, attached_folders = '[]', checkout_moved = 0, pending_checkout_move = NULL
        WHERE session_id = ${record.sessionId} AND organization_id = ${record.organizationId}
          AND cwd = ${record.cwd} AND status <> 'running' AND runner_host_id IS NULL
      `)
      if (!updated.changes) throw new Error('The session changed. Open the folder picker again.')
      await provisionWorkspaceThread(db, lineage, cwd)
    })
    announceWorkspaceThread(record.sessionId)
    await announceSessionRecordChanged(record.sessionId)
  })
}

export async function announceSessionRecordChanged(sessionId: string, execution?: SessionExecution): Promise<void> {
  if (changedListeners.size === 0) return
  const record = await getSessionRecord(ANY_ORGANIZATION, sessionId)
  if (!record || record.runnerHostId !== null) return
  emitChanged(execution ? { ...record, execution } : record)
}

function reported<T>(next: T | null | undefined, stored: T | null | undefined): T | null {
  if (next !== undefined) return next
  return stored ?? null
}

export interface SessionBirth {
  organizationId: string
  published?: boolean
  ownerKey?: string
}

function firstRecord(organizationId: string, input: SessionRecordUpsert, birth: SessionBirth | null): SessionRecord {
  return {
    sessionId: input.sessionId,
    organizationId,
    publication: birth?.published ? 'published' : 'local',
    ownerKey: birth?.ownerKey ?? machineSessionHome().ownerKey,
    provider: input.provider,
    projectPath: input.projectPath,
    projectRemote: null,
    runnerHostId: null,
    title: null,
    customTitle: null,
    status: 'idle',
    model: null,
    reasoningEffort: null,
    parentSessionId: null,
    rootSessionId: null,
    createdAt: input.createdAt ?? input.lastActivityAt,
    lastActivityAt: 0,
    size: 0,
    cwd: null,
    slug: null,
    isWorktree: false,
    branch: null,
    projectRoot: null,
    delegation: null,
    place: null,
    startedBy: null,
    projectId: null,
    attachedFolders: [],
  }
}

function mergeRecord(existing: SessionRecord | null, organizationId: string, input: SessionRecordUpsert, birth: SessionBirth | null): SessionRecord {
  const stored = existing ?? firstRecord(organizationId, input, birth)
  return {
    sessionId: input.sessionId,
    organizationId: stored.organizationId,
    publication: stored.publication,
    ownerKey: stored.ownerKey,
    provider: input.provider,
    projectPath: input.projectPath,
    projectRemote: reported(input.projectRemote, stored.projectRemote),
    runnerHostId: reported(input.runnerHostId, stored.runnerHostId),
    title: reported(input.title, stored.title),
    customTitle: reported(input.customTitle, stored.customTitle),
    status: input.status ?? stored.status,
    model: reported(input.model, stored.model),
    reasoningEffort: reported(input.reasoningEffort, stored.reasoningEffort),
    parentSessionId: reported(input.parentSessionId, stored.parentSessionId),
    rootSessionId: reported(input.rootSessionId, stored.rootSessionId),
    createdAt: stored.createdAt,
    lastActivityAt: Math.max(input.lastActivityAt, stored.lastActivityAt),
    size: input.size ?? stored.size,
    cwd: reported(input.cwd, stored.cwd),
    slug: reported(input.slug, stored.slug),
    isWorktree: input.isWorktree ?? stored.isWorktree,
    branch: reported(input.branch, stored.branch),
    projectRoot: reported(input.projectRoot, stored.projectRoot),
    delegation: reported(input.delegation, stored.delegation),
    place: input.runnerHostId && input.cwd && input.cwd !== stored.cwd && input.place === placeOfFolder(input.cwd)
      ? input.place : stored.place ?? input.place ?? null,
    startedBy: stored.startedBy ?? input.startedBy ?? null,
    projectId: reported(input.projectId, stored.projectId),
    attachedFolders: input.attachedFolders ?? stored.attachedFolders,
  }
}

export function upsertSessionRecord(organizationId: string, input: SessionRecordUpsert, birth?: SessionBirth): Promise<SessionRecord> {
  return serialized(input.sessionId, () => upsertRecordNow(organizationId, input, birth ?? null))
}

export function createResponseForkRecord(
  input: SessionRecordUpsert, birth: SessionBirth, activity: Extract<Activity, { kind: 'forked' }>,
): Promise<SessionRecord> {
  return serialized(input.sessionId, () => upsertRecordNow(birth.organizationId, input, birth, false, activity))
}

export function upsertOwnSessionRecord(input: SessionRecordUpsert, options: { bornSettled?: boolean; indexedThreadId?: string; decidesProject?: boolean } = {}): Promise<SessionRecord> {
  return serialized(input.sessionId, () => upsertRecordNow(ANY_ORGANIZATION, input, null, options.bornSettled ?? false, undefined, options.indexedThreadId, options.decidesProject ?? false))
}

async function readStoredRecord(db: Db, scope: RecordScope, input: SessionRecordUpsert): Promise<{ record: SessionRecord; startedAt: number | null; checkoutMoved: boolean } | null> {
  const row = storedRowSchema.nullish().parse(await db.get(sql`
    SELECT ${RECORD_COLUMNS}, session_records.started_at, session_records.checkout_moved FROM ${session}
    WHERE ${scopeClause(scope)} AND session_id = ${input.sessionId}
  `))
  if (!row) return null
  return {
    record: recordFromRow({ ...row, provider: row.provider ?? input.provider, project_path: row.project_path ?? input.projectPath }),
    startedAt: row.started_at,
    checkoutMoved: row.checkout_moved === 1,
  }
}

async function upsertRecordNow(scope: RecordScope, input: SessionRecordUpsert, birth: SessionBirth | null, bornSettled = false, forkActivity?: Extract<Activity, { kind: 'forked' }>, indexedThreadId?: string, decidesProject = false): Promise<SessionRecord> {
  const now = Date.now()
  const merged = await getDatabase().transaction(async (db) => {
    const stored = await readStoredRecord(db, scope, input)
    if (stored && indexedThreadId) {
      const lineage = resolveSessionLineageById(input.sessionId)
      if (lineage && lineage.active.providerSessionId !== indexedThreadId) return stored.record
      if (workspaceThreadWasMoved(lineage) && stored.record.title) input = { ...input, title: stored.record.title }
      if (stored.checkoutMoved) {
        input = { ...input, projectPath: stored.record.projectPath, cwd: undefined, projectRoot: undefined, projectRemote: undefined, isWorktree: undefined, branch: undefined }
      } else if (!decidesProject && stored.record.projectRoot && stored.record.projectRoot !== input.projectRoot) {
        input = { ...input, projectRoot: undefined, projectRemote: undefined }
      }
    }
    if (forkActivity && stored) throw new Error('The fork session already exists.')
    const organizationId = isAnyOrganization(scope) ? birth?.organizationId ?? machineSessionHome().organizationId : scope
    const merged = mergeRecord(stored?.record ?? null, organizationId, input, birth)
    const written = await db.run(sql`
      INSERT INTO ${session} (
        session_id, organization_id, created_by, publication, started_at, provider, project_path, project_remote, runner_host_id,
        title, custom_title, status, model, reasoning_effort, parent_session_id, root_session_id,
        created_at, last_activity_at, size,
        cwd, slug, is_worktree, branch, project_root, delegation_exchange_id, delegation_depth, delegation_created_at,
        place, started_by, codebase_id, attached_folders, settled_at, settled_by
      ) VALUES (
        ${merged.sessionId}, ${merged.organizationId}, ${merged.ownerKey}, ${merged.publication}, ${now}, ${merged.provider}, ${merged.projectPath},
        ${merged.projectRemote}, ${merged.runnerHostId}, ${merged.title}, ${merged.customTitle}, ${merged.status},
        ${merged.model}, ${merged.reasoningEffort}, ${merged.parentSessionId}, ${merged.rootSessionId},
        ${merged.createdAt}, ${merged.lastActivityAt}, ${merged.size},
        ${merged.cwd}, ${merged.slug}, ${merged.isWorktree ? 1 : 0}, ${merged.branch}, ${merged.projectRoot},
        ${merged.delegation?.messageId ?? null}, ${merged.delegation?.depth ?? null}, ${merged.delegation?.createdAt ?? null},
        ${merged.place}, ${merged.startedBy ? JSON.stringify(merged.startedBy) : null},
        ${merged.projectId}, ${JSON.stringify(merged.attachedFolders)},
        ${bornSettled ? merged.lastActivityAt : null}, ${bornSettled ? 'idle' : null}
      )
      ON CONFLICT(session_id) DO UPDATE SET
        started_at = COALESCE(session_records.started_at, excluded.started_at),
        provider = excluded.provider,
        project_path = excluded.project_path,
        project_remote = excluded.project_remote,
        runner_host_id = excluded.runner_host_id,
        title = excluded.title,
        custom_title = excluded.custom_title,
        status = excluded.status,
        model = excluded.model,
        reasoning_effort = excluded.reasoning_effort,
        parent_session_id = excluded.parent_session_id,
        root_session_id = excluded.root_session_id,
        last_activity_at = excluded.last_activity_at,
        size = excluded.size,
        cwd = excluded.cwd,
        slug = excluded.slug,
        is_worktree = excluded.is_worktree,
        branch = excluded.branch,
        project_root = excluded.project_root,
        delegation_exchange_id = excluded.delegation_exchange_id,
        delegation_depth = excluded.delegation_depth,
        delegation_created_at = excluded.delegation_created_at,
        place = excluded.place,
        started_by = COALESCE(session_records.started_by, excluded.started_by),
        codebase_id = excluded.codebase_id,
        attached_folders = excluded.attached_folders
      WHERE session_records.organization_id = excluded.organization_id
    `)
    if (forkActivity) {
      if (!written.changes) throw new Error('The fork session already exists.')
      await appendActivity(merged.organizationId, forkActivity, db)
    }
    if (input.execution) await writeSessionExecution(merged.organizationId, input.sessionId, '', input.execution, db)
    return merged
  })
  emitChanged(merged)
  return merged
}

export function assignSessionOrganization(sessionId: string, organizationId: string, options: { published?: boolean; admittedAt?: number } = {}): Promise<SessionHome | null> {
  return serialized(sessionId, async () => {
    const identity = await sessionIdentityOf(sessionId)
    if (!identity) return null
    if (organizationId === LOCAL_ORGANIZATION_ID) return identity.organizationId === LOCAL_ORGANIZATION_ID ? identity : null
    const result = await getDatabase().transaction(async (db) => {
      const updated = await db.run(sql`
        UPDATE ${session} SET organization_id = ${organizationId},
          publication = ${options.published ? 'published' : sql`publication`},
          admitted_at = COALESCE(admitted_at, ${options.admittedAt ?? null})
        WHERE session_id = ${sessionId} AND (
          organization_id = ${LOCAL_ORGANIZATION_ID}
          OR (${options.published ? 1 : 0} = 1 AND organization_id = ${organizationId} AND publication <> 'published')
        )
      `)
      if (updated.changes > 0) await db.run(sql`
        UPDATE ${sessionExecutions} SET organization_id = ${organizationId}
        WHERE session_id = ${sessionId} AND organization_id = ${LOCAL_ORGANIZATION_ID}
      `)
      return updated
    })
    organizationBySession.delete(sessionId)
    if (result.changes > 0) await announceSessionRecordChanged(sessionId)
    const assigned = await sessionIdentityOf(sessionId)
    return assigned?.organizationId === organizationId ? assigned : null
  })
}

export function moveSessionToOrganization(sessionId: string, personalScope: string, organizationId: string): Promise<void> {
  return serialized(sessionId, async () => {
    await getDatabase().transaction(async (db) => {
      const moved = await db.run(sql`
        UPDATE ${session} SET organization_id = ${organizationId}, publication = 'published'
        WHERE session_id = ${sessionId} AND organization_id = ${personalScope}
      `)
      if (!moved.changes) return
      await db.run(sql`
        UPDATE ${personalResourceState} SET organization_id = ${organizationId}
        WHERE resource_kind = 'session' AND resource_id = ${sessionId} AND organization_id = ${personalScope}
      `)
    })
    organizationBySession.delete(sessionId)
  })
}

export function markSessionPublished(sessionId: string): Promise<void> {
  return serialized(sessionId, async () => {
    const result = await getDatabase().run(sql`
      UPDATE ${session} SET publication = 'published'
      WHERE session_id = ${sessionId} AND publication <> 'published' AND organization_id <> ${LOCAL_ORGANIZATION_ID}
    `)
    if (result.changes > 0) await announceSessionRecordChanged(sessionId)
  })
}

function deleteHostRowsOfSession(sessionId: string): void {
  withTx(() => {
    const db = getDb()
    for (const table of ['runs', 'run_queue', 'async_questions', 'transcript_mirror_rows', 'activity_mirror_rows', 'mcp_task', 'integration_resource_watch', 'service_session']) {
      db.prepare(`DELETE FROM ${table} WHERE session_id = ?`).run(sessionId)
    }
    db.prepare('DELETE FROM run_exchanges WHERE sender_session_id = ? OR target_session_id = ?').run(sessionId, sessionId)
  })
}

export function deleteSessionRecord(scope: RecordScope, sessionId: string): Promise<void> {
  return serialized(sessionId, async () => {
    const removed = await getDatabase().transaction(async (db) => {
      const removed = (await db.run(sql`
        DELETE FROM ${session} WHERE ${scopeClause(scope)} AND session_id = ${sessionId}
      `)).changes > 0
      if (!removed) return false
      await deleteEdgesOf(db, 'session', sessionId)
      await db.run(sql`DELETE FROM ${personalResourceState} WHERE resource_kind = 'session' AND resource_id = ${sessionId}`)
      await db.run(sql`DELETE FROM ${sessionTranscripts} WHERE session_id = ${sessionId}`)
      await db.run(sql`DELETE FROM ${sessionTurnDiffs} WHERE session_id = ${sessionId}`)
      await db.run(sql`DELETE FROM ${sessionExecutions} WHERE session_id = ${sessionId}`)
      await db.run(sql`DELETE FROM ${sessionDigests} WHERE session_id = ${sessionId}`)
      await db.run(sql`DELETE FROM ${sessionArtifactCopies} WHERE session_id = ${sessionId}`)
      await deleteActivityFor({ kind: 'session', id: sessionId }, db)
      return true
    })
    organizationBySession.delete(sessionId)
    if (removed) {
      deleteHostRowsOfSession(sessionId)
      for (const listener of deletedListeners) listener(sessionId)
      await removeAttachmentFolder(sessionId)
    }
  })
}

export function setSessionRecordStatus(scope: RecordScope, sessionId: string, status: SessionRecordStatus): Promise<void> {
  return serialized(sessionId, async () => {
    const rows = storedRowSchema.array().parse(await getDatabase().all(sql`
      UPDATE ${session} SET status = ${status}, last_activity_at = ${Date.now()}
      WHERE ${scopeClause(scope)} AND session_id = ${sessionId}
      RETURNING ${RECORD_COLUMNS}, session_records.started_at, session_records.checkout_moved
    `))
    const row = rows[0]
    if (row && row.started_at !== null) emitChanged(recordFromRow(recordRowSchema.parse(row)))
  })
}

export interface SessionCheckoutPlace {
  cwd: string
  projectRoot: string
  isWorktree: boolean
  branch: string | null
}

export function moveSessionRecordCheckout(sessionId: string, place: SessionCheckoutPlace): Promise<void> {
  return serialized(sessionId, async () => {
    const result = await getDatabase().run(sql`
      UPDATE ${session} SET cwd = ${place.cwd}, project_path = ${encodePathAsFolder(place.cwd)}, project_root = ${place.projectRoot},
        is_worktree = ${place.isWorktree ? 1 : 0}, branch = ${place.branch}, checkout_moved = 1
      WHERE session_id = ${sessionId} AND runner_host_id IS NULL
    `)
    if (result.changes > 0) await announceSessionRecordChanged(sessionId)
  })
}

export function takeMovedSessionCheckout(sessionId: string): Promise<string | null> {
  return serialized(sessionId, async () => {
    const row = z.object({ cwd: z.string() }).nullish().parse(await getDatabase().get(sql`
      UPDATE ${session} SET checkout_moved = 0
      WHERE session_id = ${sessionId} AND checkout_moved = 1 AND cwd IS NOT NULL
      RETURNING cwd
    `))
    return row?.cwd ?? null
  })
}

export async function movedSessionCheckouts(): Promise<Array<{ sessionId: string; cwd: string }>> {
  const rows = z.array(z.object({ session_id: z.string(), cwd: z.string() })).parse(await getDatabase().all(sql`
    SELECT session_id, cwd FROM ${session} WHERE checkout_moved = 1 AND cwd IS NOT NULL AND runner_host_id IS NULL
  `))
  return rows.map((row) => ({ sessionId: row.session_id, cwd: row.cwd }))
}

export const pendingCheckoutMoveSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('workspace'), from: z.string().min(1), folder: z.string().min(1), branch: z.string().min(1).optional() }).strict(),
  z.object({ kind: z.literal('leave'), from: z.string().min(1), projectFolder: z.string().min(1) }).strict(),
  z.object({
    kind: z.literal('move'),
    cwd: z.string().min(1),
    checkout: z.string().min(1),
    branch: z.string().min(1).optional(),
    baseBranch: z.string().min(1).optional(),
    removeWorktree: z.boolean().optional(),
  }).strict(),
])
export type PendingCheckoutMove = z.infer<typeof pendingCheckoutMoveSchema>

export function holdSessionCheckoutMove(sessionId: string, move: PendingCheckoutMove | null): Promise<void> {
  return serialized(sessionId, async () => {
    await getDatabase().run(sql`
      UPDATE ${session} SET pending_checkout_move = ${move ? JSON.stringify(move) : null}
      WHERE session_id = ${sessionId} AND runner_host_id IS NULL
    `)
  })
}

export async function heldSessionCheckoutMoves(): Promise<Array<{ sessionId: string; move: PendingCheckoutMove }>> {
  const rows = z.array(z.object({ session_id: z.string(), pending_checkout_move: z.string() })).parse(await getDatabase().all(sql`
    SELECT session_id, pending_checkout_move FROM ${session}
    WHERE pending_checkout_move IS NOT NULL AND runner_host_id IS NULL
  `))
  return rows.flatMap((row) => {
    const move = parseStoredCheckoutMove(row.pending_checkout_move)
    return move ? [{ sessionId: row.session_id, move }] : []
  })
}

function parseStoredCheckoutMove(stored: string): PendingCheckoutMove | null {
  try {
    return pendingCheckoutMoveSchema.safeParse(JSON.parse(stored)).data ?? null
  } catch {
    return null
  }
}

export function setSessionRecordBranch(sessionId: string, branch: string): Promise<void> {
  return serialized(sessionId, async () => {
    const result = await getDatabase().run(sql`
      UPDATE ${session} SET branch = ${branch} WHERE session_id = ${sessionId}
    `)
    if (result.changes > 0) await announceSessionRecordChanged(sessionId)
  })
}

export function setSessionRecordTitle(scope: RecordScope, sessionId: string, customTitle: string | null): Promise<void> {
  return serialized(sessionId, async () => {
    const result = await getDatabase().run(sql`
      UPDATE ${session} SET custom_title = ${customTitle}
      WHERE ${scopeClause(scope)} AND session_id = ${sessionId}
    `)
    if (result.changes > 0) await announceSessionRecordChanged(sessionId)
  })
}

export interface StoredSessionFolders {
  projectId: string | null
  attachedFolders: SessionAttachedFolder[]
}

export async function storedSessionFolders(sessionId: string): Promise<StoredSessionFolders | null> {
  const row = z.object({ codebase_id: z.string().nullable(), attached_folders: z.string() }).nullish().parse(await getDatabase().get(sql`
    SELECT codebase_id, attached_folders FROM ${session} WHERE session_id = ${sessionId}
  `))
  if (!row) return null
  return { projectId: row.codebase_id, attachedFolders: parseStoredAttachedFolders(row.attached_folders) }
}

export function setSessionRecordFolders(sessionId: string, folders: { projectId?: string | null; attachedFolders?: SessionAttachedFolder[] }): Promise<void> {
  return serialized(sessionId, async () => {
    const changes: SQL[] = []
    if (folders.projectId !== undefined) changes.push(sql`codebase_id = ${folders.projectId}`)
    if (folders.attachedFolders !== undefined) changes.push(sql`attached_folders = ${JSON.stringify(folders.attachedFolders)}`)
    if (changes.length === 0) return
    const result = await getDatabase().run(sql`
      UPDATE ${session} SET ${sql.join(changes, sql`, `)} WHERE session_id = ${sessionId}
    `)
    if (result.changes > 0) await announceSessionRecordChanged(sessionId)
  })
}

export function setSessionRecordGeneratedTitle(sessionId: string, title: string): Promise<boolean> {
  return serialized(sessionId, async () => {
    const result = await getDatabase().run(sql`
      UPDATE ${session} SET custom_title = ${title}
      WHERE session_id = ${sessionId} AND custom_title IS NULL
    `)
    if (result.changes > 0) await announceSessionRecordChanged(sessionId)
    return result.changes > 0
  })
}

export async function markOwnRunningSessionRecordsInterrupted(): Promise<string[]> {
  const rows = z.array(z.object({ session_id: z.string() })).parse(await getDatabase().all(sql`
    UPDATE ${session} SET status = 'interrupted'
    WHERE status = 'running' AND runner_host_id IS NULL
    RETURNING session_id
  `))
  return rows.map((row) => row.session_id)
}

export async function hasSessionRecords(): Promise<boolean> {
  return (await getDatabase().all(sql`SELECT 1 FROM ${session} LIMIT 1`)).length > 0
}

const ownPublished = sql`publication = 'published' AND runner_host_id IS NULL AND organization_id <> ${LOCAL_ORGANIZATION_ID}`

export function readOwnPublishedSessions(sessionIds: readonly string[]) {
  return recordsWhere(ownPublished, sessionIds)
}

export async function ownPublishedSessionIds(): Promise<string[]> {
  const rows = z.array(z.object({ session_id: z.string() })).parse(await getDatabase().all(sql`
    SELECT session_id FROM ${session}
    WHERE ${ownPublished} AND ${STARTED}
  `))
  return rows.map((row) => row.session_id)
}

let indexComplete: () => boolean = () => true

export function useSessionIndexState(isComplete: () => boolean): void {
  indexComplete = isComplete
}

export function sessionRecordsIndexing(): boolean {
  return !indexComplete()
}

export async function organizationOfSession(sessionId: string): Promise<string> {
  const known = organizationBySession.get(sessionId)
  if (known) return known
  const row = z.object({ organization_id: z.string() }).nullish().parse(await getDatabase().get(sql`
    SELECT organization_id FROM ${session} WHERE session_id = ${sessionId}
  `))
  if (!row) return machineSessionHome().organizationId
  organizationBySession.set(sessionId, row.organization_id)
  return row.organization_id
}

const MAX_ANCESTORS = 200

export async function ancestorsOf(sessionId: string): Promise<string[]> {
  const rows = z.array(z.object({ session_id: z.string() })).parse(await getDatabase().all(sql`
    WITH RECURSIVE chain(session_id, parent_session_id, depth) AS (
      SELECT session_id, parent_session_id, 0 FROM ${session} WHERE session_id = ${sessionId}
      UNION ALL
      SELECT parent.session_id, parent.parent_session_id, chain.depth + 1
      FROM ${session} parent JOIN chain ON parent.session_id = chain.parent_session_id
      WHERE chain.depth < ${MAX_ANCESTORS}
    )
    SELECT session_id FROM chain ORDER BY depth
  `))
  const chain = [sessionId]
  for (const { session_id } of rows.slice(1)) {
    if (chain.includes(session_id)) break
    chain.push(session_id)
  }
  return chain
}

const organizationBySession = new Map<string, string>()

function remember(record: SessionRecord | null): void {
  if (record) organizationBySession.set(record.sessionId, record.organizationId)
}

export async function organizationsOfSessions(sessionIds: readonly string[]): Promise<Map<string, string>> {
  const fallback = machineSessionHome().organizationId
  const result = new Map<string, string>(sessionIds.map((id) => [id, fallback]))
  const unique = [...new Set(sessionIds)]
  if (unique.length === 0) return result
  const rows = z.array(z.object({ session_id: z.string(), organization_id: z.string() })).parse(await getDatabase().all(sql`
    SELECT session_id, organization_id FROM ${session}
    WHERE session_id IN (${sql.join(unique.map((id) => sql`${id}`), sql`, `)})
  `))
  for (const row of rows) result.set(row.session_id, row.organization_id)
  return result
}

export interface LiveSessionBranch {
  sessionId: string
  organizationId: string
  repositoryKey: string
  branch: string
  ownerKey: string
  isRunning: boolean
}

export async function liveSessionBranches(activeSince: number): Promise<LiveSessionBranch[]> {
  const rows = z.object({
    session_id: z.string(), organization_id: z.string(), project_remote: z.string(), branch: z.string(), created_by: z.string(), status: z.string(),
  }).array().parse(await getDatabase().all(sql`
    SELECT session_id, organization_id, project_remote, branch, created_by, status
    FROM ${session}
    WHERE organization_id <> ${LOCAL_ORGANIZATION_ID}
      AND project_remote IS NOT NULL AND branch IS NOT NULL
      AND last_activity_at >= ${activeSince}
      AND settled_at IS NULL AND ${STARTED}
  `))
  return rows.map((row) => ({
    sessionId: row.session_id, organizationId: row.organization_id, repositoryKey: row.project_remote, branch: row.branch, ownerKey: row.created_by, isRunning: row.status === 'running',
  }))
}
