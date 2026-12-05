import type { PlanComment } from '@solus/contracts/types'
import type { Attribution } from '@solus/contracts/user'


export function stampComments(threads: readonly PlanComment[], by: Attribution): PlanComment[] {
  return threads.map((thread) => {
    const needsStamp = !thread.author
      || (thread.resolvedAt !== undefined && !thread.resolvedBy)
      || (thread.replies?.some((reply) => !reply.author) ?? false)
    if (!needsStamp) return thread
    const stamped: PlanComment = { ...thread, author: thread.author ?? by }
    if (stamped.resolvedAt !== undefined) stamped.resolvedBy ??= by
    if (thread.replies) stamped.replies = thread.replies.map((reply) => (reply.author ? reply : { ...reply, author: by }))
    return stamped
  })
}
