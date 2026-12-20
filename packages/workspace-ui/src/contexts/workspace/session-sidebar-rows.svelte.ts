import { SvelteSet } from 'svelte/reactivity'
import { untrack } from 'svelte'
import {
  worktreeProjectRoot,
  type AgentId,
  type PinnedSession,
  type RunConfig,
  type Session,
  type SessionReference,
  type Tab,
} from '@solus/contracts/types'
import type { Issue } from '@solus/contracts/task-types'
import { parseGitHubPullRequestUrl } from '@solus/contracts/providers'
import { makePrompt } from './session.factories'
import { existingTaskId } from './session-draft.svelte'
import { firstActivityAt, lastActivityAt, turnStartedAt, withLazyActivity } from './session-activity'
import {
  dedupePrChoices,
  reconcileSidebarSessions,
  sessionRowLifecycle,
  sidebarSectionOf,
  sortSharedRows,
  projectFilterChoices,
  resolveProjectFilter,
  sortSidebarRowsByCreation,
  sortRowsByOrderKey,
  sortSidebarSessions,
  sidebarLinkedIssue,
  sidebarStatusFor,
  tabRowBranchName,
  type ProjectFilterChoice,
  type SidebarLinkedIssue,
  type SidebarSession,
  type PrChoice,
} from '../../components/session/lib/sidebar-rows'
import { draftTitle, sessionDraftTitle, type DraftRow } from '../../components/session/lib/draft-list'
import { CHATS_GROUP_KEY, groupKeyFor } from '../projects/folders.store.svelte'
import { CHAT_LABEL } from '../../lib/paths'
import { isChat } from '@solus/contracts/chat'
import type { ListProjectOption } from '../../components/ui/list-page/list-page'
import { pickerProjectKeys } from '../../components/session/unified-picker/lib/picker-scope'
import { executionAttention } from '../../components/session/lib/sidebar-session-status'
import { nestedRowParents } from '../../components/session/lib/session-tree'
import { SidebarReturnOrder } from '../../components/session/lib/sidebar-return-order'
import { compareOrderKeys } from '../../components/session/lib/sidebar-order-keys'
import type { PinnedEntry, SidebarSection } from '../../components/session/lib/sidebar-list-items'
import { getAttentionState, sessionLimitResetsAt, sessionName, sessionTitle, type AttentionState } from '../../lib/sessionUtils'
import { environmentBranchKey, environmentProjectKey, type SessionEnvironment } from '../git/session-environment.store.svelte'
import type { PlanStore } from '../plans/plan.store.svelte'
import type { SettingsContext } from '../app/settings.context.svelte'
import type { WorkspaceContext } from './workspace.context.svelte'
import type { PrsStore } from '../prs/prs.store.svelte'
import { repositoryKeyOf } from '@solus/contracts/repository-key'
import { checksPresentation } from '../../components/prs/lib/checks'
import { serverConnections } from '@solus/client-core/server-connections'
import type { HostReadiness } from '@solus/client-core/host-readiness'
import { hostKey } from '@solus/client-core/host-key'
import { isSolusApiId } from '@solus/contracts/uplink'
import { type SessionHomeHosts } from '../../components/session/lib/session-home'
import { snoozeWakeDelay } from '../../components/session/lib/snooze'
import { pullRequestIdentityOf } from '@solus/contracts/session-pull-requests'
import { sessionPrLink, sessionPullRequestsStore } from '../prs/session-pull-requests.store.svelte'
import { sessionListStore, type ListedSession } from './session-list.store.svelte'
import { isUnopenedShare } from './shared-sessions'
import { canDriveSession } from '../sharing/resource-roles'
import { projectIdOf, homeHost, runDirectoryName, runHost } from './run-location'
import { projectOnClient } from '../projects/project-rules'
import { usesWindowFilter, visibleInWindow } from '@solus/client-core/organization-filter'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { serversStore, type ServerItem } from '../connections/servers.store.svelte'
import {
  hiddenHostsAfterToggle,
  isHostShown,
  projectFilterAfterHostChange,
  type HostFilterChange,
} from '../../components/session/lib/host-filter'
import { hostPathBaseName } from '@solus/contracts/host-path'

export type SidebarSessionChild = {
  tabId?: string
  sessionId?: string
  parentSessionId?: string | null
  projectKey?: string
  projectId?: string
  branchName: string | null
  worktreePath?: string | null
  label: string
  attention: AttentionState
  unread: boolean
  serverId: string | null
  provider?: AgentId | null
  earlierProviders?: readonly AgentId[]
  modelId?: string | null
  runStartedAt: number
  limitResetsAt?: number
  lastActivityAt: number
  runnerOffline?: boolean
}

function placeLabel(projectKey: string, projectId: string | null | undefined): string {
  const project = projectId ? projectOnClient(projectId) : undefined
  return project?.name ?? projectLabel(projectKey)
}

function sessionProjectId(session: Session | undefined): string | undefined {
  return session ? (projectIdOf(session.run) ?? undefined) : undefined
}

