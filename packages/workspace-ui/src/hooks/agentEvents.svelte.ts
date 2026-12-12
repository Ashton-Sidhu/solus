import { onDestroy } from 'svelte'
import { isChat } from '@solus/contracts/chat'
import type { WorkspaceContext } from '../contexts'
import type { SessionTitleChangedEvent } from '@solus/contracts/types'
import { serverConnections, type ManagedConnection } from '@solus/client-core/server-connections'
import { knownRunnerFor } from '@solus/client-core/session-runner'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { checkoutGit, checkoutPlace, runHost } from '../contexts/workspace/run-location'
import { sessionListStore } from '../contexts/workspace/session-list.store.svelte'
import { presentedStatusCard } from '../components/conversation/lib/session-sync-view'

export function bindAgentEventSubscriptions(session: WorkspaceContext): () => void {
  const isSameHost = (serverId: string, sessionServerId: string | undefined): boolean =>
    !!sessionServerId && serverConnections.resolveId(sessionServerId) === serverId
  const isOwnHost = (serverId: string, sessionId: string): boolean =>
    isSameHost(serverId, runHost(session.sessions.byId[sessionId]?.run))

  const unsubEvent = subscribeAllHosts('session.eventReceived', (serverId, { sessionId, event, cursor }) => {
    const opened = session.sessions.byId[sessionId]
    if (!isSameHost(serverId, opened ? runHost(opened.run) : session.eventReducer.heldHostOf(sessionId))) return
    session.eventReducer.apply(sessionId, event.type === 'status_card' && opened
      ? { ...event, card: presentedStatusCard(opened, event.card) }
      : event, cursor)
    if (event.type === 'turn_settled') sessionListStore.noteTurnSettled(serverId, sessionId)
    else if (event.type === 'status_card') session.runHosts.syncCardChanged(serverId, sessionId, event.card)
    else if (event.type === 'session_continuation') session.continuations.applyEvent(serverId, sessionId, event.continuation)
  })
  const unsubError = subscribeAllHosts('session.errorReceived', (serverId, { sessionId, error }) => {
    if (isOwnHost(serverId, sessionId)) session.eventReducer.handleError(sessionId, error)
  })
  const unsubSessionTitle = subscribeAllHosts('session.titleChanged', (serverId, event: SessionTitleChangedEvent) => {
    session.metadata.applySessionTitleChanged(serverId, event)
  })
  const unsubReadState = subscribeAllHosts('session.readStateChanged', (serverId, { sessionId, viewedAt }) => {
    session.metadata.applySessionReadState(sessionId, viewedAt, serverId)
  })
  const unsubRecords = sessionListStore.onRecordsRead((serverId, records) => {
    for (const record of records) {
      session.metadata.applySessionReadState(record.sessionId, record.view?.viewedAt, serverId, true)
      const runner = record.runnerHostId && knownRunnerFor(record.runnerHostId)
      if (runner && runner !== serverId) session.metadata.applySessionReadState(record.sessionId, record.view?.viewedAt, runner, true)
    }
  })
  const unsubTurnSnapshots = subscribeAllHosts('session.turnSnapshotsChanged', (serverId, { sessionId }) => {
    if (isOwnHost(serverId, sessionId)) void session.lifecycle.refreshTurnSnapshots(sessionId)
  })

  return () => {
    unsubEvent()
    unsubError()
    unsubSessionTitle()
    unsubReadState()
    unsubRecords()
    unsubTurnSnapshots()
  }
}

export function setupAgentEvents(session: WorkspaceContext): void {
  const unsubscribeCheckouts = session.environment.checkouts.subscribe((serverId) => [session.activeTabId, session.chatSurfaceTabId].flatMap((tabId) => {
    const run = tabId ? session.runFor(tabId) : null
    const cwd = checkoutGit(run)?.worktreePath ?? checkoutPlace(run)?.path
    return run && serverConnections.resolveId(runHost(run)) === serverId && cwd && cwd !== '~' && !isChat(cwd) ? [cwd] : []
  }))
  const unsubscribeEvents = bindAgentEventSubscriptions(session)
  const resetUnsubscribes = new Map<string, () => void>()

  const bindReset = (connection: ManagedConnection) => {
    resetUnsubscribes.get(connection.serverId)?.()
    session.metadata.resetReadState(connection.serverId)
    const unsubReset = connection.transport.onReset(() => {
      session.metadata.resetReadState(connection.serverId)
      void sessionListStore.loadConnected(connection.serverId, true)
      void session.environment.checkouts.refresh(connection.serverId).catch(() => {})
      void session.bootstrap.resyncRuntime(connection.serverId)
    })
    resetUnsubscribes.set(connection.serverId, unsubReset)
  }

  for (const serverId of serverConnections.serverIds()) {
    const connection = serverConnections.connectionFor(serverId)
    if (connection) bindReset(connection)
  }
  const unsubConnectionCreated = serverConnections.onConnectionCreated(bindReset)

  onDestroy(() => {
    unsubscribeCheckouts()
    unsubscribeEvents()
    unsubConnectionCreated()
    for (const unsubscribe of resetUnsubscribes.values()) unsubscribe()
    resetUnsubscribes.clear()
  })
}
