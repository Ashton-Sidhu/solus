import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Work as WorkRecord, WorkMeta, WorkRevision, WorkRevisionReason, WorkRevisionSummary } from '@solus/contracts/types'
import type { Attribution } from '@solus/contracts/user'
import type { Db } from '../../db/database'
import { type RecordScope } from '../../admission/principal'
import { scopeClause } from '../scope'
import { attributionJson, parseStoredAttribution } from '../stored-attribution'
import { resourceLinks } from '../links/schema'
import { workRevisions, works } from './schema'
import './database-work-storage'
import { initializeWorkStorage, storageForWork } from './work-storage'
import { agentIdSchema } from '@solus/contracts/types'


export const workTypeSchema = z.enum(['doc', 'slides', 'artifact'])
const memberSessionIdsSchema = z.array(z.string())

export const revisionReasonSchema: z.ZodType<WorkRevisionReason> = z.enum(['baseline', 'checkpoint', 'agent', 'review', 'restore'])

export const workRowSchema = z.object({
  id: z.string(),
  organization_id: z.string(),
  title: z.string().nullable(),
  preview: z.string().nullable(),
  type: workTypeSchema.nullable(),
  session_id: z.string().nullable(),
  agent_provider: agentIdSchema.nullable(),
  cwd: z.string().nullable(),
  pinned: z.number().nullable(),
  content: z.string().nullable(),
  created_at: z.number(),
  updated_at: z.number(),
  content_version: z.number(),
  content_hash: z.string(),
  content_author: z.string().nullable(),
  previous_revision_id: z.number().nullable(),
  member_session_ids: z.string().nullable(),
})
export type WorkRow = z.infer<typeof workRowSchema>
export const workMetaRowSchema = workRowSchema.omit({ content: true })
export type WorkMetaRow = z.infer<typeof workMetaRowSchema>

export const revisionRowSchema = z.object({
  work_id: z.string(),
  rev: z.number(),
  content: z.string().nullable(),
  updated_at: z.number(),
  source_content_version: z.number().nullable(),
  author: z.string().nullable(),
  reason: revisionReasonSchema,
  content_hash: z.string(),
})
export type RevisionRow = z.infer<typeof revisionRowSchema>
export const revisionSummaryRowSchema = revisionRowSchema.omit({ content: true })
export type RevisionSummaryRow = z.infer<typeof revisionSummaryRowSchema>

export function memberSessionIdsColumn(engine: Db['engine']): SQL {
  const members = sql`FROM ${resourceLinks} AS member
    WHERE member.source_kind = 'session' AND member.target_kind = 'work' AND member.relation = 'member'
      AND member.status = 'active' AND member.target_key = works.id`
  return engine === 'postgres'
    ? sql`(SELECT COALESCE(json_agg(member.source_id ORDER BY member.created_at, member.source_id)::text, '[]') ${members}) AS member_session_ids`
    : sql`(SELECT json_group_array(source_id) FROM (SELECT member.source_id ${members} ORDER BY member.created_at, member.source_id)) AS member_session_ids`
}

const WORK_META_COLUMN_LIST = sql`id, organization_id, title, preview, type, session_id, agent_provider, cwd, pinned, created_at, updated_at, content_version, content_hash, content_author, previous_revision_id`
export function workMetaColumns(engine: Db['engine']): SQL {
  return sql`${WORK_META_COLUMN_LIST}, ${memberSessionIdsColumn(engine)}`
}
export function workColumns(engine: Db['engine']): SQL {
  return sql`${workMetaColumns(engine)}, content`
}
export const REVISION_SUMMARY_COLUMNS = sql`work_id, rev, updated_at, source_content_version, author, reason, content_hash`
export const REVISION_COLUMNS = sql`${REVISION_SUMMARY_COLUMNS}, content`

export function epochMs(value: string): number {
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) throw new Error(`Invalid work timestamp: ${value}`)
  return timestamp
}

export function isoTime(value: number): string {
  return new Date(value).toISOString()
}

export function authorJson(author: Attribution | null): string | null {
  return author ? attributionJson(author) : null
}


export function metaFromRow(row: WorkMetaRow): WorkMeta {
  return {
    sessionIds: row.member_session_ids ? memberSessionIdsSchema.parse(JSON.parse(row.member_session_ids)) : [],
    organizationId: row.organization_id,
    title: row.title ?? '',
    preview: row.preview ?? '',
    type: row.type ?? 'doc',
    createdAt: isoTime(row.created_at),
    updatedAt: isoTime(row.updated_at),
    sessionId: row.session_id ?? undefined,
    agentProvider: row.agent_provider ?? 'claude-code',
    cwd: row.cwd ?? '~',
    pinned: row.pinned === null ? undefined : row.pinned === 1,
  }
}

export function workFromRow(row: WorkRow): WorkRecord {
  return {
    id: row.id,
    content: row.content ?? '',
    ...metaFromRow(row),
    contentVersion: row.content_version,
    contentHash: row.content_hash,
    contentAuthor: parseStoredAttribution(row.content_author),
  }
}

export const WORK_ACCESS_COLUMNS = { id: sql`works.id`, organization: sql`works.organization_id`, owner: sql`works.created_by` }

export async function workRow(db: Db, scope: RecordScope, id: string, lock = false, visible: SQL = sql`1 = 1`): Promise<WorkRow | undefined> {
  const row = workRowSchema.nullish().parse(await db.get(sql`
    SELECT ${workColumns(db.engine)}
    FROM ${works}
    WHERE id = ${id} AND ${scopeClause(scope)} AND ${visible} AND location IS NULL
    ${lock && db.engine === 'postgres' ? sql`FOR UPDATE` : sql``}
  `)) ?? undefined
  if (row) row.content = await (await storageForWork(db, row.organization_id, row.id)).read(db, { organizationId: row.organization_id, workId: row.id, contentHash: row.content_hash, revisionId: null }, row.content)
  return row
}

