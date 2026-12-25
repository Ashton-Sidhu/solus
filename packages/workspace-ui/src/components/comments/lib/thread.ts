import type { PlanComment, PlanCommentReply } from '@solus/contracts/types'
import { attributionLabel, sameUser, userKey, type Attribution, type User, type UserId } from '@solus/contracts/user'

export interface CommentReader {
  userId: UserId | null
  isSingleReader: boolean
}

export const SINGLE_READER: CommentReader = { userId: null, isSingleReader: true }

type ThreadMessage = Pick<PlanComment, 'author'>

export function isAgentMessage(message: ThreadMessage): boolean {
  return !!message.author && message.author.kind !== 'user'
}

export function isOwnMessage(message: ThreadMessage, reader: CommentReader = SINGLE_READER): boolean {
  const author = message.author
  if (!author) return true
  if (author.kind !== 'user') return false
  if (reader.isSingleReader) return true
  return !!reader.userId && sameUser(author.user.id, reader.userId)
}

export function messageUser(message: ThreadMessage, reader: CommentReader = SINGLE_READER): User | null {
  const author = message.author
  if (author?.kind !== 'user' || isOwnMessage(message, reader)) return null
  return author.user
}

export function canChangeThread(comment: ThreadMessage, viewer: CommentReader & { canModerate: boolean }): boolean {
  if (viewer.canModerate) return true
  const kind = comment.author?.kind
  if (kind === 'agent' || kind === 'automation') return true
  return kind === 'user' && isOwnMessage(comment, viewer)
}

export function isResolved(c: Pick<PlanComment, 'resolvedAt'>): boolean {
  return c.resolvedAt !== undefined
}

export function isUnread(c: PlanComment, reader: CommentReader = SINGLE_READER): boolean {
  const selfKey = reader.userId ? userKey(reader.userId) : null
  const readAt = Math.max(c.readAt ?? 0, ...(c.readBy ?? []).filter((mark) => mark.userId === selfKey).map((mark) => mark.readAt))
  const fromOthers = (message: ThreadMessage): boolean => {
    if (isAgentMessage(message)) return true
    return !reader.isSingleReader && !!reader.userId && !isOwnMessage(message, reader)
  }
  const messages = [
    ...(fromOthers(c) ? [c.createdAt ?? 0] : []),
    ...(c.replies ?? []).filter(fromOthers).map((r) => r.createdAt),
  ]
  return messages.some((at) => at > readAt)
}

export function openThreads(comments: PlanComment[]): PlanComment[] {
  return comments.filter((c) => !isResolved(c))
}

export function resolvedThreads(comments: PlanComment[]): PlanComment[] {
  return comments.filter(isResolved)
}

export interface VisibleReplies {
  earlierCount: number
  shown: PlanCommentReply[]
}

export function visibleReplies(c: PlanComment): VisibleReplies {
  const replies = c.replies ?? []
  if (replies.length <= 2) return { earlierCount: 0, shown: replies }
  return { earlierCount: replies.length - 2, shown: replies.slice(-2) }
}

export function showsAuthor(shown: PlanCommentReply[], index: number): boolean {
  if (index === 0) return true
  return speakerKey(shown[index].author) !== speakerKey(shown[index - 1].author)
}

function speakerKey(author: Attribution | undefined): string {
  switch (author?.kind) {
    case undefined: return 'unstamped'
    case 'user': return `user:${userKey(author.user.id)}`
    case 'agent': return `agent:${author.sessionId}`
    case 'automation': return `automation:${author.automationId}`
    case 'service': return `service:${author.installationId}`
    case 'upstream': return `upstream:${author.provider}`
    case 'system': return 'system'
  }
}

export function authorLabel(message: ThreadMessage, reader: CommentReader = SINGLE_READER): string {
  if (message.author && isAgentMessage(message)) return attributionLabel(message.author)
  return messageUser(message, reader)?.displayName ?? 'You'
}
