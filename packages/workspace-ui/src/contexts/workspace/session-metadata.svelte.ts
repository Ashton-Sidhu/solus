import type { SessionTitleChangedEvent } from '@solus/contracts/types'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { pendingSessionResult, type SessionResult } from '@solus/client-core/session-result'
import { sessionExecutionStatus } from '@solus/contracts/session-execution'
import { hostKey } from '@solus/client-core/host-key'
import type { SessionExecution } from '@solus/contracts/session-execution'
import { sessionTitleRegenerationInput } from './session-title-regeneration'
import { applySessionTitleChange } from './session-title-change'
import { serverConnections } from '@solus/client-core/server-connections'
import { hasHostCapability } from '@solus/client-core/host-capabilities'
import type { WorkspaceContext } from './workspace.context.svelte'
import { toasts } from '../../lib/toasts'
import { canDriveSession } from '../sharing/resource-roles'
import { runDirectoryName, runHost } from './run-location'

type SessionMetadataWorkspace = Pick<WorkspaceContext,
  | 'addSystemMessage'
  | 'apiFor'
  | 'createThreadGoal'
  | 'promptComposer'
  | 'refreshThreadGoal'
  | 'revealGoal'
  | 'sessionFor'
  | 'sessions'
  | 'settings'
  | 'tabIdsForSession'
  | 'tabs'
  | 'issuesStore'
>

export class SessionMetadata {
  constructor(private readonly workspace: SessionMetadataWorkspace) {}

