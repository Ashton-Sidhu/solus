import { cutText } from '@solus/contracts/text-cut'
import type { PrCommentActivityItem } from '@solus/contracts/providers'


export interface CommentReplyTarget {
  id: string
  author: string
  body: string
}

export function commentReplyTarget(comment: PrCommentActivityItem): CommentReplyTarget {
  return { id: comment.id, author: comment.author, body: comment.body }
}

export function replyPreviewText(target: CommentReplyTarget, maxLength = 80): string {
  const line = target.body
    .split('\n')
    .map((part) => part.replace(/^[>\s#*-]+/, '').trim())
    .find((part) => part.length > 0) ?? ''
  if (line.length <= maxLength) return line
  return `${cutText(line, maxLength - 1).trimEnd()}…`
}

export function quotedReplyBody(target: CommentReplyTarget, reply: string): string {
  const quoted = target.body.trim()
  const quote = quoted.length > 0
    ? quoted.split('\n').map((line) => (line.length > 0 ? `> ${line}` : '>')).join('\n')
    : ''
  const mention = `@${target.author}`
  const answer = reply.trim()
  const mentioned = new RegExp(`(^|\\s)${mention.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(answer)
  const body = mentioned ? answer : `${mention} ${answer}`
  return quote.length > 0 ? `${quote}\n\n${body}` : body
}
