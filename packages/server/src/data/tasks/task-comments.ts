import { sql } from 'drizzle-orm'
import { ulid } from '@solus/contracts/ulid'
import type { IssueComment, IssueCommentAudience } from '@solus/contracts/task-types'
import type { Attribution } from '@solus/contracts/user'
import type { Db } from '../../db/database'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { hostUserKey } from '../../host/host-user'
import {
  creatorKeyOf,
  deleteThread,
  insertThread,
  newestThreadCreatedAt,
  readExternalThread,
  readThread,
  readThreads,
  updateThread,
  type ThreadRecord,
  type ThreadSubject,
} from '../comments/comment-threads'
import { database, normalizedOptional } from './task-store'
import type { ProviderComment } from './providers/types'


export function taskThreads(taskId: string): ThreadSubject {
  return { organizationId: LOCAL_ORGANIZATION_ID, kind: 'issue', id: taskId }
}

function taskCommentOf(taskId: string, thread: ThreadRecord): IssueComment {
  const comment: IssueComment = { id: thread.threadId, issueId: taskId, body: thread.body, createdAt: thread.createdAt }
  if (thread.review.issueCommentAudience) comment.audience = thread.review.issueCommentAudience
  if (thread.external) comment.providerCommentId = thread.external.id
  if (thread.author.kind === 'external') comment.externalAuthor = thread.author.name
  else comment.author = thread.author
  if (thread.originSessionId !== null) comment.originSessionId = thread.originSessionId
  if (thread.deliveryState === 'pending') {
    comment.unsent = true
    if (thread.review.sendError) comment.sendError = thread.review.sendError
  }
  return comment
}

export async function commentsForTask(taskId: string, db: Db = database()): Promise<IssueComment[]> {
  return (await readThreads(db, taskThreads(taskId))).map((thread) => taskCommentOf(taskId, thread))
}

export async function storeProviderComments(
  db: Db,
  taskId: string,
  comments: readonly ProviderComment[],
  commentsTruncated: boolean,
): Promise<void> {
  const subject = taskThreads(taskId)
  const onProvider = new Set(comments.map((comment) => comment.id))
  for (const comment of comments) {
    const held = await readExternalThread(db, subject, { scope: taskId, id: comment.id })
    if (!held) {
      await insertThread(db, subject, {
        threadId: ulid(comment.createdAt),
        body: comment.body,
        author: { kind: 'external', name: comment.author },
        createdBy: hostUserKey(),
        source: 'external',
        createdAt: comment.createdAt,
        deliveryState: 'sent',
        external: { scope: taskId, id: comment.id },
        ...(comment.audience && { review: { issueCommentAudience: comment.audience } }),
      })
    } else {
      const audience = comment.audience ?? held.review.issueCommentAudience
      if (held.body !== comment.body || audience !== held.review.issueCommentAudience) {
        await updateThread(db, subject, held.threadId, held.version, {
          body: comment.body,
          review: { ...held.review, issueCommentAudience: audience },
        })
      }
    }
  }
  if (commentsTruncated) return
  for (const thread of await readThreads(db, subject)) {
    if (thread.deliveryState !== 'sent' || !thread.external || onProvider.has(thread.external.id)) continue
    await deleteThread(db, subject, thread.threadId, sql`delivery_state = 'sent'`)
  }
}

export interface NewTaskComment {
  body: string
  audience?: IssueCommentAudience
  by: Attribution
  originSessionId?: string | null
  id?: string
}

export async function hasComment(taskId: string, commentId: string): Promise<boolean> {
  return !!(await readThread(database(), taskThreads(taskId), commentId))
}

export async function storeSentComment(taskId: string, input: NewTaskComment, sent: ProviderComment): Promise<string> {
  return database().transaction(async (db) => {
    const subject = taskThreads(taskId)
    const now = Math.max(sent.createdAt, await newestThreadCreatedAt(db, subject) + 1)
    const threadId = input.id ?? ulid(now)
    await insertThread(db, subject, {
      threadId,
      body: sent.body,
      author: input.by,
      createdBy: creatorKeyOf(input.by),
      originSessionId: normalizedOptional(input.originSessionId),
      createdAt: now,
      deliveryState: 'sent',
      external: { scope: taskId, id: sent.id },
      ...(sent.audience && { review: { issueCommentAudience: sent.audience } }),
    })
    return threadId
  })
}

export async function storeUnsentComment(taskId: string, input: NewTaskComment, sendError: string): Promise<string> {
  return database().transaction(async (db) => {
    const subject = taskThreads(taskId)
    const now = Math.max(Date.now(), await newestThreadCreatedAt(db, subject) + 1)
    const threadId = input.id ?? ulid(now)
    await insertThread(db, subject, {
      threadId,
      body: input.body,
      author: input.by,
      createdBy: creatorKeyOf(input.by),
      originSessionId: normalizedOptional(input.originSessionId),
      createdAt: now,
      deliveryState: 'pending',
      review: { sendError, issueCommentAudience: input.audience },
    })
    return threadId
  })
}

export async function requireUnsentComment(taskId: string, commentId: string): Promise<ThreadRecord> {
  const thread = await readThread(database(), taskThreads(taskId), commentId)
  if (!thread) throw new Error('This task comment no longer exists.')
  if (thread.deliveryState !== 'pending') throw new Error('This comment is on the provider already. Change or delete it there.')
  return thread
}

export async function markCommentSent(taskId: string, thread: ThreadRecord, sent: ProviderComment): Promise<void> {
  await updateThread(database(), taskThreads(taskId), thread.threadId, thread.version, {
    deliveryState: 'sent',
    external: { scope: taskId, id: sent.id },
    review: { issueCommentAudience: sent.audience },
  })
}

export async function markCommentFailed(taskId: string, thread: ThreadRecord, sendError: string): Promise<void> {
  await updateThread(database(), taskThreads(taskId), thread.threadId, thread.version, { review: { ...thread.review, sendError } })
}

export async function discardUnsentComment(taskId: string, commentId: string): Promise<boolean> {
  return deleteThread(database(), taskThreads(taskId), commentId, sql`delivery_state = 'pending'`)
}
