import { createAppContext } from '../app/create-app-context'
import { worktreeProjectRoot, type PinnedSession, type SessionMeta } from '@solus/contracts/types'
import type { Issue, IssueSessionLink } from '@solus/contracts/task-types'
import type { AgentActivity } from '@solus/contracts/agent-activity'
import { sessionRunKey } from '@solus/contracts/session-execution'
import type { HostApi } from '@solus/client-core/host-api'
import { withLazyActivity } from './session-activity'
import type { SidebarSession } from '../../components/session/lib/sidebar-rows'
import type { DraftRow } from '../../components/session/lib/draft-list'
import { executionAttention } from '../../components/session/lib/sidebar-session-status'
import { delegatedRows } from '../../components/session/lib/session-tree'
import { orderKeyBetween } from '../../components/session/lib/sidebar-order-keys'
import {
  attemptServerId,
  findOpenTabForSession,
  isHostUnreachable,
  isLiveAttention,
  sessionDisplayName,
  sessionTitle,
  type AttentionState,
  type LiveMarkFacts,
} from '../../lib/sessionUtils'
import type { Via } from '@solus/contracts/analytics-events'
import { requestInputFocus } from '../../lib/inputFocus'
import { nextAfterWrapping } from '@solus/client-core/session-selection'
import { replySuccessors, nextOpenSidebarTabAfterClose } from './session-sidebar-selection'
import { serverConnections } from '@solus/client-core/server-connections'
import { readSessionMeta } from '@solus/client-core/session-meta'
import { mergeSessionHomes } from '../../components/session/lib/session-home'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { sessionListStore, type ListedSession, type SessionListTarget } from './session-list.store.svelte'
import { listedSessionTarget } from './session-loader'
import { clearCachedPinnedSessions, loadCachedPinnedSessions, saveCachedPinnedSessions } from './session-list-cache'
import { SessionUnavailableError } from './session-errors'
import { canDriveSession } from '../sharing/resource-roles'
import { runDirectoryName, runHost, workingPlace } from './run-location'
import { SessionSidebarRows, type SidebarSessionChild } from './session-sidebar-rows.svelte'
export { mountedSidebarTabIds, registrySessionHomes, runGroupKey, type SidebarSessionChild } from './session-sidebar-rows.svelte'

function listedSessionMeta(listed: ListedSession): SessionMeta {
  return {
    ...listed.opensWith,
    serverId: listed.serverId,
    sessionId: listed.sessionId,
    slug: null,
    firstMessage: listed.title,
    lastTimestamp: new Date(listed.lastActivityAt).toISOString(),
    size: 0,
  }
}

const ROW_REST_MS = 55
const RESTED_PAGE_LIFE_MS = 10_000

function restoredSessionActivityAt(
  liveActivityAt: number,
  link: Pick<IssueSessionLink, 'lastActivityAt' | 'linkedAt'>,
): number {
  return liveActivityAt || link.lastActivityAt || link.linkedAt
}

interface EndedPin {
  pin: PinnedSession
  pinServerId: string
  homeServerId: string
}

function listedProjectId(sessionId: string): string | undefined {
  return sessionListStore.listed(sessionId)?.projectId
}

export class SessionSidebarStore extends SessionSidebarRows {
  private readonly pinRequests = new Map<string, number>()
  private readonly pinsReadOn = new WeakSet<HostApi>()

  openDraftRow(row: DraftRow): void {
    this.selectionVersion++
    if (row.tabId) this.session.selectTab(row.tabId)
    else this.session.drafts.openDraft(row.draftId)
  }

  subscribeSessionViews(): () => void {
    return subscribeAllHosts('session.viewChanged', (serverId, { sessionId, view }) => {
      if (view.archivedAt === null) return
      this.dropPin(serverConnections.resolveId(serverId), sessionId)
    })
  }

  restoreCachedPins(): void {
    if (this.pinnedSessions.length > 0) return
    const known = new Set(serverConnections.serverIds())
    const cached = loadCachedPinnedSessions().filter((pin) => !known.size || (pin.serverId != null && known.has(pin.serverId)))
    if (cached.length) this.pinnedSessions.push(...cached)
  }

  clearCachedPins(): void {
    clearCachedPinnedSessions()
  }

