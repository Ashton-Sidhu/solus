
import { z } from 'zod'
import type { PlanComment, PlanCommentReply, WorkAnnotations } from './types'
import { sameUser, userKey, type Attribution } from './user'

const commentIdSchema = z.string().min(1)
const commentPinSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })

export const newWorkCommentSchema = z.object({
  id: commentIdSchema,
  selectedText: z.string(),
  comment: z.string().min(1),
  textOffset: z.number().int().min(0).optional(),
  pin: commentPinSchema.optional(),
})
export type NewWorkComment = z.infer<typeof newWorkCommentSchema>

export const workCommentCommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('add'), comment: newWorkCommentSchema }),
  z.object({ kind: z.literal('edit'), commentId: commentIdSchema, text: z.string().min(1) }),
  z.object({ kind: z.literal('delete'), commentId: commentIdSchema }),
  z.object({ kind: z.literal('reply'), commentId: commentIdSchema, reply: z.object({ id: commentIdSchema, text: z.string().min(1) }) }),
  z.object({ kind: z.literal('resolve'), commentId: commentIdSchema, resolved: z.boolean() }),
  z.object({ kind: z.literal('read'), commentId: commentIdSchema }),
  z.object({ kind: z.literal('resolve-open') }),
])
export type WorkCommentCommand = z.infer<typeof workCommentCommandSchema>

export interface CommentActor {
  by: Attribution
  canModerate: boolean
  now: number
}

export const COMMENT_COMMAND_ERROR_CODES = ['FORBIDDEN', 'NOT_FOUND', 'CONFLICT'] as const
export type CommentCommandErrorCode = (typeof COMMENT_COMMAND_ERROR_CODES)[number]

export class CommentCommandError extends Error {
  constructor(readonly code: CommentCommandErrorCode, message: string) {
    super(message)
    this.name = 'CommentCommandError'
  }
}

export function mayChangeThread(comment: PlanComment, actor: CommentActor): boolean {
  if (actor.canModerate) return true
  const author = comment.author
  if (author?.kind === 'agent' || author?.kind === 'automation') return true
  return author?.kind === 'user' && actor.by.kind === 'user' && sameUser(author.user.id, actor.by.user.id)
}

function readerKey(actor: CommentActor): string | null {
  return actor.by.kind === 'user' ? userKey(actor.by.user.id) : null
}

export function applyWorkCommand(annotations: WorkAnnotations, command: WorkCommentCommand, actor: CommentActor): WorkAnnotations {
  return { ...annotations, comments: applyCommentCommand(annotations.comments, command, actor) }
}

export function applyCommentCommand(comments: readonly PlanComment[], command: WorkCommentCommand, actor: CommentActor): PlanComment[] {
  if (command.kind === 'add') {
    if (comments.some((c) => c.id === command.comment.id)) throw new CommentCommandError('CONFLICT', `Thread ${command.comment.id} already exists.`)
    const created: PlanComment = { ...command.comment, author: actor.by, createdAt: actor.now }
    const reader = readerKey(actor)
    if (reader) created.readBy = [{ userId: reader, readAt: actor.now }]
    else created.readAt = actor.now
    return [...comments, created]
  }
  if (command.kind === 'resolve-open') return comments.map((c) => (c.resolvedAt === undefined ? resolved(c, actor) : c))
  const index = comments.findIndex((c) => c.id === command.commentId)
  if (index === -1) throw new CommentCommandError('NOT_FOUND', `No thread ${command.commentId}.`)
  const current = comments[index]!
  const next = [...comments]
  switch (command.kind) {
    case 'edit':
      if (!mayChangeThread(current, actor)) throw new CommentCommandError('FORBIDDEN', 'Only the person who wrote a comment may edit it.')
      next[index] = { ...current, comment: command.text }
      return next
    case 'delete':
      if (!mayChangeThread(current, actor)) throw new CommentCommandError('FORBIDDEN', 'Only the person who wrote a comment may delete it.')
      next.splice(index, 1)
      return next
    case 'reply': {
      if (current.replies?.some((r) => r.id === command.reply.id)) throw new CommentCommandError('CONFLICT', `Reply ${command.reply.id} already exists.`)
      const reply: PlanCommentReply = { id: command.reply.id, author: actor.by, text: command.reply.text, createdAt: actor.now }
      next[index] = { ...withReadMark(current, actor), replies: [...(current.replies ?? []), reply] }
      return next
    }
    case 'resolve': {
      if (command.resolved) {
        next[index] = resolved(current, actor)
      } else {
        const reopened: PlanComment = { ...current }
        delete reopened.resolvedAt
        delete reopened.resolvedBy
        next[index] = reopened
      }
      return next
    }
    case 'read':
      next[index] = withReadMark(current, actor)
      return next
  }
}

function withReadMark(comment: PlanComment, actor: CommentActor): PlanComment {
  const userId = readerKey(actor)
  if (!userId) return { ...comment, readAt: actor.now }
  const others = (comment.readBy ?? []).filter((mark) => mark.userId !== userId)
  return { ...comment, readBy: [...others, { userId, readAt: actor.now }] }
}

function resolved(comment: PlanComment, actor: CommentActor): PlanComment {
  return { ...comment, resolvedAt: actor.now, resolvedBy: actor.by }
}
