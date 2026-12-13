import { createAppContext } from '../app/create-app-context'
import { SvelteSet } from 'svelte/reactivity'
import { untrack } from 'svelte'
import { worktreeProjectRoot, type AgentId, type PinnedSession, type RunConfig, type Session, type SessionMeta, type SessionReference, type Tab } from '@solus/contracts/types'
import type { Issue, IssueSessionLink } from '@solus/contracts/task-types'
import type { AgentActivity } from '@solus/contracts/agent-activity'
import { sessionRunKey } from '@solus/contracts/session-execution'
import type { HostApi } from '@solus/client-core/host-api'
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
import { delegatedRows, nestedRowParents } from '../../components/session/lib/session-tree'
import { SidebarReturnOrder } from '../../components/session/lib/sidebar-return-order'
import { compareOrderKeys, orderKeyBetween } from '../../components/session/lib/sidebar-order-keys'
import type { PinnedEntry, SidebarSection } from '../../components/session/lib/sidebar-list-items'
import {
  attemptServerId,
  findOpenTabForSession,
  getAttentionState,
  isHostUnreachable,
  isLiveAttention,
  sessionLimitResetsAt,
  sessionDisplayName,
  sessionName,
  sessionTitle,
  type AttentionState,
  type LiveMarkFacts,
} from '../../lib/sessionUtils'
import { environmentBranchKey, environmentProjectKey, type SessionEnvironment } from '../git/session-environment.store.svelte'
import type { PlanStore } from '../plans/plan.store.svelte'
import type { SettingsContext } from '../app/settings.context.svelte'
import type { WorkspaceContext } from './workspace.context.svelte'
import type { PrsStore } from '../prs/prs.store.svelte'
import { repositoryKeyOf } from '@solus/contracts/repository-key'
import { checksPresentation } from '../../components/prs/lib/checks'
import type { Via } from '@solus/contracts/analytics-events'
import { requestInputFocus } from '../../lib/inputFocus'
import { nextAfterWrapping } from '@solus/client-core/session-selection'
import { replySuccessors, nextOpenSidebarTabAfterClose } from './session-sidebar-selection'
import { serverConnections } from '@solus/client-core/server-connections'
import type { HostReadiness } from '@solus/client-core/host-readiness'
import { hostKey } from '@solus/client-core/host-key'
import { readSessionMeta } from '@solus/client-core/session-meta'
import { isSolusApiId } from '@solus/contracts/uplink'
import { mergeSessionHomes, type SessionHomeHosts } from '../../components/session/lib/session-home'
import { snoozeWakeDelay } from '../../components/session/lib/snooze'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { pullRequestIdentityOf } from '@solus/contracts/session-pull-requests'
import { sessionPrLink, sessionPullRequestsStore } from '../prs/session-pull-requests.store.svelte'
import { sessionListStore, type ListedSession, type SessionListTarget } from './session-list.store.svelte'
import { listedSessionTarget } from './session-loader'
import { clearCachedPinnedSessions, loadCachedPinnedSessions, saveCachedPinnedSessions } from './session-list-cache'
import { SessionUnavailableError } from './session-errors'
import { isUnopenedShare } from './shared-sessions'
import { canDriveSession } from '../sharing/resource-roles'
import { projectIdOf, homeHost, runDirectoryName, runHost, workingPlace } from './run-location'
import { projectOnClient } from '../projects/project-rules'
import { usesWindowFilter, visibleInWindow } from '@solus/client-core/organization-filter'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { hostPathBaseName } from '@solus/contracts/host-path'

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