function projectLabel(projectKey: string): string {
  if (isChat(projectKey)) return CHAT_LABEL
  return projectKey === '~' ? '~' : hostPathBaseName(projectKey)
}

export function runGroupKey(run: Pick<RunConfig, 'location'>, projectKey: string): string {
  return groupKeyFor(homeHost(run), projectKey)
}

function listedRowProject(listed: ListedSession) {
  const projectKey = worktreeProjectRoot(listed.projectPath ?? '~')
  return { projectKey, groupKey: groupKeyFor(listed.serverId, projectKey, listed.repositoryKey) }
}

function tabRowProject(listed: ListedSession | undefined, environment: SessionEnvironment, run: RunConfig) {
  if (listed?.cloudOnly) return listedRowProject(listed)
  const projectKey = environmentProjectKey(environment, run)
  return { projectKey, groupKey: runGroupKey(run, projectKey) }
}

export function mountedSidebarTabIds(
  tabOrder: readonly string[],
  tabs: Readonly<Record<string, Tab>>,
  organizationIdForTab: (tabId: string) => string | undefined = () => undefined,
  activeOrganizationId: string | null = null,
  usesFilterForTab: (tabId: string) => boolean = () => true,
): string[] {
  const mounted = tabOrder.filter((tabId) => !!tabs[tabId])
  const seen = new Set(mounted)
  for (const tabId of Object.keys(tabs)) {
    if (seen.has(tabId)) continue
    mounted.push(tabId)
    seen.add(tabId)
  }
  return mounted.filter((tabId) => visibleInWindow(organizationIdForTab(tabId), activeOrganizationId, usesFilterForTab(tabId)))
}

export function registrySessionHomes(): SessionHomeHosts {
  return {
    isSolusApi: isSolusApiId,
    isConnected: (serverId) => !!serverId && serverConnections.readinessFor(serverId).readiness === 'ready',
  }
}

export class SessionSidebarRows {
  private taskModelsById = new Map<string, SidebarSession>()
  private hasSettledBootLocation = false

  pinnedSessions = $state<PinnedSession[]>([])
  visibleTabIds: string[] = $derived.by(() => mountedSidebarTabIds(
    this.session.tabOrder,
    this.session.tabs,
    (tabId) => this.session.sessionFor(tabId)?.organizationId ?? undefined,
    this.activeOrganizationId(),
    (tabId) => {
      const session = this.session.sessionFor(tabId)
      return usesWindowFilter(session ? runHost(session.run) : null, hostCatalog.cloudHostIds())
    },
  ))

  protected tabIdBySessionId: Map<string, string> = $derived.by(() => {
    const bySessionId = new Map<string, string>()
    for (const tabId of this.visibleTabIds) {
      const tab = this.session.tabs[tabId]
      const session = this.session.sessionFor(tabId)
      if (!tab) continue
      bySessionId.set(tab.sessionId, tabId)
      if (session) bySessionId.set(hostKey(runHost(session.run), tab.sessionId), tabId)
    }
    return bySessionId
  })

  lifecycleNow = $state(Date.now())
  readonly regeneratingPinnedSessionIds = new SvelteSet<string>()

  private pendingTaskFor(session: Session | null | undefined): Issue | undefined {
    const taskId = session ? existingTaskId(session.task) : undefined
    if (!taskId) return undefined
    return this.session.issuesStore.tasks.find((candidate) => candidate.id === taskId)
  }

  automationName(automationId: string | undefined, serverId: string | null | undefined): string | undefined {
    if (!automationId || !serverId) return
    const store = this.session.automationsStore
    if (store.hostFor(automationId) === serverConnections.resolveId(serverId)) return store.get(automationId)?.name
  }

  protected tabStatus(session: Session) {
    const serverId = runHost(session.run)
    const execution = this.session.sessions.executionSinceTurnStart(serverId, session.id, session.currentTurnStartedAt)
    const state = sessionListStore.stateFor(session.id)
    const unread = !state?.settledAt && !!state?.readState?.unread
    const attention = getAttentionState(session, this.planStore.plans, execution, unread)
    const runStartedAt = attention === 'running' ? execution?.current?.startedAt ?? turnStartedAt(session) : 0
    const limitResetsAt = execution?.current?.rateLimitResetsAt ?? sessionLimitResetsAt(session) ?? undefined
    return { serverId, state, unread, attention, runStartedAt, limitResetsAt }
  }

