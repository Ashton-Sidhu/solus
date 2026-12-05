import { createWork, loadWork } from './works'
import { Work, WorkVersionConflictError } from './work'
import { workPreview } from '@solus/contracts/work-preview'
import { linkSessionOutput, linkTask } from '../tasks/task-attachments'
import { PermanentApplyError, registerOutboxApplier } from '../../sync/outbox/outbox-store'
import { createLogger } from '../../logger'
import { agentAttribution } from '../stored-attribution'
import type { OutboxOp, WorkUpdateOpPayload } from '@solus/contracts/outbox-types'
import { z } from 'zod'
import { agentIdSchema } from '@solus/contracts/types'

const log = createLogger('folio', 'work-applier.ts')
const workCreatePayloadSchema = z.object({
  issueId: z.string().optional(),
  title: z.string(),
  docType: z.enum(['doc', 'slides', 'artifact']),
  content: z.string(),
  agentProvider: agentIdSchema.optional(),
  originSessionId: z.string().optional(),
  cwd: z.string().optional(),
  linkToSessionTask: z.boolean().optional(),
})
const workUpdatePayloadSchema = z.object({
  issueId: z.string().optional(),
  content: z.string(),
  title: z.string().optional(),
  expectedContentVersion: z.number().int().min(0),
})


async function permanentOnRefusal<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (error) {
    if (error instanceof WorkVersionConflictError) throw new PermanentApplyError(error.message)
    throw error
  }
}

export function registerWorkOutboxApplier(): void {
  registerOutboxApplier('works', async (op: OutboxOp, { organizationId, ownerKey }) => {
    if (op.name === 'create') {
      const payload = workCreatePayloadSchema.parse(op.payload)
      const existing = await loadWork(organizationId, op.resourceId)
      if (!existing) {
        await permanentOnRefusal(() => createWork(
          organizationId,
          payload.title,
          payload.docType,
          payload.content,
          workPreview(payload.docType, payload.content),
          payload.originSessionId ?? op.sessionId,
          payload.agentProvider ?? 'claude-code',
          payload.cwd ?? '~',
          op.resourceId,
          agentAttribution(payload.originSessionId ?? op.sessionId, payload.agentProvider),
          ownerKey,
        ))
      }
      const originSessionId = payload.originSessionId ?? op.sessionId
      const link = payload.issueId
        ? linkTask(organizationId, payload.issueId, {
            kind: 'work',
            targetScope: '',
            targetKey: op.resourceId,
            title: payload.title,
            originSessionId: originSessionId ?? null,
          }, agentAttribution(op.sessionId))
        : payload.linkToSessionTask && originSessionId
          ? linkSessionOutput(organizationId, originSessionId, { kind: 'work', targetKey: op.resourceId, title: payload.title })
          : null
      await link?.catch((error) => {
        log.warn('work_op_task_link_failed', {
          opId: op.id,
          issueId: payload.issueId ?? null,
          workId: op.resourceId,
          error: error instanceof Error ? error.message : String(error),
        })
      })
      return
    }
    if (op.name === 'update') {
      const parsed = workUpdatePayloadSchema.safeParse(op.payload)
      if (!parsed.success) throw new PermanentApplyError(`The update of work ${op.resourceId} names no content version it read.`)
      const payload: WorkUpdateOpPayload = parsed.data
      const work = await Work.find(organizationId, op.resourceId)
      if (!work) {
        throw new PermanentApplyError(`Work ${op.resourceId} no longer exists on its owner host.`)
      }
      await permanentOnRefusal(() => work.updateContent({
        content: payload.content,
        title: payload.title,
        expectedContentVersion: payload.expectedContentVersion,
        author: agentAttribution(op.sessionId),
        reason: 'agent',
      }))
      return
    }
    throw new Error(`Unknown works outbox op "${op.name}".`)
  })
}
