import {
  ackOutboxOps,
  applyOutboxOps,
  listOutboxOps,
  markOutboxOpsFailed,
} from '../../sync/outbox/outbox-store'
import type { SolusServer } from '../server'

export function registerOutboxHandlers(server: SolusServer): void {
  server.register('outboxList', () => listOutboxOps())

  server.register('outboxAck', (args) => {
    const [appliedIds, failures] = args
    ackOutboxOps(appliedIds)
    markOutboxOpsFailed(failures ?? [])
  })

  server.register('outboxApply', (args) => {
    const [ops] = args
    return applyOutboxOps(ops)
  })
}
