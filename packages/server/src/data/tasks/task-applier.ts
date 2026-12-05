import { z } from 'zod'
import type { OutboxOp } from '@solus/contracts/outbox-types'
import { ISSUE_COMMENT_AUDIENCES } from '@solus/contracts/task-types'
import { attributionSchema } from '@solus/contracts/user'
import { parseIssueKey } from '@solus/contracts/task-sources'
import { PermanentApplyError, registerOutboxApplier } from '../../sync/outbox/outbox-store'
import { commentOnTask, moveTaskToStatus } from './task'

const taskCommentPayloadSchema = z.object({
  body: z.string(),
  author: attributionSchema,
  originSessionId: z.string().optional(),
  audience: z.enum(ISSUE_COMMENT_AUDIENCES).optional(),
})
const taskStatusPayloadSchema = z.object({ status: z.string() })

export function registerTaskOutboxApplier(): void {
  registerOutboxApplier('tasks', async (op: OutboxOp, { organizationId }) => {
    if (!parseIssueKey(op.resourceId)) throw new PermanentApplyError(`"${op.resourceId}" is not a task of GitHub or Jira.`)
    if (op.name === 'comment' || op.name === 'comment-with-audience') {
      const payload = taskCommentPayloadSchema.parse(op.payload)
      if ((op.name === 'comment-with-audience') !== (payload.audience !== undefined)) {
        throw new PermanentApplyError('The task comment operation does not match its audience.')
      }
      await commentOnTask(organizationId, op.resourceId, {
        id: op.id,
        body: payload.body,
        audience: payload.audience,
        by: payload.author,
        originSessionId: payload.originSessionId ?? op.sessionId ?? null,
      })
      return
    }
    if (op.name === 'set-status') {
      await moveTaskToStatus(op.resourceId, taskStatusPayloadSchema.parse(op.payload).status)
      return
    }
    throw new Error(`Unknown tasks outbox op "${op.name}".`)
  })
}
