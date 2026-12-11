import { z } from 'zod'
import type { OutboxOp } from '@solus/contracts/outbox-types'
import { ISSUE_COMMENT_AUDIENCES, ISSUES_AUTH_ERROR_PREFIX } from '@solus/contracts/task-types'
import { attributionSchema } from '@solus/contracts/user'
import { parseIssueKey } from '@solus/contracts/task-sources'
import { PermanentApplyError, registerOutboxApplier } from '../../sync/outbox/outbox-store'
import { attributionOf, type Actor } from '../../admission/actor'
import { classifyProviderFailure } from './providers/failures'
import { commentOnTask, moveTaskToStatus } from './task'

const taskCommentPayloadSchema = z.object({
  body: z.string(),
  author: attributionSchema,
  originSessionId: z.string().optional(),
  audience: z.enum(ISSUE_COMMENT_AUDIENCES).optional(),
})
const taskStatusPayloadSchema = z.object({ status: z.string() })

async function refuseWithoutAccess<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (error) {
    const { health, message } = classifyProviderFailure(error)
    const isSignInNeeded = message.startsWith(ISSUES_AUTH_ERROR_PREFIX)
    if (health === 'error' && !isSignInNeeded) throw error
    throw new PermanentApplyError(isSignInNeeded ? message.slice(ISSUES_AUTH_ERROR_PREFIX.length) : message)
  }
}

export function registerTaskOutboxApplier(): void {
  registerOutboxApplier('tasks', async (op: OutboxOp, actor: Actor) => {
    if (!parseIssueKey(op.resourceId)) throw new PermanentApplyError(`"${op.resourceId}" is not a task of GitHub or Jira.`)
    if (op.name === 'comment' || op.name === 'comment-with-audience') {
      const payload = taskCommentPayloadSchema.parse(op.payload)
      if ((op.name === 'comment-with-audience') !== (payload.audience !== undefined)) {
        throw new PermanentApplyError('The task comment operation does not match its audience.')
      }
      const originSessionId = payload.originSessionId ?? op.sessionId
      const agent = payload.author.kind === 'agent' ? payload.author : undefined
      await refuseWithoutAccess(() => commentOnTask(actor, op.resourceId, {
        id: op.id,
        body: payload.body,
        audience: payload.audience,
        by: attributionOf(actor, originSessionId ? { sessionId: originSessionId, provider: agent?.provider, title: agent?.title } : undefined),
        originSessionId: originSessionId ?? null,
      }, { refuseWithoutAccess: true }))
      return
    }
    if (op.name === 'set-status') {
      const { status } = taskStatusPayloadSchema.parse(op.payload)
      await refuseWithoutAccess(() => moveTaskToStatus(actor, op.resourceId, status))
      return
    }
    throw new Error(`Unknown tasks outbox op "${op.name}".`)
  })
}