  private buildSessionRow(
    tabId: string,
    session: Session,
    linkedTask: SidebarLinkedIssue | undefined,
    key: string,
  ): SidebarSession {
    const share = linkedTask ? undefined : sessionListStore.shareFacts(session.id)?.share
    const environment = this.session.environment.environmentFor(this.session.sessionFor(tabId)?.run)
    const listed = sessionListStore.listed(session.id)
    const isCloudCopy = !!listed?.cloudOnly
    const { projectKey, groupKey } = tabRowProject(listed, environment, session.run)
    const { serverId, state, unread, attention, runStartedAt, limitResetsAt } = this.tabStatus(session)
    const isSettled = !!state?.settledAt
    const lifecycle = sessionRowLifecycle(state, attention, this.lifecycleNow, state?.viewedAt ?? 0)
    const automationId = session.startedBy?.kind === 'automation'
      ? session.startedBy.automationId
      : listed?.automationId
    const row: SidebarSession = {
      id: tabId,
      key,
      title: sessionTitle(session),
      automationId,
      automationName: this.automationName(automationId, serverId),
      projectKey,
      projectLabel: placeLabel(projectKey, projectIdOf(session.run)),
      groupKey,
      projectId: projectIdOf(session.run) ?? undefined,
      branchName: tabRowBranchName(environment, listed?.branch),
      worktreePath: environment.worktreePath,
      serverId,
      status: sidebarStatusFor(attention, isSettled),
      attention,
      unread,
      createdAt: firstActivityAt(session),
      runStartedAt,
      limitResetsAt,
      lifecycle: lifecycle.lifecycle,
      completedAt: lifecycle.completedAt,
      snoozedUntil: lifecycle.snoozedUntil,
      snoozeNote: state?.snoozeNote ?? null,
      lastReadAt: lifecycle.lastReadAt,
      woke: lifecycle.woke,
      tabIds: [tabId],
      linkedTask,
      share,
      isCloudCopy,
    }
    return row
  }

  private buildListedSessionRow(listed: ListedSession): SidebarSession {
    const { projectKey, groupKey } = listedRowProject(listed)
    const state = sessionListStore.stateFor(listed.sessionId)
    const execution = this.session.sessions.executionFor(listed.serverId, listed.sessionId)
    const unread = !state?.settledAt && !!state?.readState?.unread
    const attention = executionAttention(execution, unread)
    const lifecycle = sessionRowLifecycle(state, attention, this.lifecycleNow, state?.viewedAt ?? 0)
    const rowId = `session:${listed.sessionId}`
    const linkedTask = sidebarLinkedIssue(this.session.issuesStore.tasksForSession(listed.sessionId))
    const share = listed.share
    const row: SidebarSession = {
      id: rowId,
      key: rowId,
      sessionId: listed.sessionId,
      title: listed.title ?? 'Session',
      automationId: listed.automationId,
      automationName: this.automationName(listed.automationId, listed.serverId),
      projectKey,
      projectLabel: placeLabel(projectKey, listed.projectId),
      groupKey,
      projectId: listed.projectId,
      branchName: listed.branch,
      serverId: listed.serverId,
      provider: listed.opensWith.provider,
      status: sidebarStatusFor(attention, !!state?.settledAt),
      attention,
      limitResetsAt: execution?.current?.rateLimitResetsAt,
      unread: unread || isUnopenedShare(share, sessionListStore.openedGrantAt(listed.sessionId)),
      createdAt: listed.createdAt,
      runStartedAt: execution?.current?.startedAt ?? 0,
      lifecycle: lifecycle.lifecycle,
      completedAt: lifecycle.completedAt,
      snoozedUntil: lifecycle.snoozedUntil,
      snoozeNote: state?.snoozeNote ?? null,
      lastReadAt: lifecycle.lastReadAt,
      woke: lifecycle.woke,
      tabIds: [],
      linkedTask,
      share,
      isCloudCopy: !!listed.cloudOnly,
    }
    return row
  }

  allRows: SidebarSession[] = $derived.by(() => {
    const mountedRows: SidebarSession[] = []
    const mountedSessionIds = new Set<string>()
    for (const tabId of this.visibleTabIds) {
      const session = this.session.sessionFor(tabId)
      const tab = this.session.tabs[tabId]
      if (!session || !tab) continue
      const key = mountedSessionIds.has(session.id) ? tabId : `session:${session.id}`
      mountedSessionIds.add(session.id)
      const linkedTasks = this.session.issuesStore.tasksForSession(session.id)
      const pendingTask = linkedTasks.length ? undefined : this.pendingTaskFor(session)
      mountedRows.push(this.buildSessionRow(
        tabId,
        session,
        sidebarLinkedIssue(pendingTask ? [pendingTask] : linkedTasks),
        key,
      ))
    }

    const listedSessions = sessionListStore.sessionsInOrganization(this.activeOrganizationId())
      .filter((listed) => !mountedSessionIds.has(listed.sessionId))
      .map((listed) => this.buildListedSessionRow(listed))

    return reconcileSidebarSessions(
      this.taskModelsById,
      sortSidebarRowsByCreation([...mountedRows, ...listedSessions]),
    )
  })

  protected readonly completingChildTabIds = new SvelteSet<string>()

  catalogRows: SidebarSession[] = $derived(this.allRows.filter((row) => {
    if (this.completingChildTabIds.has(row.id)) return false
    const sessionId = this.sessionIdOfRow(row)
    return !sessionId || !sessionListStore.isCompletedShare(sessionId)
  }))

  private hiddenHostIds: ReadonlySet<string> = $derived.by(() => new Set(this.settings.sidebarHiddenHosts))

