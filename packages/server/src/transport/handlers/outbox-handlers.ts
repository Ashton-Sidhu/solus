import { applyOutboxOps, listOutboxOps, settleOutboxOps } from '../../sync/outbox/outbox-store'
import type { SolusServer } from '../server'

export function registerOutboxHandlers(server: SolusServer): void {
  server.register('outboxList', (_args, ctx) => listOutboxOps(ctx.actor))

  server.register('outboxAck', (args, ctx) => {
    const [appliedIds, failures] = args
    return settleOutboxOps(ctx.actor, appliedIds, failures ?? [])
  })

  server.register('outboxApply', (args, ctx) => {
    const [ops] = args
    return applyOutboxOps(ops, ctx.actor)
  })
}