  private dropPin(serverId: string, sessionId: string): void {
    this.pinRequests.set(serverId, (this.pinRequests.get(serverId) ?? 0) + 1)
    for (let index = this.pinnedSessions.length - 1; index >= 0; index--) {
      const pin = this.pinnedSessions[index]
      if (pin.sessionId === sessionId && pin.serverId === serverId) this.pinnedSessions.splice(index, 1)
    }
    saveCachedPinnedSessions(this.pinnedSessions)
  }

  private pinsEndedBy(targets: SessionListTarget[]): EndedPin[] {
    const homes = new Map(targets.map((target) =>
      [target.sessionId, serverConnections.resolveId(sessionListStore.homeFor(target))] as const,
    ))
    return this.pinnedSessions.flatMap((pin) => {
      const homeServerId = homes.get(pin.sessionId)
      return pin.serverId && homeServerId ? [{ pin, pinServerId: pin.serverId, homeServerId }] : []
    })
  }

  private async endPins(ended: EndedPin[]): Promise<void> {
    for (const { pin, pinServerId } of ended) this.dropPin(pinServerId, pin.sessionId)
    const elsewhere = ended.filter(({ pinServerId, homeServerId }) => pinServerId !== homeServerId)
    try {
      await Promise.all(elsewhere.map(({ pin, pinServerId }) => serverConnections.apiFor(pinServerId).togglePinnedSession(pin)))
    } catch (error) {
      const { toasts } = await import('../../lib/toasts')
      toasts.error("Couldn't unpin it", { description: error instanceof Error ? error.message : String(error) })
    }
  }

  releaseTab(tabId: string): void {
    const session = this.session.sessionFor(tabId)
    if (!session) return
  }

  async loadPinnedSessions(scope: { serverIds?: readonly string[]; unreadOnly?: boolean } = {}): Promise<void> {
    const serverIds = (scope.serverIds ?? serverConnections.serverIds())
      .filter((serverId) => !scope.unreadOnly || !this.pinsReadOn.has(serverConnections.apiFor(serverId)))
    await Promise.all(serverIds.map(async (serverId) => {
      const request = (this.pinRequests.get(serverId) ?? 0) + 1
      this.pinRequests.set(serverId, request)
      const api = serverConnections.apiFor(serverId)
      this.pinsReadOn.add(api)
      try {
        const rows = await api.pinnedSessionsList()
        if (this.pinRequests.get(serverId) !== request) return
        const seen = new Set<string>()
        const pins = rows.filter((row) => {
          if (seen.has(row.sessionId)) return false
          seen.add(row.sessionId)
          row.serverId = serverId
          return true
        })
        for (let index = this.pinnedSessions.length - 1; index >= 0; index--) {
          if (this.pinnedSessions[index].serverId === serverId) this.pinnedSessions.splice(index, 1)
        }
        this.pinnedSessions.push(...pins)
        saveCachedPinnedSessions(this.pinnedSessions)
      } catch {
        this.pinsReadOn.delete(api)
      }
    }))
  }

  openTabIdForPinned(pin: PinnedSession): string | null {
    const serverId = pin.serverId ? serverConnections.resolveId(pin.serverId) : undefined
    return findOpenTabForSession(
      pin.sessionId,
      this.session.tabs,
      this.session.sessions.byId,
      this.session.tabOrder,
      pin.provider,
      serverId,
    )
  }

  sessionAttention(serverId: string | null, sessionId: string): AttentionState {
    const tabId = this.session.tabIdForHostSession(sessionId, serverId ?? undefined)
    const tab = tabId ? this.session.tabs[tabId] : undefined
    const sess = tabId ? this.session.sessionFor(tabId) : undefined
    if (tab && sess) return this.tabStatus(sess).attention
    const execution = this.session.sessions.executionFor(serverId, sessionId)
    const state = sessionListStore.stateFor(sessionId)
    const unread = !state?.settledAt && !!state?.readState?.unread
    return executionAttention(execution, unread)
  }

  activityOf(target: { tabId?: string; sessionId?: string; serverId: string | null }): AgentActivity | null {
    const session = target.tabId ? this.session.sessionFor(target.tabId) : undefined
    const sessionId = session?.id ?? target.sessionId
    const serverId = session ? runHost(session.run) : target.serverId
    if (!sessionId || !serverId) return null
    return this.session.sessions.activityFor(serverId, sessionId)
  }

