import type { ExchangeUpdate, PlanDecision } from '@solus/contracts/session-exchange'
import type { HeadlessPromptRequest, HeadlessSessionRequest } from '@solus/contracts/types'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { getSessionRecord } from '../../data/sessions/session-records'
import { createLogger } from '../../logger'
import { hostDisplayName } from '../../platform/host-display-name'
import type { Actor } from '../../admission/actor'
import { isOpenExchange, type Exchange } from './exchange'
import { attachToPrompt, uploadTo } from './prompt-attachments'
import type { RemoteHost } from './remote-hosts'
import { copyRemoteSessionTree } from './remote-session-copies'
import type { OrchestratedRuntime, Prompted, SendOrder, SessionHost, SessionStart, SpawnOrder } from './session-orders'

const log = createLogger('orchestration', 'remote-session-host.ts')

/** What the sender role does with what another host says about its exchanges. */
export interface ExchangeMirror {
  /** The sender's open exchanges whose session runs on this host. */
  open(): Exchange[]
  /** The host says where one exchange stands. */
  updated(update: ExchangeUpdate): void
  /** The host does not hold the exchange: no result will come for it. */
  lost(exchange: Exchange): void
}

/**
 * Another host, as the place that runs sessions for senders of this host
 * (docs/plans/session-exchanges-on-session-host.md). It does over that host's
 * API what `SessionExchanges` does on this host, so the sender role does not
 * know which of the two it uses. That host keeps each exchange and says where
 * it stands with `exchange.updated`; this class gives each update to the
 * sender role, and reads the exchanges again when the connection comes back.
 */
export class RemoteSessionHost implements SessionHost {
  /** Exchange → the end of this host's copy of its session's tree. */
  private readonly treeCopies = new Map<string, () => void>()
  /** Exchanges whose message is on its way: the other host may not hold them yet. */
  private readonly sending = new Set<string>()
  private readonly unsubscribe: Array<() => void>

  constructor(
    readonly host: RemoteHost,
    private readonly runtime: Pick<OrchestratedRuntime, 'turnOrganization' | 'codebase'>,
    private readonly mirror: ExchangeMirror,
  ) {
    this.unsubscribe = [
      host.events.subscribe('exchange.updated', (update) => this.mirror.updated(update)),
      // A new connection is a new client there: it reads what it missed, and hears the rest.
      host.onReconnected(() => { void this.resync() }),
    ]
  }

  async start(exchange: Exchange | null, order: SpawnOrder, start: SessionStart): Promise<void> {
    const { host } = this
    const request: HeadlessSessionRequest = {
      sessionId: start.sessionId,
      prompt: order.prompt,
      provider: order.provider,
      modelId: order.modelId,
      reasoningEffort: order.reasoningEffort,
      contextWindow: order.contextWindow,
      cwd: order.cwd,
      permissionMode: order.permissionMode,
    }
    // An outside app's work names no session: that host records the person who started it.
    if (start.senderSessionId) request.startedBy = { kind: 'session', hostLabel: hostDisplayName(), sessionId: start.senderSessionId }
    if (order.worktreeBaseBranch) request.worktreeBaseBranch = order.worktreeBaseBranch
    if (order.isolation) request.isolation = order.isolation
    if (order.title) request.title = order.title
    if (exchange) request.exchange = { exchangeId: exchange.exchangeId, sender: exchange.senderSessionId }
    if (request.exchange && start.place) request.exchange.place = { rootSessionId: start.place.rootSessionId, depth: start.place.depth }
    // Every session a session started is in its sender's tree, an independent one
    // too, so this host keeps a copy of it under the sender.
    if (exchange && start.senderSessionId) this.copyTree(exchange.exchangeId, start.sessionId, start.senderSessionId)
    await this.sent(start.exchangeId, async () => {
      // A child works for its parent's organization; that host admits it as a prompt in that organization.
      const organizationId = start.senderSessionId ? await this.runtime.turnOrganization(start.senderSessionId) : undefined
      if (organizationId) request.organizationId = organizationId
      // That host gets the full record of the codebase: it has no other way to read it (docs/plans/codebases.md §6).
      const codebase = order.codebaseId ? await this.runtime.codebase(order.codebaseId, start.senderSessionId) : null
      if (codebase) request.codebase = codebase
      Object.assign(request, await attachToPrompt(order.prompt, order.attachments, uploadTo(host), start.exchangeId))
      await host.call('the session start', () => host.api.createHeadlessSession(request))
    })
    log.info('remote_session_started', { exchangeId: start.exchangeId, sessionId: start.sessionId, hostId: host.hostId })
  }