  hostFilterChoices: ServerItem[] = $derived(serversStore.executionServers)

  showsHost(serverId: string | null | undefined): boolean {
    if (!this.hiddenHostIds.size) return true
    return isHostShown(serverId ? serverConnections.resolveId(serverId) : serverId, this.hiddenHostIds)
  }

  private hostRows: SidebarSession[] = $derived(
    this.hiddenHostIds.size ? this.catalogRows.filter((row) => this.showsHost(row.serverId)) : this.catalogRows,
  )

  private hostProjectKeys: string[] = $derived.by(() => this.session.logicalProjects
    .filter((project) => !this.hiddenHostIds.size || project.checkouts.some((checkout) => this.showsHost(checkout.serverId)))
    .map(({ key }) => key))

  private projectHostIds(projectKey: string): string[] {
    const hostIds = new Set<string>()
    const project = this.session.logicalProjects.find((candidate) => candidate.key === projectKey)
    for (const checkout of project?.checkouts ?? []) hostIds.add(serverConnections.resolveId(checkout.serverId))
    for (const row of this.catalogRows) {
      if (row.groupKey === projectKey && row.serverId) hostIds.add(serverConnections.resolveId(row.serverId))
    }
    return [...hostIds]
  }

  setHostShown(change: HostFilterChange): void {
    const hostIds = this.hostFilterChoices.map((host) => host.id)
    const previous = this.hiddenHostIds
    const next = hiddenHostsAfterToggle(previous, hostIds, change)
    const savedFilter = this.settings.sidebarProjectFilter
    const projectFilter = savedFilter
      ? projectFilterAfterHostChange(savedFilter, previous, new Set(next), hostIds, this.projectHostIds(savedFilter))
      : null
    this.settings.setLayout('sidebarHiddenHosts', next)
    if (projectFilter !== savedFilter) this.setProjectFilter(projectFilter)
  }

  protected nestedParentRowIds: Map<string, string> = $derived.by(() => {
    const parentSessionOf = new Map<string, string>()
    const rowOfSession = new Map<string, string>()
    for (const row of this.catalogRows) {
      if (row.sessionId) rowOfSession.set(row.sessionId, row.id)
      for (const tabId of row.tabIds) {
        const session = this.session.sessionFor(tabId)
        if (!session) continue
        rowOfSession.set(session.id, row.id)
        if (session.parentSessionId) parentSessionOf.set(row.id, session.parentSessionId)
      }
    }
    return nestedRowParents(this.catalogRows, parentSessionOf, rowOfSession)
  })

  private nestedSessionsByRowId: Map<string, SidebarSessionChild[]> = $derived.by(() => {
    const byRowId = new Map<string, SidebarSessionChild[]>()
    for (const row of this.catalogRows) {
      const parentRowId = this.nestedParentRowIds.get(row.id)
      const tabId = row.tabIds[0]
      if (!parentRowId || !tabId) continue
      const session = this.session.sessionFor(tabId)
      const child = withLazyActivity(
        { ...this.liveChildFor(tabId), projectKey: row.projectKey, sessionId: session?.id, parentSessionId: session?.parentSessionId },
        () => this.tabActivityAt(tabId),
      )
      const children = byRowId.get(parentRowId) ?? []
      children.push(child)
      byRowId.set(parentRowId, children)
    }
    return byRowId
  })

  private readonly expandedGroups = new SvelteSet<string>()

  nestedSessionsFor(row: SidebarSession): SidebarSessionChild[] {
    return this.nestedSessionsByRowId.get(row.id) ?? []
  }

  isNestedOpen(row: SidebarSession): boolean {
    return this.expandedGroups.has(row.id)
  }

  setNestedOpen(row: SidebarSession, isOpen: boolean): void {
    if (isOpen) this.expandedGroups.add(row.id)
    else this.expandedGroups.delete(row.id)
  }

  private withoutNested(rows: SidebarSession[]): SidebarSession[] {
    return rows.filter((row) => !this.nestedParentRowIds.has(row.id))
  }

  private projectOptionsFor(groupKeys: readonly string[]): ListProjectOption[] {
    const projects = new Map(
      this.session.projectOptionsFor(groupKeys.filter((key) => key !== CHATS_GROUP_KEY && key !== '~'))
        .map((option) => [option.key, option]),
    )
    return groupKeys.flatMap((key): ListProjectOption[] => {
      const project = projects.get(key)
      if (project) return [project]
      if (key !== CHATS_GROUP_KEY && key !== '~') return []
      return [{ key, projectKey: key, serverId: '', label: key === CHATS_GROUP_KEY ? CHAT_LABEL : '~', available: true }]
    })
  }

  activityAtFor(task: SidebarSession): number {
    let latest = 0
    for (const tabId of task.tabIds) {
      const session = this.session.sessionFor(tabId)
      if (session) latest = Math.max(latest, lastActivityAt(session))
    }
    return latest
  }