  liveFactsOf(target: { tabId?: string; sessionId?: string; serverId: string | null }, attention: AttentionState): LiveMarkFacts {
    if (!isLiveAttention(attention)) return {}
    const serverId = target.tabId ? runHost(this.session.sessionFor(target.tabId)?.run) ?? target.serverId : target.serverId
    return {
      activity: attention === 'running' ? this.activityOf(target) : null,
      isHostOffline: !!serverId && isHostUnreachable(this.hostReadiness(serverId)),
    }
  }

  private pickerSessionsByTaskId: Map<string, SidebarSessionChild[]> = $derived.by(() => {
    const byTaskId = new Map<string, SidebarSessionChild[]>()
    for (const task of this.session.issuesStore.tasks) {
      byTaskId.set(task.id, this.linkedSessionsOf(task))
    }
    return byTaskId
  })

  sessionsForPickableIssue(task: Issue): SidebarSessionChild[] {
    return this.pickerSessionsByTaskId.get(task.id) ?? this.linkedSessionsOf(task)
  }

  acknowledgeRow(row: SidebarSession, action: 'select' | 'expand' = 'select'): void {
    const sessionId = this.sessionIdOfRow(row)
    if (row.serverId && sessionId) this.acknowledgeSession(row.serverId, sessionId, action)
  }

  acknowledgeSession(serverId: string, sessionId: string, kind: 'select' | 'expand' = 'select'): void {
    void sessionListStore.reportReadAction(serverId, sessionId, { kind }).catch(() => {})
  }

  private sessionOfRow(row: SidebarSession): { serverId: string; sessionId: string } | null {
    if (row.sessionId) return row.serverId ? { serverId: row.serverId, sessionId: row.sessionId } : null
    const tabId = row.tabIds[0]
    const session = tabId ? this.session.sessionFor(tabId) : null
    const sessionId = session?.agentSessionId ? session.id : null
    return tabId && sessionId ? { serverId: this.session.serverIdFor(tabId), sessionId } : null
  }

  canShelve(row: SidebarSession): boolean {
    const target = this.sessionOfRow(row)
    return target !== null && sessionListStore.hasHome(target.sessionId) && canDriveSession(target.serverId, target.sessionId)
  }

  canArchive(row: SidebarSession): boolean {
    return this.canShelve(row) || (!!row.share && this.sessionOfRow(row) !== null)
  }

  snoozeRow(rowKey: string, until: number | null, note = ''): void {
    const row = this.catalogRows.find((task) => task.key === rowKey)
    if (!row) return
    const wasActive = row.lifecycle === 'active'
    const target = this.sessionOfRow(row)
    if (!target) return
    void sessionListStore.snooze(target, until, note)
      .then(() => {
        if (until !== null && wasActive) this.composeNextPromptIfNoActiveTask(row)
      })
      .catch(async () => {
        const { toasts } = await import('../../lib/toasts')
        toasts.error(until === null ? "Couldn't wake it" : "Couldn't snooze it")
      })
  }

  private preparedOpen: { rowKey: string; at: number; meta: Promise<SessionMeta | null> } | null = null
  private restTimer: ReturnType<typeof setTimeout> | null = null

  prepareOpen(row: SidebarSession): void {
    if (row.tabIds.length || !row.sessionId || !row.serverId) return
    const listed = sessionListStore.listed(row.sessionId)
    if (listed) {
      const target = listedSessionTarget(listed)
      if (target) {
        this.session.sessionLoader.prefetch(target)
        if (target.source === 'host' && (this.preparedOpen?.rowKey !== row.key || Date.now() - this.preparedOpen.at >= 2_000)) {
          this.preparedOpen = { rowKey: row.key, at: Date.now(), meta: Promise.resolve(listedSessionMeta(listed)) }
        }
        return
      }
    }
    if (this.preparedOpen?.rowKey === row.key && Date.now() - this.preparedOpen.at < 2_000) return
    const meta = readSessionMeta(row.serverId, row.sessionId)
    void meta.then((read) => { if (read) this.session.opening.prefetchOpening(read) })
    this.preparedOpen = { rowKey: row.key, at: Date.now(), meta }
  }

