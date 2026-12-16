import type { SessionExecution } from '@solus/contracts/session-execution'
import { canToggleSessionRead } from '@solus/contracts/session-state'
import { z } from 'zod'
import { ownerKeyOf } from '../../admission/actor'
import { recordScopeOf } from '../../admission/principal'
import { readSessionExecutions, readSessionExecution } from '../../data/sessions/session-executions'
import { organizationOfSession } from '../../data/sessions/session-records'
import { markSessionUnread, markSessionViewed, onSessionReadStateChanged, SessionViewer, unreadResult, viewedAtFor } from '../../data/sessions/session-states'
import { visibleChildSessionIds } from '../../data/sessions/visible-session-tree'
import { createLogger } from '../../logger'
import type { HostEventPublisher } from '../events/host-event-publisher'
import type { PersonConnections } from '../events/person-connections'
import type { SolusServer } from '../server'

const log = createLogger('server', 'session-read-state-handlers.ts')
const actionSchema = z.union([
  z.object({ kind: z.enum(['select', 'expand', 'unread']) }),
  z.object({ kind: z.enum(['visible', 'hidden', 'dismiss', 'toggle']), turnId: z.string() }),
])

export function publishSessionReadStates(events: HostEventPublisher, connections: PersonConnections): () => void {
  const publish = async (sessionId: string, personKey: string, recipients: string[], execution?: SessionExecution) => {
    if (!recipients.length) return
    const view = await new SessionViewer(sessionId, personKey).view(execution)
    await events.publish(recipients, 'session.readStateChanged', { sessionId, view })
  }
  const changed = async (sessionId: string, execution: SessionExecution) => {
    const recipients = connections.byPerson(await organizationOfSession(sessionId))
    await Promise.all(Array.from(recipients, ([personKey, clients]) => publish(sessionId, personKey, clients, execution)))
  }
  const stopReads = onSessionReadStateChanged(({ sessionId, personKey, organizationId }) => {
    void publish(sessionId, personKey, connections.of(personKey, organizationId))
      .catch(error => log.warn('session_read_publish_failed', { sessionId, error: String(error) }))
  })
  const stopExecutions = events.observe(event => {
    if (event.type !== 'session.executionChanged' || event.payload.toolId) return
    const { sessionId, execution } = event.payload
    void changed(sessionId, execution).catch(error => log.warn('session_read_publish_failed', { sessionId, error: String(error) }))
  })
  return () => { stopReads(); stopExecutions() }
}

interface PendingRead {
  sessionId: string
  personKey: string
  clientId?: string
  turnId: string | null
  timer: ReturnType<typeof setTimeout>
}

export function registerSessionReadStateHandlers(server: SolusServer) {
  const pending = new Set<PendingRead>()
  function cancel(read: PendingRead) {
    clearTimeout(read.timer)
    pending.delete(read)
  }
  const stop = onSessionReadStateChanged(({ sessionId, personKey }) => {
    for (const read of pending) if (read.sessionId === sessionId && read.personKey === personKey) cancel(read)
  })
  function schedule(sessionId: string, personKey: string, turnId: string | null, clientId?: string) {
    for (const read of pending) {
      if (read.sessionId !== sessionId || read.personKey !== personKey || read.clientId !== clientId) continue
      if (read.turnId === turnId) return
      cancel(read)
    }
    const read: PendingRead = {
      sessionId, personKey, turnId, clientId,
      timer: setTimeout(() => {
        void finish(read).catch(error => log.warn('session_read_failed', { sessionId, error: String(error) }))
          .finally(() => pending.delete(read))
      }, 250),
    }
    pending.add(read)
  }
  async function finish(read: PendingRead) {
    const { sessionId, personKey, turnId } = read
    const execution = await readSessionExecution(await organizationOfSession(sessionId), sessionId, '')
    const turn = execution?.lastTurn
    if (execution?.current || (turn?.runId ?? null) !== turnId) return
    const view = await new SessionViewer(sessionId, personKey).view(execution)
    if (!pending.has(read)) return
    const result = view.readState?.unread
    if (result !== 'finished' && !(result === 'marked' && !read.clientId)) return
    await markSessionViewed(sessionId, personKey, turn?.endedAt ?? Date.now())
  }
  async function updateResult(sessionId: string, personKey: string, turnId: string, kind: 'dismiss' | 'toggle') {
    const execution = await readSessionExecution(await organizationOfSession(sessionId), sessionId, '')
    const turn = execution?.lastTurn
    if (execution?.current || turn?.runId !== turnId || !canToggleSessionRead(turn.outcome)) return
    if (kind === 'dismiss' && turn.outcome !== 'failed' && turn.outcome !== 'dead') return
    if (kind === 'toggle') {
      const view = await new SessionViewer(sessionId, personKey).view(execution)
      if (!view.readState?.unread) return markSessionUnread(sessionId, personKey)
    }
    await markSessionViewed(sessionId, personKey, turn.endedAt)
  }
  server.register('reportSessionReadAction', async ([sessionId, input], ctx) => {
    const personKey = ownerKeyOf(ctx.actor)
    if (!personKey) return
    const action = actionSchema.parse(input)
    if (action.kind === 'unread') return markSessionUnread(sessionId, personKey)
    if (action.kind === 'hidden') {
      for (const read of pending) {
        if (read.clientId === ctx.clientId && read.sessionId === sessionId && read.turnId === action.turnId) cancel(read)
      }
      return
    }
    if (action.kind === 'visible') {
      schedule(sessionId, personKey, action.turnId, ctx.clientId)
      return
    }
    if ('turnId' in action) return updateResult(sessionId, personKey, action.turnId, action.kind)
    const ids = await visibleChildSessionIds(ctx.actor, sessionId)
    if (action.kind === 'select') ids.push(sessionId)
    const [saved, viewed] = await Promise.all([
      readSessionExecutions(recordScopeOf(ctx.principal), ids),
      viewedAtFor(personKey, ids),
    ])
    for (const id of ids) {
      const execution = saved.get(id)?.execution
      const unread = unreadResult(execution, viewed.get(id))
      if (!execution?.current && (unread === 'finished' || unread === 'marked')) {
        schedule(id, personKey, execution?.lastTurn?.runId ?? null)
      }
    }
  })
  return {
    disconnected(clientId: string) {
      for (const read of pending) if (read.clientId === clientId) cancel(read)
    },
    dispose() {
      stop()
      for (const read of pending) cancel(read)
    },
  }
}
