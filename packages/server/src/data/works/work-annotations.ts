import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDatabase, type Db } from '../../db/database'
import type { WorkAnnotations } from '@solus/contracts/types'
import type { CommentActor, WorkCommentCommand } from '@solus/contracts/comment-commands'
import { notifyAnnotationsChanged } from '../../annotations/annotation-events'
import type { RecordScope } from '../../admission/principal'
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

/**
 * A work's comments (docs/plans/multiplayer-comments.md): its threads are
 * `comment_threads` rows under the work.
 */

const stateRowSchema = z.object({ organization_id: z.string() })

interface WorkCommentState {
  organizationId: string
}

function threadsOf(organizationId: string, workId: string): ThreadSubject {
  return { organizationId, kind: 'work', id: workId }
}

/**
 * The work's organization: the work's own
 * organization (organization-scope §3, owned children inherit). A work outside
 * the scope, or one that does not exist, has none. A write needs the work here:
 * a moved work's comments are read, never changed.
 */
async function commentState(db: Db, scope: RecordScope, workId: string, forWrite = false): Promise<WorkCommentState | null> {
  const here = forWrite ? sql` AND location IS NULL` : sql``
  const row = stateRowSchema.nullish().parse(await db.get(sql`
    SELECT organization_id FROM ${works}
    WHERE id = ${workId} AND ${scopeClause(scope)}${here}
  `))
  if (!row) return null
  return { organizationId: row.organization_id }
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

/** The work's threads; null for a work not in scope. */
export async function loadWorkAnnotations(scope: RecordScope, workId: string): Promise<WorkAnnotations | null> {
  const db = getDatabase()
  const state = await commentState(db, scope, workId)
  return state ? annotationsOf(db, workId, state) : null
}

/**
 * One person's change to a work's threads (docs/plans/multiplayer-comments.md).
 * The command is applied to the one thread it names, against the version it was
 * read at: two people commenting at once each land beside the other's result
 * instead of over it. Everyone who can open the work is told, so their rails
 * re-read. A person a message first mentions is recorded as `mentioned` activity.
 */
export async function applyWorkComment(
  scope: RecordScope,
  workId: string,
  command: WorkCommentCommand,
  actor: CommentActor,
): Promise<WorkAnnotations> {
  const next = await getDatabase().transaction(async (db) => {
    const state = await commentState(db, scope, workId, true)
    if (!state) throw new Error(`Work not found: ${workId}`)
    const change = await applyThreadCommand(db, threadsOf(state.organizationId, workId), command, actor)
    await recordThreadMentions(db, state.organizationId, { kind: 'work', id: workId }, actor.by, change.before, change.after)
    return annotationsOf(db, workId, state)
  })
  notifyAnnotationsChanged({ kind: 'work', targetId: workId })
  return next
}

/**
 * A transferred work's comments, written under the work that was just made in
 * `organizationId` (`importWorkFromHost`): every thread as it was, in its order.
 * The threads are new rows under a new work,
 * so there is no copy here they could be stale against.
 */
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