  sentAtFor(task: SidebarSession): number {
    let latest = 0
    for (const tabId of task.tabIds) {
      latest = Math.max(latest, this.session.sessionFor(tabId)?.lastSentAt ?? 0)
    }
    return latest
  }

  currentProjectKey: string | null = $derived.by(() => {
    const sourceId = this.session.focusedSourceId
    const draft = sourceId ? this.session.drafts.sessionDrafts.get(sourceId) : undefined
    const run = draft?.run ?? (sourceId ? this.session.sessionFor(sourceId)?.run : undefined)
    if (!run) return null
    const projectKey = environmentProjectKey(this.session.environment.environmentFor(run), run)
    if (!projectKey || projectKey === '~' || isChat(projectKey)) return null
    return runGroupKey(run, projectKey)
  })

  pickerProjectOptions: ListProjectOption[] = $derived.by(() =>
    this.session.projectOptionsFor(pickerProjectKeys(
      this.currentProjectKey,
      this.session.logicalProjects.map((project) => project.key),
    )).map((option) => ({ ...option, available: true })),
  )

  private openProjectFilter: string | null = $derived.by(() =>
    resolveProjectFilter(this.settings.sidebarProjectFilter, this.hostRows, this.hostProjectKeys),
  )

  scopedProject: ProjectFilterChoice | null = $derived.by(() => {
    const filter = this.openProjectFilter
    if (!filter) return null
    return this.projectFilterChoices.find((choice) => choice.key === filter) ?? null
  })

  activeRows: SidebarSession[] = $derived(this.catalogRows.filter((task) => task.lifecycle === 'active'))

  private returnOrder = new SidebarReturnOrder()

  private openRows: SidebarSession[] = $derived.by(() => {
    const parked = this.parkedSessionTabIds
    this.returnOrder.observe(this.activeRows, Date.now(), (row) => this.storedOrderKey(this.sessionIdOfRow(row), 'activeOrderKey'))
    return this.inFilter(this.withoutNested(this.activeRows).filter((row) =>
      !row.tabIds.some((tabId) => parked.has(tabId)),
    ))
  })

  sessionRows: SidebarSession[] = $derived(sortRowsByOrderKey(
    this.openRows.filter((row) => this.sectionOf(row) === 'sessions'),
    (row) => this.activeOrderKeyOf(row),
  ))

  private storedOrderKey(sessionId: string | null, field: 'pinOrderKey' | 'activeOrderKey'): string | null {
    return (sessionId ? sessionListStore.stateFor(sessionId)?.[field] : null) ?? null
  }

  activeOrderKeyOf(row: SidebarSession): string {
    return this.returnOrder.sortKey(row, this.storedOrderKey(this.sessionIdOfRow(row), 'activeOrderKey'))
  }

  pinOrderKeyOf(pin: PinnedSession): string | null {
    return this.storedOrderKey(pin.sessionId, 'pinOrderKey')
  }

  workingRows: SidebarSession[] = $derived(this.openRows.filter((row) => this.sectionOf(row) === 'working'))

  cloudRows: SidebarSession[] = $derived.by(() => {
    const lastActivityAtOf = (row: SidebarSession) => {
      const sessionId = this.sessionIdOfRow(row)
      return (sessionId ? sessionListStore.listed(sessionId)?.lastActivityAt : undefined) ?? row.createdAt
    }
    return this.openRows.filter((row) => this.sectionOf(row) === 'cloud')
      .toSorted((a, b) => lastActivityAtOf(b) - lastActivityAtOf(a) || a.key.localeCompare(b.key))
  })

  sharedRows: SidebarSession[] = $derived.by(() => {
    const parked = this.parkedSessionTabIds
    return sortSharedRows(this.inFilter(this.withoutNested(this.catalogRows).filter((row) =>
      this.sectionOf(row) === 'shared' && !row.tabIds.some((tabId) => parked.has(tabId)),
    )))
  })

  snoozedRows: SidebarSession[] = $derived(
    this.inFilter(this.withoutNested(this.catalogRows).filter((task) => this.sectionOf(task) === 'snoozed'))
      .toSorted((a, b) => a.snoozedUntil - b.snoozedUntil || a.id.localeCompare(b.id)),
  )
  completedRows: SidebarSession[] = $derived(
    this.inFilter(this.withoutNested(this.catalogRows).filter((task) => this.sectionOf(task) === 'completed'))
      .toSorted((a, b) => b.completedAt - a.completedAt || a.key.localeCompare(b.key)),
  )

  pinnedEntries: PinnedEntry[] = $derived.by(() => {
    const rowByPin = new Map<PinnedSession, SidebarSession>()
    for (const row of this.withoutNested(this.catalogRows)) {
      const pin = this.pinFor(this.sessionIdOfRow(row), row.serverId)
      if (pin) rowByPin.set(pin, row)
    }
    return this.pinnedSessions.filter((pin) => this.isPinned(pin.sessionId, pin.serverId) && this.showsHost(pin.serverId))
      .toSorted((a, b) => compareOrderKeys(this.pinOrderKeyOf(a), this.pinOrderKeyOf(b)) || b.pinnedAt - a.pinnedAt)
      .map((pin) => ({ pin, row: rowByPin.get(pin) ?? null }))
  })