  restOn(row: SidebarSession, isResting: boolean): void {
    if (this.restTimer) clearTimeout(this.restTimer)
    this.restTimer = null
    if (!isResting || row.tabIds.length || !row.sessionId) return
    const listed = sessionListStore.listed(row.sessionId)
    if (!listed) return
    this.restTimer = setTimeout(() => {
      this.restTimer = null
      const target = listedSessionTarget(listed)
      if (!target) return
      const runs = () => sessionRunKey(this.session.sessions.executionFor(listed.serverId, listed.sessionId))
      const readDuring = runs()
      const life = target.source === 'host'
        ? { maxAgeMs: RESTED_PAGE_LIFE_MS, isCurrent: () => runs() === readDuring }
        : { maxAgeMs: RESTED_PAGE_LIFE_MS }
      this.session.sessionLoader.prefetch(target, life)
    }, ROW_REST_MS)
  }

  private async openListedSession(row: SidebarSession, stillWanted?: () => boolean): Promise<void> {
    if (!row.sessionId || !row.serverId) return
    if (sessionListStore.listed(row.sessionId)?.cloudOnly) {
      await this.session.opening.openCloudSession(row.sessionId, stillWanted)
      return
    }
    const prepared = this.preparedOpen?.rowKey === row.key && Date.now() - this.preparedOpen.at < 2_000
      ? this.preparedOpen.meta
      : null
    this.preparedOpen = null
    const listed = sessionListStore.listed(row.sessionId)
    const meta = await (prepared ?? (listed && !listed.runnerOffline
      ? Promise.resolve(listedSessionMeta(listed))
      : readSessionMeta(row.serverId, row.sessionId)))
    if (stillWanted?.() === false) return
    if (meta) {
      try {
        await this.session.opening.resumeSession(meta, { stillWanted })
        return
      } catch (error) {
        if (!(error instanceof SessionUnavailableError)) throw error
      }
    }
    const { noticeUnopenableSession } = await import('../sharing/unopenable-session')
    noticeUnopenableSession(row.serverId, row.sessionId)
  }

  async completeTask(row: SidebarSession, completingRowIds?: ReadonlySet<string>): Promise<void> {
    const target = this.canShelve(row) ? this.sessionOfRow(row) : null
    if (!target) {
      this.closeRow(row)
      return
    }
    if (row.lifecycle === 'completed') {
      const unsettling = sessionListStore.setSettled(target, false)
      if (!row.tabIds.length) await this.openListedSession(row)
      await unsettling
      return
    }
    const serverId = sessionListStore.homeFor(target)
    const connection = serverConnections.ensure(serverId)
    const generation = connection.link.sessionGeneration
    const organizationId = this.activeOrganizationId()
    const checkScope = () => {
      if (this.activeOrganizationId() !== organizationId || serverConnections.connectionFor(serverId) !== connection
        || connection.link.sessionGeneration !== generation) throw new Error('The connection changed.')
    }
    const next = this.nextAfterCompletion(row, target.sessionId, completingRowIds)
    const childRowIds = new Set(this.delegatedRowsOf(target.sessionId).map((child) => child.id))
    const completing = sessionListStore.complete(target, checkScope)
    const closing = next ? this.openNextAndClose(row, next) : this.closeRow(row)
    const [{ targets }] = await Promise.all([completing, closing])
    const settledIds = new Set(targets.map(({ sessionId }) => sessionId))
    for (const candidate of this.allRows) {
      if (childRowIds.has(candidate.id) || settledIds.has(this.sessionIdOfRow(candidate) ?? '')) this.closeRow(candidate)
    }
  }

  private nextAfterCompletion(row: SidebarSession, sessionId: string, completingRowIds?: ReadonlySet<string>): SidebarSession | null {
    if (!this.session.showsConversation || this.onScreenRowId !== row.id) return null
    const rows = this.displayedRows?.() ?? this.navigationRows
    const current = rows.find((candidate) => candidate.id === row.id)
    if (!current) return null
    return nextAfterWrapping(rows, current, (candidate) =>
      candidate.lifecycle === 'active' && !completingRowIds?.has(candidate.id) && this.sessionIdOfRow(candidate) !== sessionId,
    )
  }

  private async openNextAndClose(row: SidebarSession, next: SidebarSession): Promise<void> {
    const sourceTabId = this.session.activeTabId
    try {
      await this.openRow(next, () => this.session.showsConversation && this.session.activeTabId === sourceTabId)
    } catch (error) {
      const { toasts } = await import('../../lib/toasts')
      toasts.error("Couldn't open the next session", { description: error instanceof Error ? error.message : String(error) })
    } finally {
      this.closeRow(row)
    }
  }

  private delegatedRowsOf(sessionId: string) {
    return delegatedRows(sessionId, this.availableRows, (candidate) => {
      const tabId = candidate.tabIds[0]
      return tabId ? this.session.sessionFor(tabId) ?? null : null
    })
  }

