import { sql } from 'drizzle-orm'
import type { PlanAnnotations } from '@solus/contracts/types'
import type { Attribution } from '@solus/contracts/user'
import type { CommentActor, WorkCommentCommand } from '@solus/contracts/comment-commands'
import { getDatabase, type Db } from '../db/database'
import { scopeAdmits, type RecordScope } from '../admission/principal'
import { scopeClause } from '../data/scope'
import { organizationOfSession } from '../data/sessions/session-records'
import { z } from 'zod'
import { planAnnotations } from './schema'
import { commentThreads } from '../data/comments/schema'
import {
  applyThreadCommand,
  readComments,
  reconcileThreads,
  threadsUpdatedAt,
  type ThreadSubject,
} from '../data/comments/comment-threads'


export type PlanAnnotationSummary = Omit<PlanAnnotations, 'comments'> & { commentCount: number }

type PlanAnnotationMetadata = Omit<PlanAnnotations, 'comments'>

const annotationRowSchema = z.object({
  session_id: z.string(),
  plan_tool_use_id: z.string(),
  status: z.enum(['pending', 'accepted', 'rejected']),
  title: z.string(),
  bookmarked_at: z.number().nullable(),
  project_path: z.string(),
  cwd: z.string(),
  updated_at: z.number(),
  organization_id: z.string(),
})

type AnnotationRow = z.infer<typeof annotationRowSchema>

const ANNOTATION_COLUMNS = sql`
  session_id, plan_tool_use_id, status, title,
  bookmarked_at, project_path, cwd, updated_at, organization_id
`

function threadsOf(organizationId: string, sessionId: string, planToolUseId: string): ThreadSubject {
  return { organizationId, kind: 'plan', id: sessionId, part: planToolUseId }
}

function summaryFromRow(row: AnnotationRow, commentCount: number): PlanAnnotationSummary {
  const summary: PlanAnnotationSummary = {
    version: 1,
    sessionId: row.session_id,
    projectPath: row.project_path,
    cwd: row.cwd,
    planToolUseId: row.plan_tool_use_id,
    title: row.title,
    status: row.status,
    commentCount,
    bookmarked: row.bookmarked_at !== null,
    updatedAt: row.updated_at,
  }
  if (row.bookmarked_at !== null) summary.bookmarkedAt = row.bookmarked_at
  return summary
}

async function annotationsFromRow(db: Db, row: AnnotationRow): Promise<PlanAnnotations> {
  const subject = threadsOf(row.organization_id, row.session_id, row.plan_tool_use_id)
  const { commentCount: _count, ...metadata } = summaryFromRow(row, 0)
  return {
    ...metadata,
    comments: await readComments(db, subject),
    updatedAt: Math.max(row.updated_at, await threadsUpdatedAt(db, subject)),
  }
}

async function annotationRow(
  db: Db,
  scope: RecordScope,
  sessionId: string,
  planToolUseId: string,
): Promise<AnnotationRow | undefined> {
  const parsed = annotationRowSchema.safeParse(await db.get(sql`
    SELECT ${ANNOTATION_COLUMNS}
    FROM ${planAnnotations}
    WHERE ${scopeClause(scope)} AND session_id = ${sessionId} AND plan_tool_use_id = ${planToolUseId}
  `))
  return parsed.success ? parsed.data : undefined
}

async function writeMetadata(db: Db, organizationId: string, ann: PlanAnnotationMetadata): Promise<void> {
  await db.run(sql`
    INSERT INTO ${planAnnotations} (
      session_id, plan_tool_use_id, status, title,
      bookmarked_at, project_path, cwd, updated_at, organization_id
    ) VALUES (
      ${ann.sessionId}, ${ann.planToolUseId}, ${ann.status}, ${ann.title},
      ${ann.bookmarked ? ann.bookmarkedAt ?? ann.updatedAt : null}, ${ann.projectPath}, ${ann.cwd},
      ${ann.updatedAt}, ${organizationId}
    )
    ON CONFLICT(session_id, plan_tool_use_id) DO UPDATE SET
      status = excluded.status,
      title = excluded.title,
      bookmarked_at = excluded.bookmarked_at,
      project_path = excluded.project_path,
      cwd = excluded.cwd,
      updated_at = excluded.updated_at,
      organization_id = excluded.organization_id
  `)
}