  pinnedRows: SidebarSession[] = $derived(this.pinnedEntries.flatMap((entry) => (entry.row ? [entry.row] : [])))

  private sectionOf(row: SidebarSession): SidebarSection {
    return sidebarSectionOf(row, this.isPinned(this.sessionIdOfRow(row), row.serverId))
  }

  projectFilterChoices: ProjectFilterChoice[] = $derived(
    projectFilterChoices(
      this.hostRows,
      (keys) => this.projectOptionsFor(keys),
      this.hostProjectKeys,
    ),
  )

  private inFilter(tasks: SidebarSession[]): SidebarSession[] {
    const filter = this.scopedProject?.key ?? null
    if (!filter && !this.hiddenHostIds.size) return tasks
    return tasks.filter((task) => (!filter || task.groupKey === filter) && this.showsHost(task.serverId))
  }

  readonly parkedSessionTabIds: Set<string> = $derived.by(() => {
    const composing = new Set<string>()
    const panes = this.session.hasCompanionPanes
      ? this.session.router.panes
      : [this.session.router.leadingPane]
    for (const pane of panes) {
      const tabId = this.session.chatTabIn(pane.id)
      if (tabId) composing.add(tabId)
    }
    const parked = new Set<string>()
    for (const row of this.activeRows) {
      for (const tabId of row.tabIds) {
        if (composing.has(tabId)) continue
        const prompt = this.session.sessionFor(tabId)?.prompt
        if (prompt && (prompt.text.trim() || prompt.attachments.length > 0)) parked.add(tabId)
      }
    }
    return parked
  })

  draftReferenceForRow(row: DraftRow): SessionReference | null {
    const source = row.tabId
      ? this.session.sessionFor(row.tabId)
      : this.session.drafts.sessionDrafts.get(row.draftId)
    if (!source) return null
    return {
      sessionId: source.id,
      provider: source.run.provider ?? this.session.settings.activeAgent,
      title: row.title,
      cwd: runDirectoryName(source.run),
      serverId: runHost(source.run),
    }
  }

  discardDraftRow(row: DraftRow): (() => void) | null {
    if (row.tabId) {
      const session = this.session.sessionFor(row.tabId)
      if (!session) return null
      const prompt = $state.snapshot(session.prompt)
      session.prompt = makePrompt()
      const cleared = session.prompt
      return () => {
        const current = this.session.sessionFor(row.tabId!)
        if (current === session && current.prompt === cleared
          && !current.prompt.text.trim() && current.prompt.attachments.length === 0) {
          current.prompt = prompt
        }
      }
    }
    const spec = this.session.drafts.discardSessionDraft(row.draftId)
    if (!spec) return null
    return () => this.session.drafts.restoreSessionDrafts({
      order: [row.draftId],
      drafts: { [row.draftId]: spec },
    })
  }

  draftRows: DraftRow[] = $derived.by(() => {
    const composing = this.session.drafts.composingDraftIds
    const filter = this.scopedProject?.key ?? null
    const rows: DraftRow[] = []
    for (const draft of this.session.drafts.sessionDrafts.values()) {
      if (draft.isEmpty || composing.has(draft.id) || !this.showsHost(runHost(draft.run))) continue
      const projectKey = environmentProjectKey(this.session.environment.environmentFor(draft.run), draft.run)
      const groupKey = runGroupKey(draft.run, projectKey)
      if (filter && projectKey !== '~' && groupKey !== filter) continue
      rows.push({
        draftId: draft.id,
        title: draftTitle(draft.prompt),
        projectKey,
        projectLabel: placeLabel(projectKey, projectIdOf(draft.run)),
        groupKey,
        projectId: projectIdOf(draft.run) ?? undefined,
        serverId: runHost(draft.run),
        hasAttachments: draft.prompt.attachments.length > 0,
      })
    }
    for (const tabId of this.parkedSessionTabIds) {
      const session = this.session.sessionFor(tabId)
      if (!session || this.isPinned(session.id, runHost(session.run)) || !this.showsHost(runHost(session.run))) continue
      const projectKey = environmentProjectKey(this.session.environment.environmentFor(session.run), session.run)
      const groupKey = runGroupKey(session.run, projectKey)
      if (filter && projectKey !== '~' && groupKey !== filter) continue
      rows.push({
        draftId: `session:${tabId}`,
        tabId,
        title: sessionDraftTitle(session),
        projectKey,
        projectLabel: placeLabel(projectKey, projectIdOf(session.run)),
        groupKey,
        projectId: projectIdOf(session.run) ?? undefined,
        serverId: runHost(session.run),
        hasAttachments: session.prompt.attachments.length > 0,
      })
    }
    return rows
  })

  rowForTab(tabId: string): SidebarSession | null {
    return this.catalogRows.find((task) => task.tabIds.includes(tabId)) ?? null
  }