  private closeDelegatedRows(row: SidebarSession, canChange: (child: SidebarSession) => boolean): SessionListTarget[] {
    const target = this.sessionOfRow(row)
    if (!target) return []
    const children = this.delegatedRowsOf(target.sessionId)
    const targets: SessionListTarget[] = []
    for (const child of children) {
      const childTarget = canChange(child) ? this.sessionOfRow(child) : null
      if (childTarget) targets.push(childTarget)
      this.closeRow(child)
    }
    return targets
  }

  private linkedSessionsOf(record: Issue): SidebarSessionChild[] {
    const taskModel = this.session.issuesStore.get(record.id)
    const seenSessionIds = new Set<string>()
    const children: SidebarSessionChild[] = []
    for (const link of taskModel.sessions.toSorted((a, b) => a.linkedAt - b.linkedAt)) {
      if (seenSessionIds.has(link.sessionId)) continue
      seenSessionIds.add(link.sessionId)
      children.push(this.linkedSessionChild(record, link, attemptServerId({ link, taskServerId: taskModel.serverId })))
    }
    return mergeSessionHomes(children, this.sessionHomes)
  }

  private linkedSessionChild(record: Issue, link: IssueSessionLink, linkServerId: string | null): SidebarSessionChild {
    const projectKey = link.projectRoot ?? (link.checkoutPath ? worktreeProjectRoot(link.checkoutPath) : undefined)
    const tabId = this.tabIdBySessionId.get(link.sessionId)
    if (tabId) {
      const child = this.liveChildFor(tabId)
      return withLazyActivity({
        ...child,
        label: sessionDisplayName({ link, liveTitle: child.label, taskTitle: record.title }),
        sessionId: link.sessionId,
        projectKey,
        serverId: child.serverId ?? linkServerId,
        provider: child.provider ?? link.provider,
        modelId: child.modelId ?? link.model,
        branchName: child.branchName ?? link.branch ?? null,
      },
      () => restoredSessionActivityAt(this.tabActivityAt(tabId), link))
    }
    const execution = this.session.sessions.executionFor(linkServerId, link.sessionId)
    const unread = !!sessionListStore.stateFor(link.sessionId)?.readState?.unread
    const attention = executionAttention(execution, unread)
    const checkout = link.checkoutPath && linkServerId ? this.session.environment.checkouts.get(linkServerId, link.checkoutPath) : undefined
    return {
      sessionId: link.sessionId,
      projectKey,
      projectId: listedProjectId(link.sessionId),
      branchName: checkout ? checkout.checkout?.branch ?? null : link.branch ?? null,
      worktreePath: checkout?.checkout?.worktreePath,
      label: sessionDisplayName({ link, taskTitle: record.title }),
      attention,
      unread,
      limitResetsAt: execution?.current?.rateLimitResetsAt,
      serverId: linkServerId,
      provider: link.provider,
      modelId: link.model,
      runStartedAt: attention === 'running' ? execution?.current?.startedAt ?? 0 : 0,
      lastActivityAt: link.lastActivityAt ?? link.linkedAt,
    }
  }

  private selectionVersion = 0

  selectTab(tabId: string): void {
    this.selectionVersion++
    if (tabId === this.session.activeTabId && this.session.showsConversation) return
    this.session.selectTab(tabId)
  }

  selectTask(task: SidebarSession, stillWanted?: () => boolean): Promise<void> {
    this.acknowledgeRow(task)
    return this.openRow(task, stillWanted)
  }

  async openRow(task: SidebarSession, stillWanted?: () => boolean): Promise<void> {
    const tabId = task.tabIds[0]
    if (tabId) this.selectTab(tabId)
    else {
      const version = ++this.selectionVersion
      await this.openListedSession(task, () => version === this.selectionVersion && stillWanted?.() !== false)
    }
  }

  displayedRows?: () => readonly SidebarSession[]

  private navigationRows = $derived([...this.pinnedRows, ...this.sessionRows, ...this.sharedRows, ...this.workingRows, ...this.cloudRows])

