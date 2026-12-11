import { createWork, loadWork } from './works'
import { Work, WorkVersionConflictError } from './work'
import { workPreview } from '@solus/contracts/work-preview'
import { linkSessionOutput, linkTask } from '../tasks/task-attachments'
import { PermanentApplyError, registerOutboxApplier } from '../../sync/outbox/outbox-store'
import { createLogger } from '../../logger'
import { attributionOf, ownerKeyOf, type Actor } from '../../admission/actor'
import { authorize } from '../../admission/access-policy'
import { ANY_ORGANIZATION, organizationForNew, recordScopeOf } from '../../admission/principal'
import type { ShareManager } from '../../sharing/share-manager'
import { getSessionRecord } from '../sessions/session-records'
import type { OutboxOp, WorkUpdateOpPayload } from '@solus/contracts/outbox-types'
import { z } from 'zod'
import { agentIdSchema, type AgentId } from '@solus/contracts/types'
import type { ShareResource } from '@solus/contracts/sharing'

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

export function registerWorkOutboxApplier(shares: ShareManager): void {
  const mayEdit = async (actor: Actor, resource: ShareResource) =>
    !await authorize(actor.principal, 'edit', resource, { name: 'outboxApply', resources: shares })

  registerOutboxApplier('works', async (op: OutboxOp, actor: Actor) => {
    const work: ShareResource = { kind: 'work', id: op.resourceId }
    const noEditableWork = () => new PermanentApplyError(`No work "${op.resourceId}" that you can edit is on this host.`)
    const agent = (provider?: AgentId) => attributionOf(actor, op.sessionId ? { sessionId: op.sessionId, provider } : undefined)
    if (op.name === 'create') {
      const payload = workCreatePayloadSchema.parse(op.payload)
      const namedSessionId = payload.originSessionId ?? op.sessionId
      const isSessionOfAnother = !!namedSessionId && !!await getSessionRecord(ANY_ORGANIZATION, namedSessionId)
        && !await mayEdit(actor, { kind: 'session', id: namedSessionId })
      const originSessionId = isSessionOfAnother ? undefined : namedSessionId
      const organizationId = organizationForNew(actor.principal)
      if (await loadWork(ANY_ORGANIZATION, op.resourceId)) {
        if (!await mayEdit(actor, work)) throw noEditableWork()
      } else {
        await permanentOnRefusal(() => createWork(
          organizationId,
          payload.title,
          payload.docType,
          payload.content,
          workPreview(payload.docType, payload.content),
          originSessionId,
          payload.agentProvider ?? 'claude-code',
          payload.cwd ?? '~',
          op.resourceId,
          agent(payload.agentProvider),
          ownerKeyOf(actor) ?? undefined,
        ))
        await shares.shareWithOrganization(work, actor.principal)
      }
      const link = payload.issueId
        ? linkTask(organizationId, payload.issueId, {
            kind: 'work',
            targetScope: '',
            targetKey: op.resourceId,
            title: payload.title,
            originSessionId: originSessionId ?? null,
          }, agent(payload.agentProvider))
        : payload.linkToSessionTask && originSessionId
          ? linkSessionOutput(recordScopeOf(actor.principal), originSessionId, { kind: 'work', targetKey: op.resourceId, title: payload.title })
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
      const stored = await mayEdit(actor, work) ? await Work.find(recordScopeOf(actor.principal), op.resourceId) : null
      if (!stored) throw noEditableWork()
      await permanentOnRefusal(() => stored.updateContent({
        content: payload.content,
        title: payload.title,
        expectedContentVersion: payload.expectedContentVersion,
        author: agent(),
        reason: 'agent',
      }))
      return
    }
    throw new Error(`Unknown works outbox op "${op.name}".`)
  })
}