export async function loadAnnotations(
  scope: RecordScope,
  sessionId: string,
  planToolUseId: string,
): Promise<PlanAnnotations | null> {
  try {
    const db = getDatabase()
    const row = await annotationRow(db, scope, sessionId, planToolUseId)
    return row ? await annotationsFromRow(db, row) : null
  } catch {
    return null
  }
}

async function organizationOfPlan(scope: RecordScope, sessionId: string, planToolUseId: string): Promise<string> {
  const row = z.object({ organization_id: z.string() }).nullish().parse(await getDatabase().get(sql`
    SELECT organization_id FROM ${planAnnotations}
    WHERE ${scopeClause(scope)} AND session_id = ${sessionId} AND plan_tool_use_id = ${planToolUseId}
  `))
  if (row) return row.organization_id
  const organizationId = await organizationOfSession(sessionId)
  if (!scopeAdmits(scope, organizationId)) throw new Error('This plan is not in your organization.')
  return organizationId
}

export async function saveAnnotations(scope: RecordScope, ann: PlanAnnotations, by: Attribution = { kind: 'system' }): Promise<void> {
  const organizationId = await organizationOfPlan(scope, ann.sessionId, ann.planToolUseId)
  await getDatabase().transaction(async (db) => {
    const now = Date.now()
    await writeMetadata(db, organizationId, { ...ann, updatedAt: now })
    await reconcileThreads(db, threadsOf(organizationId, ann.sessionId, ann.planToolUseId), ann.comments, { snapshotAt: ann.updatedAt, by, now })
  })
}

export async function applyPlanComment(
  scope: RecordScope,
  sessionId: string,
  planToolUseId: string,
  command: WorkCommentCommand,
  actor: CommentActor,
  ensure?: PlanAnnotationMetadata,
): Promise<void> {
  const organizationId = await organizationOfPlan(scope, sessionId, planToolUseId)
  await getDatabase().transaction(async (db) => {
    if (ensure && !await annotationRow(db, organizationId, sessionId, planToolUseId)) await writeMetadata(db, organizationId, ensure)
    await applyThreadCommand(db, threadsOf(organizationId, sessionId, planToolUseId), command, actor)
  })
}

export async function toggleBookmarkAnnotations(
  scope: RecordScope,
  sessionId: string,
  projectPath: string,
  cwd: string,
  planToolUseId: string,
  title: string,
): Promise<PlanAnnotations> {
  const organizationId = await organizationOfPlan(scope, sessionId, planToolUseId)
  return getDatabase().transaction(async (db) => {
    const row = await annotationRow(db, organizationId, sessionId, planToolUseId)
    const existing = row ? summaryFromRow(row, 0) : null
    const bookmarked = !existing?.bookmarked
    const merged: PlanAnnotationMetadata = {
      version: 1,
      sessionId,
      projectPath,
      cwd,
      planToolUseId,
      title: existing?.title || title,
      status: existing?.status ?? 'pending',
      bookmarked,
      updatedAt: Date.now(),
    }
    if (bookmarked) merged.bookmarkedAt = Date.now()
    await writeMetadata(db, organizationId, merged)
    return { ...merged, comments: await readComments(db, threadsOf(organizationId, sessionId, planToolUseId)) }
  })
}

export type AnnotationIndex = Map<string, PlanAnnotationSummary>

const threadCountRowSchema = z.object({ organization_id: z.string(), subject_id: z.string(), subject_part: z.string(), count: z.coerce.number() })

export async function loadAllAnnotations(scope: RecordScope): Promise<AnnotationIndex> {
  const db = getDatabase()
  const rows = z.array(annotationRowSchema).parse(await db.all(sql`
    SELECT ${ANNOTATION_COLUMNS}
    FROM ${planAnnotations}
    WHERE ${scopeClause(scope)}
  `))
  const counts = new Map<string, number>()
  for (const row of threadCountRowSchema.array().parse(await db.all(sql`
    SELECT organization_id, subject_id, subject_part, COUNT(*) AS count FROM ${commentThreads}
    WHERE subject_kind = 'plan' AND ${scopeClause(scope)}
    GROUP BY organization_id, subject_id, subject_part
  `))) {
    counts.set(`${row.organization_id}\0${row.subject_id}\0${row.subject_part}`, row.count)
  }
  const out: AnnotationIndex = new Map()
  for (const row of rows) {
    try {
      const annotation = summaryFromRow(row, counts.get(`${row.organization_id}\0${row.session_id}\0${row.plan_tool_use_id}`) ?? 0)
      out.set(`${annotation.sessionId}__${annotation.planToolUseId}`, annotation)
    } catch {}
  }
  return out
}