export const workLocationSchema = z.strictObject({ organizationId: z.string().min(1) })
export type WorkLocation = z.infer<typeof workLocationSchema>

export async function workLocation(db: Db, scope: RecordScope, id: string, visible: SQL = sql`1 = 1`): Promise<WorkLocation | null> {
  const row = z.object({ location: z.string().nullable() }).nullish().parse(await db.get(sql`
    SELECT location FROM ${works} WHERE id = ${id} AND ${scopeClause(scope)} AND ${visible}
  `))
  return row?.location ? workLocationSchema.parse(JSON.parse(row.location)) : null
}

export interface WorkBody {
  content: string
  contentVersion: number
  contentHash: string
  contentAuthor: Attribution | null
}

export async function insertWorkRow(db: Db, organizationId: string, ownerKey: string, id: string, meta: WorkMeta, body: WorkBody, previousRevisionId: number | null = null): Promise<void> {
  await initializeWorkStorage(db, organizationId, id)
  await db.run(sql`
    INSERT INTO ${works} (
      id, title, preview, type, session_id, agent_provider, cwd,
      pinned, content, created_at, updated_at, organization_id,
      content_version, content_hash, content_author, previous_revision_id, created_by
    ) VALUES (
      ${id}, ${meta.title}, ${meta.preview}, ${meta.type}, ${meta.sessionId ?? null},
      ${meta.agentProvider}, ${meta.cwd}, ${meta.pinned === undefined ? null : meta.pinned ? 1 : 0},
      NULL, ${epochMs(meta.createdAt)}, ${epochMs(meta.updatedAt)}, ${organizationId},
      ${body.contentVersion}, ${body.contentHash}, ${authorJson(body.contentAuthor)}, ${previousRevisionId}, ${ownerKey}
    )
  `)
  await (await storageForWork(db, organizationId, id)).capture(db, { organizationId, workId: id, contentHash: body.contentHash, revisionId: null }, body.content)
}

export interface NewRevision {
  content: string
  capturedAt: number
  sourceContentVersion: number | null
  author: Attribution | null
  reason: WorkRevisionReason
  contentHash: string
}

export async function insertRevision(db: Db, organizationId: string, workId: string, revision: NewRevision): Promise<number> {
  const next = z.object({ rev: z.number() }).parse(await db.get(sql`
    SELECT COALESCE(MAX(rev), 0) + 1 AS rev FROM ${workRevisions} WHERE work_id = ${workId}
  `)).rev
  await db.run(sql`
    INSERT INTO ${workRevisions} (work_id, rev, content, updated_at, organization_id, source_content_version, author, reason, content_hash)
    VALUES (
      ${workId}, ${next}, NULL, ${revision.capturedAt}, ${organizationId},
      ${revision.sourceContentVersion}, ${authorJson(revision.author)}, ${revision.reason}, ${revision.contentHash}
    )
  `)
  await (await storageForWork(db, organizationId, workId)).capture(db, { organizationId, workId, contentHash: revision.contentHash, revisionId: next }, revision.content)
  return next
}

export async function copyRevision(db: Db, organizationId: string, revision: WorkRevision): Promise<void> {
  await db.run(sql`
    INSERT INTO ${workRevisions} (work_id, rev, content, updated_at, organization_id, source_content_version, author, reason, content_hash)
    VALUES (
      ${revision.workId}, ${revision.revisionId}, NULL, ${epochMs(revision.capturedAt)}, ${organizationId},
      ${revision.sourceContentVersion}, ${authorJson(revision.author)}, ${revision.reason}, ${revision.contentHash}
    )
  `)
  await (await storageForWork(db, organizationId, revision.workId)).capture(db, { organizationId, workId: revision.workId, contentHash: revision.contentHash, revisionId: revision.revisionId }, revision.content)
}

export function revisionSummaryFromRow(row: RevisionSummaryRow): WorkRevisionSummary {
  return {
    workId: row.work_id,
    revisionId: row.rev,
    reason: row.reason,
    sourceContentVersion: row.source_content_version,
    author: parseStoredAttribution(row.author),
    contentHash: row.content_hash,
    capturedAt: isoTime(row.updated_at),
  }
}

export async function revisionRow(db: Db, organizationId: string, workId: string, rev: number): Promise<RevisionRow | undefined> {
  const row = revisionRowSchema.nullish().parse(await db.get(sql`
    SELECT ${REVISION_COLUMNS} FROM ${workRevisions} WHERE work_id = ${workId} AND rev = ${rev} AND organization_id = ${organizationId}
  `)) ?? undefined
  if (row) row.content = await readRevisionBody(db, organizationId, row)
  return row
}

export async function readRevisionBody(db: Db, organizationId: string, row: RevisionRow): Promise<string> {
  return (await storageForWork(db, organizationId, row.work_id)).read(db, { organizationId, workId: row.work_id, contentHash: row.content_hash, revisionId: row.rev }, row.content)
}

export async function insertBaseline(db: Db, organizationId: string, workId: string, body: WorkBody, capturedAt: number): Promise<number> {
  return insertRevision(db, organizationId, workId, {
    content: body.content,
    capturedAt,
    sourceContentVersion: body.contentVersion,
    author: body.contentAuthor,
    reason: 'baseline',
    contentHash: body.contentHash,
  })
}
