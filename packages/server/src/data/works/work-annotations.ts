import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { getDatabase, type Db } from '../../db/database'
import type { WorkAnnotations } from '@solus/contracts/types'
import type { CommentActor, WorkCommentCommand } from '@solus/contracts/comment-commands'
import { notifyAnnotationsChanged } from '../../annotations/annotation-events'
import { recordScopeOf, type RecordScope } from '../../admission/principal'
import type { Actor } from '../../admission/actor'
import { workspaceResourceVisibility } from '../tasks/resource-visibility'
import { WORK_ACCESS_COLUMNS } from './work-rows'
import { scopeClause } from '../scope'
import { works } from './schema'
import { recordThreadMentions } from '../activity/mentions'
import {
  applyThreadCommand,
  creatorKeyOf,
  insertThread,
  readComments,
  reviewOf,
  threadsUpdatedAt,
  type ThreadSubject,
} from '../comments/comment-threads'


const stateRowSchema = z.object({ organization_id: z.string(), title: z.string().nullable() })

interface WorkCommentState {
  organizationId: string
  title: string
}

function threadsOf(organizationId: string, workId: string): ThreadSubject {
  return { organizationId, kind: 'work', id: workId }
}

async function commentState(db: Db, scope: RecordScope, workId: string, condition: SQL = sql`1 = 1`): Promise<WorkCommentState | null> {
  const row = stateRowSchema.nullish().parse(await db.get(sql`
    SELECT organization_id, title FROM ${works}
    WHERE id = ${workId} AND ${scopeClause(scope)} AND ${condition}
  `))
  if (!row) return null
  return { organizationId: row.organization_id, title: row.title || 'Untitled' }
}

async function annotationsOf(db: Db, workId: string, state: WorkCommentState): Promise<WorkAnnotations> {
  const subject = threadsOf(state.organizationId, workId)
  return {
    version: 1,
    workId,
    comments: await readComments(db, subject),
    updatedAt: await threadsUpdatedAt(db, subject),
  }
}

export async function loadWorkAnnotations(scope: RecordScope, workId: string): Promise<WorkAnnotations | null> {
  const db = getDatabase()
  const state = await commentState(db, scope, workId)
  return state ? annotationsOf(db, workId, state) : null
}

export async function readWorkAnnotations(actor: Actor, workId: string): Promise<WorkAnnotations | null> {
  const db = getDatabase()
  const state = await commentState(db, recordScopeOf(actor.principal), workId, workspaceResourceVisibility(actor.principal, 'work', WORK_ACCESS_COLUMNS))
  return state ? annotationsOf(db, workId, state) : null
}

export async function applyWorkComment(
  scope: RecordScope,
  workId: string,
  command: WorkCommentCommand,
  actor: CommentActor,
): Promise<WorkAnnotations> {
  const next = await getDatabase().transaction(async (db) => {
    const state = await commentState(db, scope, workId, sql`location IS NULL`)
    if (!state) throw new Error(`Work not found: ${workId}`)
    const change = await applyThreadCommand(db, threadsOf(state.organizationId, workId), command, actor)
    await recordThreadMentions(db, state.organizationId, { kind: 'work', id: workId, title: state.title }, actor.by, change.before, change.after)
    return annotationsOf(db, workId, state)
  })
  notifyAnnotationsChanged({ kind: 'work', targetId: workId })
  return next
}

export async function importWorkAnnotations(db: Db, organizationId: string, workId: string, annotations: WorkAnnotations): Promise<void> {
  const subject = threadsOf(organizationId, workId)
  for (const comment of annotations.comments) {
    const author = comment.author ?? { kind: 'system' as const }
    await insertThread(db, subject, {
      threadId: comment.id,
      body: comment.comment,
      author,
      createdBy: creatorKeyOf(author),
      createdAt: comment.createdAt,
      review: reviewOf(comment),
    })
  }
}
