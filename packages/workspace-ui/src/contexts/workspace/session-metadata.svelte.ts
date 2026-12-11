import type { SessionTitleChangedEvent } from '@solus/contracts/types'
import { SvelteSet } from 'svelte/reactivity'
import { sessionTitleRegenerationInput } from './session-title-regeneration'
import { applySessionTitleChange } from './session-title-change'
import { serverConnections } from '@solus/client-core/server-connections'
import { hasHostCapability } from '@solus/client-core/host-capabilities'
import type { WorkspaceContext } from './workspace.context.svelte'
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

  applySessionReadState(sessionId: string, viewedAt: number | null): void {
    const unread = viewedAt === null
    if (unread) this.heldUnreadSessionIds.add(sessionId)
    else this.heldUnreadSessionIds.delete(sessionId)
    for (const tabId of this.workspace.tabIdsForSession(sessionId)) {
      const tab = this.workspace.tabs[tabId]
      if (tab && tab.hasUnread !== unread) tab.hasUnread = unread
    }
  }

  publishSessionViewed(sessionId: string): void {
    this.heldUnreadSessionIds.delete(sessionId)
    const serverId = runHost(this.workspace.sessions.byId[sessionId]?.run)
    if (!serverId) return
    void serverConnections.apiFor(serverId)
      .setSessionReadState(sessionId, Date.now())
      .catch(() => {})
  }

  async markSessionUnread(serverId: string, sessionId: string): Promise<void> {
    const matchesHost = runHost(this.workspace.sessions.byId[sessionId]?.run) === serverId
    const wasUnread = this.heldUnreadSessionIds.has(sessionId)
    if (matchesHost) this.applySessionReadState(sessionId, null)
    try {
      await serverConnections.apiFor(serverId).setSessionReadState(sessionId, null)
    } catch (error) {
      if (matchesHost && !wasUnread) this.applySessionReadState(sessionId, Date.now())
      throw error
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