  activeRow: SidebarSession | null = $derived.by(() => this.rowForTab(this.session.activeTabId))

  onScreenSessionRowId: string | null = $derived.by(() => this.rowForTab(this.session.onScreenTabId)?.id ?? null)

  onScreenRowId: string | null = $derived(
    (this.onScreenSessionRowId && this.nestedParentRowIds.get(this.onScreenSessionRowId)) || this.onScreenSessionRowId,
  )

  shelfRevealRowId: string | null = $derived(this.onScreenRowId)

  rowsForProject(groupKey: string | null | undefined): SidebarSession[] {
    if (!groupKey) return []
    return sortSidebarSessions(
      this.catalogRows.filter((task) => task.groupKey === groupKey),
      (task) => this.activityAtFor(task),
    )
  }

  activeRowSessions: SidebarSessionChild[] = $derived.by(() => {
    return this.sessionsForTab(this.session.activeTabId)
  })

  sessionsForTab(tabId: string): SidebarSessionChild[] {
    const task = this.rowForTab(tabId)
    return task ? this.sessionsFor(task) : []
  }

  setProjectFilter(projectKey: string | null): void {
    this.settings.setLayout('sidebarProjectFilter', projectKey)
  }

  prSessionCount(rows: readonly SidebarSession[]): number {
    const linked = new Set<string>()
    for (const row of rows) {
      const sessionId = this.sessionIdOfRow(row)
      if (!row.serverId || !sessionId || linked.has(sessionId)) continue
      if (sessionPullRequestsStore.hasLinks(sessionId) || row.tabIds.some((tabId) => this.mountedPr(sessionId, tabId))) {
        linked.add(sessionId)
      }
    }
    return linked.size
  }

  prChoicesFor(task: SidebarSession): PrChoice[] {
    const serverId = task.serverId
    if (!serverId) return []
    return this.withRequiredChecks(serverId, dedupePrChoices([
      ...this.sessionPrChoices(this.sessionIdOfRow(task), serverId, task.projectKey),
      ...this.mountedPrChoices(this.sessionIdOfRow(task), task.tabIds, serverId, task.projectKey),
    ]))
  }

  prChoicesForSession(serverId: string, sessionId: string, tabId: string | null): PrChoice[] {
    return this.withRequiredChecks(serverId, dedupePrChoices([
      ...this.sessionPrChoices(sessionId, serverId, null),
      ...this.mountedPrChoices(sessionId, tabId ? [tabId] : [], serverId, null),
    ]))
  }

  private withRequiredChecks(serverId: string, choices: PrChoice[]): PrChoice[] {
    for (const choice of choices) choice.requiredChecksFail = this.requiredChecksFail(serverId, choice)
    return choices
  }

  private requiredChecksFail(serverId: string, choice: PrChoice): boolean {
    const pullRequest = choice.pullRequest
    if (!pullRequest) return false
    const summary = this.pullRequestProjects.checksIn(serverId, repositoryKeyOf(pullRequest.baseRepo), choice.number)
    if (!summary) return false
    const headSha = 'headSha' in pullRequest ? pullRequest.headSha : null
    return checksPresentation(summary, headSha, false).state === 'failing'
  }

  pullRequestUnlink(serverId: string | null, sessionId: string | null, choice: PrChoice): (() => Promise<void>) | null {
    if (!sessionId || !serverId || !canDriveSession(serverId, sessionId, 'edit')) return null
    const identity = sessionPullRequestsStore.linksFor(sessionId)
      .find((link) => link.repository === choice.targetScope.toLowerCase() && link.number === choice.number)
      ?? (choice.url ? pullRequestIdentityOf(choice.url) : null)
    if (!identity) return null
    return () => sessionPullRequestsStore.unlink(serverId, { sessionId, ...identity })
  }

  sessionIdOfRow(task: SidebarSession): string | null {
    const tabId = task.tabIds[0]
    return (tabId ? this.session.tabs[tabId]?.sessionId : undefined) ?? task.sessionId ?? null
  }

  private sessionPrChoices(sessionId: string | null, serverId: string, projectKey: string | null): PrChoice[] {
    return sessionPullRequestsStore.linksFor(sessionId).flatMap((link) => {
      const pr = this.pullRequestProjects.linkedPr(serverId, sessionPrLink(link), projectKey)
      return pr ? [pr] : []
    })
  }

  private mountedPr(sessionId: string | null, tabId: string) {
    const session = this.session.sessionFor(tabId)
    if (!session) return null
    const url = this.session.environment.environmentFor(session.run).status?.prUrl
    return url && !sessionPullRequestsStore.isDismissed(sessionId, url) ? parseGitHubPullRequestUrl(url) : null
  }

  private mountedPrChoices(sessionId: string | null, tabIds: readonly string[], serverId: string, projectKey: string | null): PrChoice[] {
    return tabIds.flatMap((tabId) => {
      const parsedUrl = this.mountedPr(sessionId, tabId)
      if (!parsedUrl) return []
      const pr = this.pullRequestProjects.linkedPr(serverId, {
        number: parsedUrl.number, url: parsedUrl.url,
      }, projectKey)
      return pr ? [pr] : []
    })
  }

