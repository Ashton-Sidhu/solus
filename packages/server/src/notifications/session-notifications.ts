import { subjectKey } from '@solus/contracts/notifications'
import type { AgentId } from '@solus/contracts/types'
import { ANY_ORGANIZATION } from '../admission/principal'
import type { SessionAttentionChange, SessionAttentionEvent } from '../attention/session-attention'
import { notify, openSessionAsks, resolve, type OpenSessionAsk } from '../data/notifications/store'
import { activeThreadOf } from '../data/sessions/session-lineage'
import { SessionViewer, type SessionReadStateChange } from '../data/sessions/session-states'
import { getSessionRecord, organizationOfSession } from '../data/sessions/session-records'
import { agentAttribution } from '../data/stored-attribution'
import { getDatabase } from '../db/database'
import type { SessionRuntime } from '../execution/session-runtime'
import { hostUserKey } from '../host/host-user'
import { LOCAL_ORGANIZATION_ID } from '../host/machine-kind'
import { createLogger } from '../logger'

const log = createLogger('notifications', 'session-notifications.ts')

export interface SessionNotificationHome {
  organizationId: string
  recipient: string
  title: string
  provider?: AgentId
}

export interface SessionNotificationDependencies {
  homeOf(sessionId: string): Promise<SessionNotificationHome>
  organizationOf(sessionId: string): Promise<string>
  pendingRequestIds(sessionId: string): string[]
  hasFailedAttention(sessionId: string): boolean
}

export class SessionNotifications {
  private work: Promise<void> = Promise.resolve()
  private readonly errorLines = new Map<string, string>()

  constructor(private readonly deps: SessionNotificationDependencies) {}

  changed(change: SessionAttentionChange): void {
    const { sessionId } = change
    const pending = new Set(this.deps.pendingRequestIds(sessionId))
    if (change.type === 'set') {
      this.enqueue(sessionId, async () => {
        await this.resolveWhere(sessionId, (ask) => ask.eventId !== change.event.eventId && !isPending(ask, pending))
        if (!change.silent) await this.write(change.event)
      })
      return
    }
    this.errorLines.delete(sessionId)
    const isOver = change.type === 'viewed'
      ? (ask: OpenSessionAsk) => ask.facts.kind === 'session.failed'
      : (ask: OpenSessionAsk) => !isPending(ask, pending)
    this.enqueue(sessionId, () => this.resolveWhere(sessionId, isOver))
  }

  readStateChanged(change: SessionReadStateChange, runtime: Pick<SessionRuntime, 'attention' | 'agentSessionIdFor'>): void {
    const { sessionId, viewedAt, personKey } = change
    if (viewedAt === null) return
    const agentSessionId = runtime.agentSessionIdFor(sessionId) ?? activeThreadOf(sessionId) ?? sessionId
    const { attention } = runtime
    const result = attention.viewedResult(agentSessionId, sessionId, viewedAt)
    if (!result) return
    this.enqueue(sessionId, async () => {
      const { recipient } = await this.deps.homeOf(sessionId)
      if (recipient === personKey && attention.viewedResult(agentSessionId, sessionId, viewedAt) === result) {
        attention.resolve(agentSessionId, sessionId, 'viewed')
      }
    })
  }

  errorSeen(sessionId: string, message: string): void {
    if (!this.errorLines.has(sessionId)) this.errorLines.set(sessionId, message)
  }

  sessionDeleted(sessionId: string): void {
    this.enqueue(sessionId, async () => resolveAsks(await openSessionAsks(getDatabase(), { sessionId })))
  }

  resolveAfterRestart(): void {
    this.enqueue('restart', async () => {
      const asks = await openSessionAsks(getDatabase())
      await resolveAsks(asks.filter((ask) => !this.survivesRestart(ask)))
    })
  }

  async flush(): Promise<void> {
    await this.work
  }

  private survivesRestart(ask: OpenSessionAsk): boolean {
    if (ask.facts.kind === 'session.failed') return this.deps.hasFailedAttention(ask.sessionId)
    if (ask.facts.kind === 'session.plan_ready' && !ask.facts.holdsRun) return true
    return isPending(ask, new Set(this.deps.pendingRequestIds(ask.sessionId)))
  }

  private async write(event: SessionAttentionEvent): Promise<void> {
    const { organizationId, recipient, title, provider } = await this.deps.homeOf(event.sessionId)
    if (event.finishedAt !== undefined) {
      const view = await new SessionViewer(event.sessionId, recipient).view()
      if ((view.viewedAt ?? 0) >= event.finishedAt || (view.snoozedUntil ?? 0) > event.finishedAt) return
    }
    await notify(getDatabase(), {
      organizationId, eventId: event.eventId, recipients: [recipient],
      facts: event.facts, subject: { kind: 'session', sessionId: event.sessionId, requestId: event.requestId },
      by: agentAttribution(event.sessionId, provider), title,
      text: event.facts.kind === 'session.failed' ? this.errorLines.get(event.sessionId) : event.text,
    })
  }

  private async resolveWhere(sessionId: string, isOver: (ask: OpenSessionAsk) => boolean): Promise<void> {
    const organizationIds = [...new Set([LOCAL_ORGANIZATION_ID, await this.deps.organizationOf(sessionId)])]
    const asks = await openSessionAsks(getDatabase(), { sessionId, organizationIds })
    await resolveAsks(asks.filter(isOver))
  }

  private enqueue(sessionId: string, task: () => Promise<void>): void {
    this.work = this.work.then(task).catch((error) => {
      log.warn('session_notification_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
    })
  }
}

function isPending(ask: OpenSessionAsk, pending: ReadonlySet<string>): boolean {
  return ask.requestId !== undefined && pending.has(ask.requestId)
}

async function resolveAsks(asks: readonly OpenSessionAsk[]): Promise<void> {
  for (const { organizationId, sessionId, eventId } of asks) {
    await resolve(getDatabase(), organizationId, subjectKey({ kind: 'session', sessionId }), { eventIds: [eventId] })
  }
}

export function hostSessionNotifications(runtime: SessionRuntime): SessionNotifications {
  return new SessionNotifications({
    organizationOf: organizationOfSession,
    async homeOf(sessionId) {
      const [organizationId, record, meta] = await Promise.all([
        organizationOfSession(sessionId), getSessionRecord(ANY_ORGANIZATION, sessionId), runtime.history.sessionInfoOrRecord(sessionId),
      ])
      return {
        organizationId,
        recipient: organizationId === LOCAL_ORGANIZATION_ID ? hostUserKey() : record?.ownerKey ?? hostUserKey(),
        title: meta?.customTitle ?? meta?.firstMessage ?? 'A session',
        provider: meta?.provider,
      }
    },
    pendingRequestIds: (sessionId) => runtime.inputRequests.pendingRequestIds(sessionId),
    hasFailedAttention: (sessionId) => runtime.attention.get(activeThreadOf(sessionId) ?? sessionId)?.kind === 'failed',
  })
}