  async definePendingGoal(tabId: string): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    const objective = session?.pendingGoalObjective?.trim()
    if (!session?.agentSessionId || !session.run.provider || !objective) return
    try {
      await this.workspace.refreshThreadGoal(session.id)
      if (session.goal) {
        session.pendingGoalObjective = null
        this.workspace.revealGoal(tabId)
        return
      }
      session.pendingGoalObjective = null
      await this.workspace.createThreadGoal(session.id, objective)
      this.workspace.revealGoal(tabId)
    } catch (error) {
      session.pendingGoalObjective = objective
      this.workspace.addSystemMessage(
        `Couldn't create goal: ${error instanceof Error ? error.message : String(error)}`,
        tabId,
      )
    }
  }

  metadataFinalizedTabs = new Set<string>()
  readonly unsavedTitleSessionIds = new Set<string>()

  readonly regeneratingTitleSessionIds = new SvelteSet<string>()

  readonly heldUnreadSessionIds = new SvelteSet<string>()

  private readonly receipts = new SvelteMap<string, number | null>()
  private readonly liveReceipts = new Set<string>()
  private readonly latestResults = new SvelteMap<string, number>()

  clearReadState(): void {
    this.receipts.clear()
    this.liveReceipts.clear()
    this.latestResults.clear()
    this.heldUnreadSessionIds.clear()
  }

  resetReadState(serverId: string): void {
    const prefix = hostKey(serverId, '')
    for (const key of this.liveReceipts) if (key.startsWith(prefix)) this.liveReceipts.delete(key)
  }

  viewedAt(serverId: string | null, sessionId: string): number | null | undefined {
    return serverId ? this.receipts.get(hostKey(serverConnections.resolveId(serverId), sessionId)) : undefined
  }

  isUnread(serverId: string | null, sessionId: string, execution: SessionExecution | undefined): boolean {
    if (!serverId) return false
    const viewedAt = this.viewedAt(serverId, sessionId)
    if (viewedAt === null) return true
    const turn = execution?.lastTurn
    return !!turn && !execution.current && turn.outcome !== 'interrupted' && turn.endedAt > (viewedAt ?? 0)
  }

  applySessionReadState(sessionId: string, viewedAt: number | null | undefined, serverId: string, snapshot = false): void {
    const key = hostKey(serverConnections.resolveId(serverId), sessionId)
    if (snapshot && this.liveReceipts.has(key)) return
    if (!snapshot) this.liveReceipts.add(key)
    if (viewedAt === undefined) this.receipts.delete(key)
    else this.receipts.set(key, viewedAt)
    const runServer = runHost(this.workspace.sessions.byId[sessionId]?.run)
    if (!runServer || serverConnections.resolveId(runServer) !== serverConnections.resolveId(serverId)) return
    const execution = this.workspace.sessions.executionFor(serverId, sessionId)
    if (snapshot && !execution?.lastTurn && viewedAt === undefined) return
    const unread = this.isUnread(serverId, sessionId, execution) || (this.latestResults.get(key) ?? 0) > (viewedAt ?? 0)
    if (viewedAt === null) this.heldUnreadSessionIds.add(sessionId)
    else this.heldUnreadSessionIds.delete(sessionId)
    for (const tabId of this.workspace.tabIdsForSession(sessionId)) {
      const tab = this.workspace.tabs[tabId]
      if (tab && tab.hasUnread !== unread) tab.hasUnread = unread
    }
  }

  startTurn(sessionId: string): void {
    const serverId = runHost(this.workspace.sessions.byId[sessionId]?.run)
    if (serverId) this.latestResults.delete(hostKey(serverConnections.resolveId(serverId), sessionId))
    if (this.heldUnreadSessionIds.has(sessionId)) return
    for (const tabId of this.workspace.tabIdsForSession(sessionId)) {
      const tab = this.workspace.tabs[tabId]
      if (tab) tab.hasUnread = false
    }
  }

  pendingResult(tabId: string): { kind: SessionResult; at: number } | null {
    const tab = this.workspace.tabs[tabId]
    const session = this.workspace.sessionFor(tabId)
    if (!session || !tab) return null
    const serverId = runHost(session.run)
    const execution = this.workspace.sessions.executionSinceTurnStart(serverId, session.id, session.currentTurnStartedAt)
    const at = Math.max(this.latestResults.get(hostKey(serverConnections.resolveId(serverId), session.id)) ?? 0, execution?.lastTurn?.endedAt ?? 0)
    const status = execution ? sessionExecutionStatus(execution) : session.status
    const unread = tab.hasUnread || this.isUnread(serverId, session.id, execution)
    const kind = pendingSessionResult(session.terminalFailure && tab.hasUnread && !execution?.current ? 'failed' : status, unread)
    return kind ? { kind, at } : null
  }

  noteResult(sessionId: string, endedAt: number): boolean {
    const serverId = runHost(this.workspace.sessions.byId[sessionId]?.run)
    if (!serverId) return true
    const key = hostKey(serverConnections.resolveId(serverId), sessionId)
    this.latestResults.set(key, Math.max(endedAt, this.latestResults.get(key) ?? 0))
    return endedAt > (this.receipts.get(key) ?? 0)
  }

  publishSessionViewed(sessionId: string, result: { kind: SessionResult; at: number }): void {
    const serverId = runHost(this.workspace.sessions.byId[sessionId]?.run)
    if (!serverId) return
    const key = hostKey(serverConnections.resolveId(serverId), sessionId)
    const viewedAt = result.at || Date.now()
    if (result.kind === 'failed') {
      const previous = this.receipts.get(key)
      const api = serverConnections.apiFor(serverId)
      void api.setSessionReadState(sessionId, viewedAt).then((confirmed) => {
        if (confirmed !== null && serverConnections.apiFor(serverId) === api && this.receipts.get(key) === previous) {
          this.applySessionReadState(sessionId, confirmed, serverId)
        }
      }).catch(() => toasts.error("Couldn't dismiss the error"))
      return
    }
    this.applySessionReadState(sessionId, viewedAt, serverId)
    void serverConnections.apiFor(serverId).setSessionReadState(sessionId, viewedAt).catch(() => {
      if (this.receipts.get(key) === viewedAt) this.liveReceipts.delete(key)
    })
  }

  async markSessionUnread(serverId: string, sessionId: string): Promise<void> {
    const key = hostKey(serverConnections.resolveId(serverId), sessionId)
    const previous = this.receipts.get(key)
    const api = serverConnections.apiFor(serverId)
    await api.setSessionReadState(sessionId, null)
    if (serverConnections.apiFor(serverId) === api && this.receipts.get(key) === previous) {
      this.applySessionReadState(sessionId, null, serverId)
    }
  }

  applySessionTitleChanged(
    serverId: string,
    event: SessionTitleChangedEvent,
  ): void {
    for (const { sessionId, taskServerId } of applySessionTitleChange(this.workspace.sessions.byId, serverId, event)) {
      for (const tabId of this.workspace.tabIdsForSession(sessionId)) this.metadataFinalizedTabs.add(tabId)
      if (taskServerId === serverId || !canDriveSession(serverId, sessionId)) continue
      void serverConnections.apiFor(taskServerId)
        .setSessionTitle(sessionId, event.title, event.source, event.generatedDescription, false)
        .then(() => this.workspace.issuesStore.refreshSessionBinding(sessionId, taskServerId))
        .catch(() => null)
    }
  }

  async generateSessionMetadata(tabId: string): Promise<void> {
    const tab = this.workspace.tabs[tabId]
    const session = this.workspace.sessionFor(tabId)
    if (!tab || !session?.agentSessionId || session.forked) return
    if (this.metadataFinalizedTabs.has(tabId)) return
    if (!canDriveSession(runHost(session.run), session.id)) return

    if (session.titleCustom && this.unsavedTitleSessionIds.delete(session.id)) {
      this.metadataFinalizedTabs.add(tabId)
      await this.workspace.apiFor(tabId).setSessionTitle(session.id, session.title, 'manual').catch(() => {})
    }
  }

  async renameTab(tabId: string, title: string): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    const trimmed = title.trim()
    session.title = trimmed || 'New Tab'
    session.titleCustom = !!trimmed
    if (session.agentSessionId && !session.forked) {
      this.metadataFinalizedTabs.add(tabId)
      this.unsavedTitleSessionIds.delete(session.id)
      await this.workspace.apiFor(tabId).setSessionTitle(session.id, trimmed || null, 'manual')
    } else if (trimmed) this.unsavedTitleSessionIds.add(session.id)
    else this.unsavedTitleSessionIds.delete(session.id)
  }

  async regenerateTabTitle(tabId: string): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    if (!session?.agentSessionId) {
      throw new Error("Couldn't find the session's opening prompt.")
    }
    if (this.regeneratingTitleSessionIds.has(session.id)) {
      throw new Error('The session title is already regenerating.')
    }

    this.regeneratingTitleSessionIds.add(session.id)
    try {
      const api = this.workspace.apiFor(tabId)
      let workingDirectory = runDirectoryName(session.run)
      let openingPrompt = sessionTitleRegenerationInput(session.messages)
      if (!openingPrompt) {
        const indexedSession = await api.getSessionInfo(session.id)
        openingPrompt = sessionTitleRegenerationInput([], indexedSession?.firstMessage)
        workingDirectory = indexedSession?.cwd || workingDirectory
      }
      if (!openingPrompt) throw new Error("Couldn't find the session's opening prompt.")

      const runServerId = serverConnections.resolveId(runHost(session.run))
      const metadataContext = this.workspace.promptComposer.composeSessionMetadataContext(
        session.messages.flatMap((message) => message.role === 'user' ? message.attachments ?? [] : []),
        runServerId,
        hasHostCapability(serverConnections.cachedCapabilitiesFor(runServerId), 'attachUpload'),
      )
      const metadata = await api.generateSessionMetadata(
        openingPrompt,
        workingDirectory,
        { ...metadataContext, sessionId: session.id },
      )
      if (!metadata) throw new Error("Couldn't generate a new session title.")

      const currentSession = this.workspace.sessionFor(tabId)
      if (!currentSession || currentSession.id !== session.id) {
        throw new Error('The session changed before its new title was ready.')
      }
      currentSession.title = metadata.title
      currentSession.titleCustom = true
      if (!currentSession.forked) {
        this.metadataFinalizedTabs.add(tabId)
        await api.setSessionTitle(currentSession.id, metadata.title, 'generated')
      }
    } finally {
      this.regeneratingTitleSessionIds.delete(session.id)
    }
  }
}