  activeBranchKey: string = $derived.by(() => environmentBranchKey(
    this.session.environment.environmentFor(this.session.activeSession?.run),
    this.session.sessionFor(this.session.activeTabId)?.run,
  ))

  activeProjectKey: string = $derived.by(() => environmentProjectKey(
    this.session.environment.environmentFor(this.session.activeSession?.run),
    this.session.sessionFor(this.session.activeTabId)?.run,
  ))

  constructor(
    protected settings: SettingsContext,
    protected session: WorkspaceContext,
    private planStore: PlanStore,
    private pullRequestProjects: PrsStore,
    protected readonly sessionHomes: SessionHomeHosts = registrySessionHomes(),
    protected readonly activeOrganizationId: () => string | null = () => null,
    protected readonly hostReadiness: (serverId: string) => HostReadiness = (serverId) => serverConnections.readinessFor(serverId).readiness,
  ) {
    $effect(() => {
      const root = this.onScreenRowId
      const selected = this.onScreenSessionRowId
      if (root && selected && root !== selected) untrack(() => this.expandedGroups.add(root))
    })
    this.session.setOpenTabPredicate((tabId) =>
      !this.session.issuesStore.loaded
      || this.activeRows.some((task) => task.tabIds.includes(tabId)),
    )

    const deadline = $derived(sessionListStore.nextSnoozeWake(this.lifecycleNow))
    $effect(() => {
      if (deadline <= this.lifecycleNow) return
      const timeout = window.setTimeout(() => {
        this.lifecycleNow = Date.now()
      }, snoozeWakeDelay(deadline))
      return () => window.clearTimeout(timeout)
    })
    $effect(() => {
      void this.session.issuesStore.loaded
      untrack(() => this.settleBootLocation())
    })
  }

  isPinned(sessionId: string | null | undefined, serverId?: string | null): boolean {
    return this.canPinSession(sessionId) && this.pinFor(sessionId, serverId) !== null
  }

  canPinSession(sessionId: string | null | undefined): boolean {
    return !!sessionId && sessionListStore.stateFor(sessionId)?.archivedAt == null
  }

  pinFor(sessionId: string | null | undefined, serverId: string | null | undefined): PinnedSession | null {
    if (!sessionId || !serverId) return null
    const resolvedServerId = serverConnections.resolveId(serverId)
    return this.pinnedSessions.find((pin) =>
      pin.sessionId === sessionId
      && pin.serverId === resolvedServerId,
    ) ?? null
  }

  childForTab(tabId: string): SidebarSessionChild {
    return withLazyActivity(this.liveChildFor(tabId), () => this.tabActivityAt(tabId))
  }

  protected tabActivityAt(tabId: string): number {
    const session = this.session.sessionFor(tabId)
    return session ? lastActivityAt(session) : 0
  }

  private childProvider(session: Session): AgentId | null {
    return session.threadProvider ?? sessionListStore.listed(session.id)?.opensWith.provider ?? session.run.provider ?? null
  }

  protected liveChildFor(tabId: string): Omit<SidebarSessionChild, 'lastActivityAt'> {
    const tab = this.session.tabs[tabId]
    const session = this.session.sessionFor(tabId)
    const status = tab && session ? this.tabStatus(session) : null
    const environment = this.session.environment.environmentFor(session?.run)
    return {
      tabId,
      label: session ? sessionName(session, (automationId, serverId) => this.automationName(automationId, serverId)) : tabId,
      attention: status?.attention ?? null,
      unread: status?.unread ?? false,
      serverId: status?.serverId ?? null,
      provider: session ? this.childProvider(session) : null,
      modelId: session ? (session.sessionModel ?? session.run.modelConfig.modelId) : null,
      projectId: sessionProjectId(session),
      branchName: tabRowBranchName(environment, session ? sessionListStore.listed(session.id)?.branch : null),
      worktreePath: environment.worktreePath,
      runStartedAt: status?.runStartedAt ?? 0,
      limitResetsAt: status?.limitResetsAt,
    }
  }

  private sessionsByRowId: Map<string, SidebarSessionChild[]> = $derived.by(() => {
    const byRowId = new Map<string, SidebarSessionChild[]>()
    for (const row of this.catalogRows) {
      byRowId.set(row.id, row.tabIds.map((tabId) => this.childForTab(tabId)))
    }
    return byRowId
  })

  sessionsFor(task: SidebarSession): SidebarSessionChild[] {
    return this.sessionsByRowId.get(task.id) ?? task.tabIds.map((tabId) => this.childForTab(tabId))
  }

  private settleBootLocation(): void {
    if (this.hasSettledBootLocation || !this.session.issuesStore.loaded) return
    this.hasSettledBootLocation = true
    if (this.activeRows.length || !this.session.showsConversation) return
    this.session.drafts.openSessionDraft({ freshTask: true, reveal: false })
  }
}