  afterAcceptedReply(tabId: string): () => void {
    const source = this.session.sessionFor(tabId)
    const rowId = this.rowForTab(tabId)?.id ?? ''
    const ids = replySuccessors(this.displayedRows?.() ?? this.navigationRows, this.nestedParentRowIds.get(rowId) ?? rowId)
    return () => {
      if (!source || this.session.sessionFor(tabId) !== source || this.session.focusedSourceId !== tabId) return
      const active = new Map((this.displayedRows?.() ?? this.navigationRows).filter((row) => row.lifecycle === 'active').map((row) => [row.id, row]))
      for (const id of ids) {
        const row = active.get(id)
        if (row) {
          void this.openRow(row).then(() => requestInputFocus())
          return
        }
      }
      this.session.drafts.openSessionDraft({ freshTask: true, sourceId: tabId, via: 'keybinding' })
      requestInputFocus()
    }
  }

  async selectAdjacentRow(delta: 1 | -1): Promise<void> {
    const rows = this.navigationRows
    if (!rows.length) return
    const index = rows.findIndex((row) => row.id === this.onScreenRowId)
    const next = index === -1
      ? rows[delta === 1 ? 0 : rows.length - 1]
      : rows[(index + delta + rows.length) % rows.length]
    if (next.id === this.onScreenSessionRowId) return
    await this.selectTask(next)
  }

  async selectChild(child: SidebarSessionChild): Promise<void> {
    const sessionId = child.sessionId ?? (child.tabId ? this.session.tabs[child.tabId]?.sessionId : undefined)
    if (child.serverId && sessionId) this.acknowledgeSession(child.serverId, sessionId)
    if (child.tabId) {
      this.selectTab(child.tabId)
      return
    }
    if (!child.sessionId || !child.serverId) return
    const version = ++this.selectionVersion
    const stillWanted = () => version === this.selectionVersion
    const meta = await readSessionMeta(child.serverId, child.sessionId)
    if (meta && stillWanted()) await this.session.opening.resumeSession(meta, { stillWanted })
  }

  closeTabs(tabIds: string[], via: Via = 'click'): void {
    const activeTabId = this.session.activeTabId
    const closesLeadingConversation = this.session.showsConversation && tabIds.includes(activeTabId)
    const openRows = [...this.pinnedRows, ...this.sessionRows, ...this.sharedRows, ...this.workingRows, ...this.cloudRows]
    const sidebarTasks = [
      ...openRows,
      ...this.snoozedRows,
      ...this.completedRows,
    ]
    const sidebarTabIds = sidebarTasks.flatMap((task) =>
      this.sessionsFor(task).flatMap((child) => child.tabId ? [child.tabId] : []),
    )
    const openTabIds = [...this.sessionRows, ...this.sharedRows, ...this.workingRows, ...this.cloudRows].flatMap((task) =>
      this.sessionsFor(task).flatMap((child) => child.tabId ? [child.tabId] : []),
    )
    const parentId = closesLeadingConversation ? this.session.sessionFor(activeTabId)?.parentSessionId : undefined
    const parentTabId = parentId ? this.tabIdBySessionId.get(parentId) : undefined
    const nextTabId = parentTabId && !tabIds.includes(parentTabId) ? parentTabId : closesLeadingConversation
      ? nextOpenSidebarTabAfterClose(sidebarTabIds, openTabIds, tabIds, activeTabId)
      : null
    const fallbackDraft = closesLeadingConversation && !nextTabId
      ? this.session.drafts.createSessionDraft({ freshTask: true, sourceId: activeTabId, via })
      : null

    for (const tabId of tabIds) this.session.closeTab(tabId, via)

    if (!closesLeadingConversation) return
    if (nextTabId && this.session.tabs[nextTabId]) this.session.selectTab(nextTabId)
    else if (fallbackDraft) this.session.drafts.openDraft(fallbackDraft.id, via)
  }

  private composeNextPromptIfNoActiveTask(endedTask: SidebarSession): void {
    if (endedTask.lifecycle !== 'active' || this.activeRows.length) return
    if (!this.session.showsConversation) return
    this.session.drafts.openSessionDraft({ freshTask: true, via: 'click' })
  }

  closeRow(task: SidebarSession): void {
    const tabIdsToClose = task.tabIds.filter((tabId) =>
      !this.catalogRows.some((candidate) =>
        candidate.id !== task.id && candidate.tabIds.includes(tabId),
      ),
    )
    this.closeTabs(tabIdsToClose)
    if (tabIdsToClose.length) this.composeNextPromptIfNoActiveTask(task)
  }

