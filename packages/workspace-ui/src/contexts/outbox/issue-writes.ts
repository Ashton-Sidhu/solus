import { z } from 'zod'
import type { OutboxOp } from '@solus/contracts/outbox-types'

const issuePayloadSchema = z.object({ issueId: z.string() })

const WRITE_LABELS = new Map([
  ['tasks:comment', 'A comment'],
  ['tasks:comment-with-audience', 'A comment'],
  ['tasks:set-status', 'A status change'],
  ['works:create', 'A new work'],
  ['works:update', 'A change to a work'],
])

export function issueOfWrite(op: OutboxOp): string | undefined {
  return op.domain === 'tasks' ? op.resourceId : issuePayloadSchema.safeParse(op.payload).data?.issueId
}

export function failedWriteText(op: OutboxOp): string {
  return `${WRITE_LABELS.get(`${op.domain}:${op.name}`) ?? 'An update'} was not delivered: ${op.error ?? 'unknown reason'}`
}