export type SidebarSessionChild = {
  tabId?: string
  sessionId?: string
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

function listedProjectId(sessionId: string): string | undefined {
  return sessionListStore.listed(sessionId)?.projectId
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

export class SessionSidebarStore {
  private taskModelsById = new Map<string, SidebarSession>()
  private hasSettledBootLocation = false

  pinnedSessions = $state<PinnedSession[]>([])
  private readonly pinRequests = new Map<string, number>()
  private readonly pinsReadOn = new WeakSet<HostApi>()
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

  private tabIdBySessionId: Map<string, string> = $derived.by(() => {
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

  private tabStatus(session: Session, tab: Tab) {
    const serverId = runHost(session.run)
    const execution = this.session.sessions.executionSinceTurnStart(serverId, session.id, session.currentTurnStartedAt)
    const state = sessionListStore.stateFor(session.id)
    const unread = !state?.settledAt && (tab.hasUnread || this.session.metadata.isUnread(serverId, session.id, execution))
    const attention = getAttentionState(session, tab, this.planStore.plans, execution, unread)
    const runStartedAt = attention === 'running' ? execution?.current?.startedAt ?? turnStartedAt(session) : 0
    const limitResetsAt = execution?.current?.rateLimitResetsAt ?? sessionLimitResetsAt(session) ?? undefined
    return { serverId, state, unread, attention, runStartedAt, limitResetsAt }
  }

  private buildSessionRow(
    tabId: string,
    session: Session,
    tab: Tab,
    linkedTask: SidebarLinkedIssue | undefined,
    key: string,
  ): SidebarSession {
    const share = linkedTask ? undefined : sessionListStore.shareFacts(session.id)?.share
    const environment = this.session.environment.environmentFor(this.session.sessionFor(tabId)?.run)
    const listed = sessionListStore.listed(session.id)
    const isCloudCopy = !!listed?.cloudOnly
    const { projectKey, groupKey } = tabRowProject(listed, environment, session.run)
    const { serverId, state, unread, attention, runStartedAt, limitResetsAt } = this.tabStatus(session, tab)
    const isSettled = !!state?.settledAt
    const lifecycle = sessionRowLifecycle(state, attention, this.lifecycleNow, this.session.metadata.viewedAt(serverId, session.id) ?? 0)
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
    const unread = !state?.settledAt && this.session.metadata.isUnread(listed.serverId, listed.sessionId, execution)
    const attention = executionAttention(execution, unread)
    const lifecycle = sessionRowLifecycle(state, attention, this.lifecycleNow, this.session.metadata.viewedAt(listed.serverId, listed.sessionId) ?? 0)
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
        tab,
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

  catalogRows: SidebarSession[] = $derived(this.allRows.filter((row) => {
    const sessionId = this.sessionIdOfRow(row)
    return !sessionId || !sessionListStore.isCompletedShare(sessionId)
  }))

  private nestedParentRowIds: Map<string, string> = $derived.by(() => {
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
      const child = withLazyActivity(
        { ...this.liveChildFor(tabId), projectKey: row.projectKey },
        () => this.tabActivityAt(tabId),
      )
      const children = byRowId.get(parentRowId) ?? []
      children.push(child)
      byRowId.set(parentRowId, children)
    }
    return byRowId
  })

  private nestedFoldOverride = $state<{ rowId: string; onScreenRowId: string | null; isOpen: boolean } | null>(null)

  nestedSessionsFor(row: SidebarSession): SidebarSessionChild[] {
    return this.nestedSessionsByRowId.get(row.id) ?? []
  }

  isNestedOpen(row: SidebarSession): boolean {
    const override = this.nestedFoldOverride
    if (override?.rowId === row.id && override.onScreenRowId === this.onScreenRowId) return override.isOpen
    return row.id === this.onScreenRowId
  }

  toggleNestedSessions(row: SidebarSession): void {
    this.setNestedOpen(row, !this.isNestedOpen(row))
  }

  setNestedOpen(row: SidebarSession, isOpen: boolean): void {
    this.nestedFoldOverride = { rowId: row.id, onScreenRowId: this.onScreenRowId, isOpen }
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
    resolveProjectFilter(this.settings.sidebarProjectFilter, this.catalogRows, this.catalogProjectKeys),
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
    return this.pinnedSessions.filter((pin) => this.isPinned(pin.sessionId, pin.serverId))
      .toSorted((a, b) => compareOrderKeys(this.pinOrderKeyOf(a), this.pinOrderKeyOf(b)) || b.pinnedAt - a.pinnedAt)
      .map((pin) => ({ pin, row: rowByPin.get(pin) ?? null }))
  })

  pinnedRows: SidebarSession[] = $derived(this.pinnedEntries.flatMap((entry) => (entry.row ? [entry.row] : [])))

  private sectionOf(row: SidebarSession): SidebarSection {
    return sidebarSectionOf(row, this.isPinned(this.sessionIdOfRow(row), row.serverId))
  }

  private catalogProjectKeys = $derived.by(() => this.session.logicalProjects.map(({ key }) => key))

  projectFilterChoices: ProjectFilterChoice[] = $derived(
    projectFilterChoices(
      this.catalogRows,
      (keys) => this.projectOptionsFor(keys),
      this.catalogProjectKeys,
    ),
  )

  private inFilter(tasks: SidebarSession[]): SidebarSession[] {
    const filter = this.scopedProject?.key ?? null
    return filter ? tasks.filter((task) => task.groupKey === filter) : tasks
  }

  get parkedSessionTabIds(): Set<string> {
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
  }

  openDraftRow(row: DraftRow): void {
    if (row.tabId) this.session.selectTab(row.tabId)
    else this.session.drafts.openDraft(row.draftId)
  }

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
      if (draft.isEmpty || composing.has(draft.id)) continue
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
      if (!session || this.isPinned(session.id, runHost(session.run))) continue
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
    private settings: SettingsContext,
    private session: WorkspaceContext,
    private planStore: PlanStore,
    private pullRequestProjects: PrsStore,
    private readonly sessionHomes: SessionHomeHosts = registrySessionHomes(),
    private readonly activeOrganizationId: () => string | null = () => null,
    private readonly hostReadiness: (serverId: string) => HostReadiness = (serverId) => serverConnections.readinessFor(serverId).readiness,
  ) {
    this.session.setOpenTabPredicate((tabId) =>
      !this.session.issuesStore.loaded
      || this.activeRows.some((task) => task.tabIds.includes(tabId)),
    )

    $effect(() => {
      const now = this.lifecycleNow
      let nextWake = 0
      for (const { snoozedUntil } of sessionListStore.views) {
        if (snoozedUntil && snoozedUntil > now && (nextWake === 0 || snoozedUntil < nextWake)) {
          nextWake = snoozedUntil
        }
      }
      if (!nextWake) return
      const timeout = window.setTimeout(() => {
        this.lifecycleNow = Date.now()
      }, snoozeWakeDelay(nextWake))
      return () => window.clearTimeout(timeout)
    })
    $effect(() => {
      void this.session.issuesStore.loaded
      untrack(() => this.settleBootLocation())
    })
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
    if (tab && sess) return this.tabStatus(sess, tab).attention
    const execution = this.session.sessions.executionFor(serverId, sessionId)
    const unread = !sessionListStore.stateFor(sessionId)?.settledAt && this.session.metadata.isUnread(serverId, sessionId, execution)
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

  childForTab(tabId: string): SidebarSessionChild {
    return withLazyActivity(this.liveChildFor(tabId), () => this.tabActivityAt(tabId))
  }

  private tabActivityAt(tabId: string): number {
    const session = this.session.sessionFor(tabId)
    return session ? lastActivityAt(session) : 0
  }

  private liveChildFor(tabId: string): Omit<SidebarSessionChild, 'lastActivityAt'> {
    const tab = this.session.tabs[tabId]
    const sess = this.session.sessionFor(tabId)
    const status = tab && sess ? this.tabStatus(sess, tab) : null
    const environment = this.session.environment.environmentFor(sess?.run)
    return {
      tabId,
      label: sess ? sessionName(sess, (automationId, serverId) => this.automationName(automationId, serverId)) : tabId,
      attention: status?.attention ?? null,
      unread: status?.unread ?? false,
      serverId: status?.serverId ?? null,
      provider: sess?.threadProvider ?? (sess && sessionListStore.listed(sess.id)?.opensWith.provider) ?? sess?.run.provider ?? null,
      modelId: sess ? (sess.sessionModel ?? sess.run.modelConfig.modelId) : null,
      projectId: sessionProjectId(sess),
      branchName: tabRowBranchName(environment, sess ? sessionListStore.listed(sess.id)?.branch : null),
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

  acknowledgeRow(row: SidebarSession): void {
    if (row.woke) this.snoozeRow(row.key, null)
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
      await this.session.opening.openCloudSession(row.sessionId)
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
    const completing = sessionListStore.complete(target, checkScope)
    const closing = next ? this.openNextAndClose(row, next) : this.closeRow(row)
    const [{ targets }] = await Promise.all([completing, closing])
    const settledIds = new Set(targets.map(({ sessionId }) => sessionId))
    for (const candidate of this.allRows) {
      if (settledIds.has(this.sessionIdOfRow(candidate) ?? '')) this.closeRow(candidate)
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
      await this.selectTask(next, () => this.session.showsConversation && this.session.activeTabId === sourceTabId)
    } catch (error) {
      const { toasts } = await import('../../lib/toasts')
      toasts.error("Couldn't open the next session", { description: error instanceof Error ? error.message : String(error) })
    } finally {
      this.closeRow(row)
    }
  }

  private closeDelegatedRows(row: SidebarSession, canChange: (child: SidebarSession) => boolean): SessionListTarget[] {
    const target = this.sessionOfRow(row)
    if (!target) return []
    const children = delegatedRows(target.sessionId, this.catalogRows, (candidate) => {
      const tabId = candidate.tabIds[0]
      return tabId ? this.session.sessionFor(tabId) ?? null : null
    })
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
    const unread = this.session.metadata.isUnread(linkServerId, link.sessionId, execution)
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

  selectTab(tabId: string): void {
    if (tabId === this.session.activeTabId
      && this.session.showsConversation
      && !this.session.tabs[tabId]?.hasUnread) return
    this.session.selectTab(tabId)
  }

  async selectTask(task: SidebarSession, stillWanted?: () => boolean): Promise<void> {
    const tabId = task.tabIds[0]
    if (tabId) this.selectTab(tabId)
    else await this.openListedSession(task, stillWanted)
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
          void this.selectTask(row).then(() => requestInputFocus())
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
    if (child.tabId) {
      this.selectTab(child.tabId)
      return
    }
    if (!child.sessionId || !child.serverId) return
    const meta = await readSessionMeta(child.serverId, child.sessionId)
    if (meta) await this.session.opening.resumeSession(meta)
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
    const nextTabId = closesLeadingConversation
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

  private settleBootLocation(): void {
    if (this.hasSettledBootLocation || !this.session.issuesStore.loaded) return
    this.hasSettledBootLocation = true
    if (this.activeRows.length || !this.session.showsConversation) return
    this.session.drafts.openSessionDraft({ freshTask: true, reveal: false })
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

  closeSidebarTab(tabId: string): void {
    const row = this.rowForTab(tabId)
    if (row) this.closeRow(row)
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
    if (openTabId) {
      this.session.selectTab(openTabId)
      return
    }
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
    })
  }
}

export const [getSessionSidebarStore, setSessionSidebarStore] = createAppContext<SessionSidebarStore>('session-sidebar')