  removeRow(row: SidebarSession): void {
    const target = this.canArchive(row) ? this.sessionOfRow(row) : null
    const delegated = this.closeDelegatedRows(row, (child) => this.canArchive(child))
    this.closeRow(row)
    if (!target) return
    void this.archiveOnHost([target, ...delegated])
  }

  async archiveSessions(targets: SessionListTarget[]): Promise<void> {
    const endedPins = this.pinsEndedBy(targets)
    await Promise.all(targets.map((target) => sessionListStore.setArchived(target, true)))
    void this.endPins(endedPins)
  }

  private async archiveOnHost(targets: SessionListTarget[]): Promise<void> {
    const archiving = this.archiveSessions(targets)
    const { toasts } = await import('../../lib/toasts')
    try {
      await archiving
    } catch (error) {
      toasts.error("Couldn't archive it", { description: error instanceof Error ? error.message : String(error) })
      return
    }
    toasts.undo('Session archived', () => {
      void Promise.all(targets.map((target) => sessionListStore.setArchived(target, false))).catch(() => {
        toasts.error("Couldn't return it to the list")
      })
    })
  }

  async toggleRowPin(row: SidebarSession): Promise<void> {
    const sessionId = this.sessionIdOfRow(row)
    if (!sessionId || !row.serverId || !this.canPinSession(sessionId)) return
    const existing = this.pinFor(sessionId, row.serverId)
    if (existing) {
      await this.unpinSession(existing)
      return
    }
    const tabId = row.tabIds[0]
    if (tabId) {
      await this.togglePinnedSession(tabId)
      return
    }
    const listed = sessionListStore.listed(sessionId)
    if (!listed) return
    const pin: PinnedSession = {
      sessionId,
      serverId: row.serverId,
      provider: listed.opensWith.provider,
      title: row.title,
      cwd: listed.opensWith.cwd,
      pinnedAt: Date.now(),
    }
    this.pinnedSessions.push(pin)
    saveCachedPinnedSessions(this.pinnedSessions)
    try {
      await serverConnections.apiFor(row.serverId).togglePinnedSession(pin)
    } catch (error) {
      const index = this.pinnedSessions.findIndex((entry) => entry.sessionId === pin.sessionId && entry.serverId === pin.serverId)
      if (index !== -1) {
        this.pinnedSessions.splice(index, 1)
        saveCachedPinnedSessions(this.pinnedSessions)
      }
      throw error
    }
    await this.placePinOnTop(sessionId, row.serverId)
  }

  private async placePinOnTop(sessionId: string, serverId: string): Promise<void> {
    let firstKey: string | null = null
    for (const { pin } of this.pinnedEntries) {
      const key = pin.sessionId === sessionId ? null : this.pinOrderKeyOf(pin)
      if (key !== null && (firstKey === null || key < firstKey)) firstKey = key
    }
    const orderKey = firstKey === null ? null : orderKeyBetween(null, firstKey)
    if (orderKey) await sessionListStore.setListOrder({ serverId, sessionId }, { pinOrderKey: orderKey }).catch(() => {})
  }

  async togglePinnedSession(tabId: string): Promise<void> {
    const tab = this.session.tabs[tabId]
    const session = this.session.sessionFor(tabId)
    if (!tab || !session?.agentSessionId || !this.canPinSession(session.id)) return

    const pinServerId = serverConnections.resolveId(runHost(session.run))
    const existingIndex = this.pinnedSessions.findIndex((row) =>
      row.sessionId === session.id && row.serverId === pinServerId,
    )
    const existing = existingIndex !== -1 ? this.pinnedSessions[existingIndex] : undefined
    const pin: PinnedSession = {
      sessionId: session.id,
      serverId: pinServerId,
      provider: session.run.provider ?? this.settings.activeAgent,
      title: sessionTitle(session),
      cwd: workingPlace(session.run)?.path ?? runDirectoryName(session.run),
      pinnedAt: existing?.pinnedAt ?? Date.now(),
    }
    if (existing) this.pinnedSessions.splice(existingIndex, 1)
    else this.pinnedSessions.push(pin)
    saveCachedPinnedSessions(this.pinnedSessions)
    try {
      await serverConnections.apiFor(pinServerId).togglePinnedSession(pin)
    } catch (error) {
      if (existing) {
        this.pinnedSessions.splice(existingIndex, 0, existing)
      } else {
        const addedIndex = this.pinnedSessions.findIndex((row) => row.sessionId === pin.sessionId && row.serverId === pin.serverId)
        if (addedIndex !== -1) this.pinnedSessions.splice(addedIndex, 1)
      }
      saveCachedPinnedSessions(this.pinnedSessions)
      throw error
    }
    if (existing) void this.offerUnpinUndo(pin, pinServerId)
    else await this.placePinOnTop(session.id, pinServerId)
  }