  async prompt(exchange: Exchange, message: SendOrder): Promise<Prompted> {
    const { host } = this
    const { exchangeId, targetSessionId } = exchange
    // A delegate this host keeps a copy of stays current while the message runs.
    const parentSessionId = (await getSessionRecord(ANY_ORGANIZATION, targetSessionId))?.parentSessionId
    if (parentSessionId) this.copyTree(exchangeId, targetSessionId, parentSessionId)
    const result = await this.sent(exchangeId, async () => {
      const request: HeadlessPromptRequest = {
        sessionId: targetSessionId,
        delivery: message.delivery,
        promptId: exchangeId,
        sender: exchange.senderSessionId,
        ...await attachToPrompt(message.prompt, message.attachments, uploadTo(host), exchangeId),
      }
      if (message.permissionMode) request.permissionMode = message.permissionMode
      if (message.model) request.model = message.model
      if (message.releaseRateLimit) request.releaseRateLimit = true
      return host.call('the prompt', () => host.api.promptHeadlessSession(request))
    })
    log.info('remote_session_prompted', { exchangeId, sessionId: targetSessionId, hostId: host.hostId, disposition: result.disposition })
    return result
  }

  /** Asks that host to stop the session. The stopped turn settles as interrupted, as an update says. */
  async stop(targetSessionId: string): Promise<boolean> {
    try {
      await this.host.call('the stop', () => this.host.api.stopSession(targetSessionId))
      return true
    } catch (error) {
      log.warn('remote_stop_failed', { sessionId: targetSessionId, hostId: this.host.hostId, error: String(error) })
      return false
    }
  }

  releaseRateLimit(targetSessionId: string): Promise<boolean> {
    return this.host.call('the rate-limit release', () => this.host.api.releaseSessionRateLimit(targetSessionId))
  }

  decidePlan(targetSessionId: string, decision: 'approve' | 'request_changes', _actor: Actor, comment?: string): Promise<PlanDecision> {
    // That host records the decision for the person of this connection.
    return this.host.call('the plan decision', () => this.host.api.decidePendingPlan(targetSessionId, decision, comment))
  }

  /** The exchange has its result: this host stops following its session's tree. */
  settled(exchangeId: string): void {
    this.treeCopies.get(exchangeId)?.()
    this.treeCopies.delete(exchangeId)
  }

  /** Reads where each open exchange stands on that host, after this host
   *  restarted or the connection came back. */
  async resync(): Promise<void> {
    const bySession = new Map<string, Exchange[]>()
    for (const exchange of this.mirror.open()) {
      if (this.sending.has(exchange.exchangeId)) continue
      const exchanges = bySession.get(exchange.targetSessionId)
      if (exchanges) exchanges.push(exchange)
      else bySession.set(exchange.targetSessionId, [exchange])
    }
    for (const [sessionId, exchanges] of bySession) {
      try {
        const updates = await this.host.call('the exchange read', () => this.host.api.readSessionExchanges(sessionId, exchanges.map((exchange) => exchange.exchangeId)))
        for (const update of updates) this.mirror.updated(update)
        const held = new Set(updates.map((update) => update.exchangeId))
        for (const exchange of exchanges) {
          if (!held.has(exchange.exchangeId) && isOpenExchange(exchange) && !this.sending.has(exchange.exchangeId)) this.mirror.lost(exchange)
        }
      } catch (error) {
        // The exchanges stay open: the next connection reads them again.
        log.warn('remote_exchange_read_failed', { sessionId, hostId: this.host.hostId, error: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  close(): void {
    for (const unsubscribe of this.unsubscribe) unsubscribe()
    for (const stop of this.treeCopies.values()) stop()
    this.treeCopies.clear()
  }

  private copyTree(exchangeId: string, sessionId: string, parentSessionId: string): void {
    if (!this.treeCopies.has(exchangeId)) this.treeCopies.set(exchangeId, copyRemoteSessionTree(this.host, sessionId, parentSessionId))
  }

  /** Runs one send. A read of the exchanges in the meantime does not take the
   *  message for lost because that host does not hold it yet. */
  private async sent<Result>(exchangeId: string, send: () => Promise<Result>): Promise<Result> {
    this.sending.add(exchangeId)
    try {
      return await send()
    } catch (error) {
      this.settled(exchangeId)
      throw error
    } finally {
      this.sending.delete(exchangeId)
    }
  }
}
