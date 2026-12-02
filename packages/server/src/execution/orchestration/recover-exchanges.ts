import type { OrchestrationItem } from '@solus/contracts/session-exchange'
import type { OrchestratedRuntime } from './session-orchestrator'
import { CHILD_INTERRUPTED_BY_RESTART } from './exchange-reports'
import { isOpenExchange, senderSessionOf, type Exchange } from './exchange'
import type { ExchangeLedger } from './exchange-ledger'
import type { ParentDelivery } from './parent-delivery'

/** Restore queued dependencies and reports before accepting new work. Provider
 * runs with an uncertain outcome are interrupted, never automatically retried. */
export function recoverExchanges(
  runtime: Pick<OrchestratedRuntime, 'queuedExchanges'>,
  ledger: ExchangeLedger,
  delivery: ParentDelivery,
  settle: (exchange: Exchange, outcome: 'interrupted', reply: string) => void,
  deliverReport: (exchange: Exchange, item: OrchestrationItem, hasReport: boolean) => void,
): void {
  const queues = runtime.queuedExchanges()
  const covered = new Set<string>()
  for (const queue of queues) {
    const entries = queue.reportExchangeIds.flatMap((exchangeId) => {
      const exchange = ledger.exchanges.get(exchangeId)
      if (!exchange?.report || !ledger.restoredExchangeIds.has(exchangeId)) return []
      covered.add(exchangeId)
      ledger.update(exchange, (draft) => { draft.deliveryState = 'queued'; draft.deliveryQueueId = queue.queueId })
      return [{ exchangeId, targetSessionId: exchange.targetSessionId,
        continuationExchangeIds: exchange.parentExchangeIds,
        item: { type: 'report' as const, report: exchange.report } }]
    })
    const sender = entries.length ? ledger.exchanges.get(entries[0]!.exchangeId)?.senderSessionId : undefined
    const senderSessionId = sender ? senderSessionOf(sender) : undefined
    if (senderSessionId) delivery.restore(senderSessionId, queue.queueId, entries)
  }
  for (const exchange of ledger.exchanges.values()) {
    if (!ledger.restoredExchangeIds.has(exchange.exchangeId) || !isOpenExchange(exchange)) continue
    // A session on another host did not stop with this host: that host says where its exchange stands.
    if (exchange.targetHostId) continue
    const queued = queues.find((queue) => queue.exchangeIds.includes(exchange.exchangeId) && !queue.started)
    if (queued) {
      ledger.update(exchange, (draft) => {
        draft.state = draft.state === 'waiting_for_children' ? 'waiting_for_children' : 'queued'
        draft.request = undefined
      })
    } else if (exchange.state !== 'waiting_for_children' || !ledger.hasChildren(exchange.exchangeId)) {
      exchange.revising = false
      settle(exchange, 'interrupted', CHILD_INTERRUPTED_BY_RESTART)
      covered.add(exchange.exchangeId)
    }
  }
  for (const exchange of ledger.exchanges.values()) {
    if (!ledger.restoredExchangeIds.has(exchange.exchangeId) || covered.has(exchange.exchangeId) || !exchange.report || exchange.deliveryState !== 'pending' && exchange.deliveryState !== 'queued') continue
    deliverReport(exchange, { type: 'report', report: exchange.report }, true)
  }
  ledger.restoredExchangeIds.clear()
}