  private async offerUnpinUndo(pin: PinnedSession, serverId: string): Promise<void> {
    const { toasts } = await import('../../lib/toasts')
    toasts.undo(`Unpinned ${pin.title || 'session'}`, () => {
      void (async () => {
        if (this.isPinned(pin.sessionId, serverId)) return
        this.pinnedSessions.push(pin)
        saveCachedPinnedSessions(this.pinnedSessions)
        try {
          await serverConnections.apiFor(serverId).togglePinnedSession(pin)
        } catch {
          const idx = this.pinnedSessions.findIndex((row) => row.sessionId === pin.sessionId && row.serverId === pin.serverId)
          if (idx !== -1) {
            this.pinnedSessions.splice(idx, 1)
            saveCachedPinnedSessions(this.pinnedSessions)
          }
          toasts.error("Couldn't restore the pin")
        }
      })()
    })
  }

  async renameSession(tabId: string, title: string): Promise<void> {
    const sessionId = this.session.sessionFor(tabId)?.id
    await this.session.metadata.renameTab(tabId, title)
    const serverId = runHost(this.session.sessionFor(tabId)?.run)
    if (!sessionId || !serverId) return
    const resolved = serverConnections.resolveId(serverId)
    const pin = this.pinnedSessions.find((entry) => entry.sessionId === sessionId && entry.serverId === resolved)
    if (pin) {
      const nextTitle = title.trim()
      if (nextTitle && pin.title !== nextTitle) {
        pin.title = nextTitle
        saveCachedPinnedSessions(this.pinnedSessions)
      }
    }
  }

  async regeneratePinnedSessionTitle(pin: PinnedSession): Promise<void> {
    if (this.regeneratingPinnedSessionIds.has(pin.sessionId)) {
      throw new Error('The session title is already regenerating.')
    }
    const owningServerId = pin.serverId ?? serverConnections.defaultServerId()
    if (!owningServerId) throw new Error("Couldn't find the session's host.")
    const serverId = serverConnections.resolveId(owningServerId)
    const api = serverConnections.apiFor(serverId)
    this.regeneratingPinnedSessionIds.add(pin.sessionId)
    try {
      const info = await api.getSessionInfo(pin.sessionId)
      const openingPrompt = info?.firstMessage?.trim()
      if (!openingPrompt) throw new Error("Couldn't find the session's opening prompt.")
      const metadata = await api.generateSessionMetadata(openingPrompt, info?.cwd || pin.cwd, { sessionId: pin.sessionId })
      if (!metadata) throw new Error("Couldn't generate a new session title.")
      await api.setSessionTitle(pin.sessionId, metadata.title, 'generated')
      await this.loadPinnedSessions()
    } finally {
      this.regeneratingPinnedSessionIds.delete(pin.sessionId)
    }
  }

  async unpinSession(pin: PinnedSession): Promise<void> {
    const serverId = pin.serverId
    if (!serverId) return
    const api = serverConnections.apiFor(serverConnections.resolveId(serverId))
    await api.togglePinnedSession($state.snapshot(pin))
    await this.loadPinnedSessions()
  }

  async openPinnedSession(pin: PinnedSession): Promise<void> {
    const openTabId = this.openTabIdForPinned(pin)
    const serverId = openTabId ? this.session.serverIdFor(openTabId) : pin.serverId
    if (serverId) this.acknowledgeSession(serverId, pin.sessionId)
    if (openTabId) {
      this.selectTab(openTabId)
      return
    }
    const version = ++this.selectionVersion
    await this.session.opening.resumeSession({
      provider: pin.provider,
      sessionId: pin.sessionId,
      serverId: pin.serverId,
      slug: null,
      firstMessage: pin.title,
      lastTimestamp: new Date(pin.pinnedAt).toISOString(),
      size: 0,
      cwd: pin.cwd,
      projectPath: '',
    }, { stillWanted: () => version === this.selectionVersion })
  }
}

export const [getSessionSidebarStore, setSessionSidebarStore] = createAppContext<SessionSidebarStore>('session-sidebar')
