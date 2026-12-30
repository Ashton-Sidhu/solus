import { dictation } from '../../lib/dictation.svelte'
import { agentForProject, modelProfileForAgent } from '@solus/contracts/provider-instance-models'
import { hosts } from '../hosts/hosts.svelte'
import { SessionQueueController } from './session-queue.store.svelte'
import { createAppContext } from '../app/create-app-context'
import { ToolHistoryStore } from './tool-history.store'
import { CloudTranscriptStore, workspaceCloudTranscriptDeps } from './cloud-transcript.store.svelte'
import { SessionLoader } from './session-loader'
import { CLOUD_COPY_READ_ONLY_REASON, recordHomeOf } from './machine-references'
import { splitHostKey } from '@solus/client-core/host-key'
import { browserStore } from '../browser/browser.store.svelte'
import type { AgentId, PermissionMode, Tab, Prompt, Session, SessionSpec, RunConfig, RunLocation, Attachment, Message, PlanDescriptor, SessionCtx, IpcContext, ModelConfig, RuntimeSessionInfo, GitCheckout, ThreadGoal, ThreadGoalSetRequest, SessionReference, WatchSessionResult } from '@solus/contracts/types'
import { type RepoRef } from '@solus/contracts/providers'
import { type ReviewGuideTarget } from '@solus/contracts/review'
import type { SolusEventMap, Via } from '@solus/contracts/analytics-events'
import type { SurfaceContext } from '../app/surface-context.svelte'
import { findOpenTabForSession, hasSessionStarted, sessionTitle } from '../../lib/sessionUtils'
import { uuid } from '@solus/contracts/uuid'
import { resolveArtifactTitle, workPreview } from '@solus/contracts/work-preview'
import { type PlanStore } from '../plans/plan.store.svelte'
import { WorksStore, type WorkListing } from '../works/works.store.svelte'
import { AutomationsStore } from '../automations/automations.store.svelte'
import { runnableAutomationAgent } from '@solus/client-core/model-picker-agents'
import { automationDraftSessionRequest } from '@solus/client-core/automation-draft-session'
import { IssuesStore } from '../tasks/tasks.store.svelte'
import { OutboxStore } from '../outbox/outbox.store.svelte'
import { issueOfWrite } from '../outbox/issue-writes'
import type { PullRequestsContext } from '../prs/pull-requests.context.svelte'
import type { PrReviewTab } from '../prs/pr-view.svelte'
import { foldersStore } from '../projects/folders.store.svelte'
import { projectsStore } from '../projects/projects.store.svelte'
import { serversStore } from '../connections/servers.store.svelte'
import { organizationSelection } from '../connections/organization-selection.store.svelte'
import { presenceStore } from '../presence/presence.store.svelte'
import { seatProviderOf, seatsStore } from '../seats/seats.store.svelte'
import { projectOptionsFor, projectScopeOptions, scopeForProject, type LogicalProject, type ProjectPageScope, type ProjectRef } from '../projects/project-catalog'
import type { ListProjectOption } from '../../components/ui/list-page/list-page'
import { toasts } from '../../lib/toasts'
import { RouterStore } from './routing/router.store.svelte'
import { activeSurface, type OpenTarget, type PaneId } from './routing/location'
import { CHAT_ROUTE, chatRoute, type AppManageSection, type InsightsView, type ReviewView, type RouteParams, type RouteRef, type SettingsTab } from './routing/route-registry'
import { WorkStreamTracker } from './work-stream-tracker.svelte'
import { canReturnToRoute, leadingHomeRoute } from './leading-home'
import { WorkspaceUiStore } from './workspace-ui.store.svelte'
import { IpcContextBuilder } from './ipc-context'
import { PromptComposer } from './prompt-composer'
import { TabRegistry } from './tab-registry.svelte'
import { SessionControls } from './session-controls'
import { PrReviewActions } from './pr-review-actions'
import { SessionMetadata } from './session-metadata.svelte'
import { SessionOpening } from './session-opening'
import { SessionDrafts } from './session-drafts.svelte'
import { PromptDispatch } from './prompt-dispatch'
import type { SessionRecords } from './session-records.svelte'
import { SessionConfigController, type SessionThread } from './session-config.svelte'
import { WorkspaceLifecycleStore } from './workspace-lifecycle.store.svelte'
import { SessionEventReducer } from './session-event-reducer.svelte'
import { type SettingsContext } from '../app/settings.context.svelte'
import { type ClientShellContext } from '../app/client-shell.svelte'
import { type StatusBarContext } from '../app/status-bar.context.svelte'
import { type AgentContext } from '../app/agent.context.svelte'
import { type SessionEnvironmentStore } from '../git/session-environment.store.svelte'

import { makeSession, makeTab } from './session.factories'
import { SessionDraft, existingTaskId } from './session-draft.svelte'
import { defaultStartProject, resolveNewRunConfig, startProjectOf } from './run-config'
import { removeDraft, removePersistedTab } from './tab-persistence'
import { applyRuntimeConfig, nextMsgId } from './session.utils'
import type { DiffScope } from '@solus/contracts/git-types'
import type { FilePreviewRequest } from '../../lib/filePreview'
import { worktreeProjectRoot } from '@solus/contracts/types'
import { syncPendingInputFromEvent, loadSessionTranscript } from './session-transcript'
import { submitDiffFeedback, submitDiffFeedbackToNewSession } from './session-diff-feedback'
import { clearPlanWaiting, openPlanModal, closePlanModal, approvePlanWithModel, rejectPlan, openPlanFromDescriptor, closePlanPreview, resumeSessionFromDescriptor, loadPlanContent, type ApprovePlanOptions, type PlanApprovalMode } from './session-plan-operations'
import { unavailableSessionMessage } from './session-errors'
import { track } from '../../lib/analytics'
import { requestInputFocus } from '../../lib/inputFocus'
import { projectDirLabel } from '../../lib/paths'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { disposeGitActions } from '../../lib/git-actions.svelte'
import { SessionBootstrap } from './session-bootstrap'
import { serverConnections } from '@solus/client-core/server-connections'
import { isWaitingForHost } from '@solus/client-core/host-readiness'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import type { HostApi } from '@solus/client-core/host-api'
import { attachReplyVisualLayout } from './reply-visual-layout'
import { readSessionMeta } from '@solus/client-core/session-meta'
import { sessionListStore } from './session-list.store.svelte'
import { RunHostChanges } from './run-host-changes'
import { SessionContinuations } from './session-continuations.store.svelte'
import { hostKey } from '@solus/client-core/host-key'
import { workPolicy } from '../policy/work-policy.svelte'
import { isPristineSplitTab } from '../../lib/split-chat'
import { SessionWindows, sessionWindowPaneId } from './session-windows/session-windows.svelte'
import { GoalSync } from './goal-sync'
import { taskRepositoryKey } from '../../lib/task-project'
import { workTitleForMarkdownFile } from '../../components/files/lib/markdown-file'
import type { WorkspaceFileRef } from '../../components/files/lib/save-file-as-work'
import {
  reviewGuideStore,
} from '../../components/review/review-guide.store.svelte'
import { checkoutGit, checkoutPlace, chooseProject, chooseStart, fileTasksOn, folderLocation, runDirectoryName, projectHome, projectRoot, runHost, startsWorktree, usedProject, checkoutHost } from './run-location'

export interface PullRequestOpenTarget {
  number: number
  title?: string
  url?: string | null
  baseRepo?: RepoRef
  expectedRepo?: RouteRef<'prReview'>['params']['expectedRepo']
}

const devSessionLogging = Boolean(import.meta.env.DEV)

export interface PersistedSessionDrafts {
  version: 2
  order: string[]
  drafts: Record<string, SessionSpec>
}

function logDevSessionState(eventType: string, session: Session): void {
  if (!devSessionLogging) return
  console.debug('[Solus][SessionState]', {
    sessionId: session.agentSessionId,
    provider: session.run.provider,
    status: session.status,
    eventType,
    messageCount: session.messages.length,
  })
}

export type OpenProject = {
  key: string
  label: string
  roots: string[]
}

export type SessionFields = {
  pendingInput: string | null
}

export interface CreateTabOptions {
  activate?: boolean
  focusInput?: boolean
  sessionId?: string
  projectId?: string | null
  initialSession?: Partial<Omit<Session, 'id' | 'run'>>
  target?: OpenTarget
  reveal?: boolean
  freshTask?: boolean
  withoutTask?: boolean
  taskId?: string
  workId?: string
  gitContext?: GitCheckout | null
  gitInitialization?: 'blocking' | 'background' | 'skip'
  skipPluginCommands?: boolean
  worktreeRequested?: boolean
  serverId?: string
  taskServerId?: string
  sourceId?: string
  thread?: SessionThread
  via?: Via
}

export interface ForkTabOptions {
  activate?: boolean
  task?: Session['task']
}

export class WorkspaceContext implements SurfaceContext {
  get workspace(): WorkspaceContext { return this }
  readonly toolHistory = new ToolHistoryStore()
  readonly sessionLoader = new SessionLoader(this)
  readonly cloudTranscripts = new CloudTranscriptStore(workspaceCloudTranscriptDeps(this))
  readonly presence = presenceStore
  registry: TabRegistry
  readonly controls: SessionControls
  readonly prReview: PrReviewActions
  readonly metadata: SessionMetadata
  readonly opening: SessionOpening
  readonly bootstrap: SessionBootstrap
  readonly drafts: SessionDrafts
  readonly dispatch: PromptDispatch
  readonly runHosts: RunHostChanges
  readonly continuations: SessionContinuations
  lifecycle: WorkspaceLifecycleStore
  pendingInput = $state<string | null>(null)
  eventReducer: SessionEventReducer

  planStore: PlanStore
  worksStore: WorksStore
  automationsStore = new AutomationsStore()
  issuesStore = new IssuesStore()
  outboxStore = new OutboxStore()
  router = new RouterStore()
  maximizedPaneId = $state<PaneId | null>(null)
  panelSectionReveal = $state<{ tabId: string; section: 'goal' | 'servers'; seq: number } | null>(null)
  ui: WorkspaceUiStore
  readonly queue = new SessionQueueController(this)
  config: SessionConfigController
  onTurnSettled?: (sessionId: string, cwd: string | null) => void
  readonly sessionWindows = new SessionWindows()

  settings: SettingsContext
  private shell: ClientShellContext
  private statusBar: StatusBarContext
  private agent?: AgentContext
  private workStreamTracker: WorkStreamTracker
  private ipcContextBuilder: IpcContextBuilder
  promptComposer: PromptComposer
  goalSync: GoalSync
  environment: SessionEnvironmentStore

  constructor(
    readonly sessions: SessionRecords,
    settings: SettingsContext,
    shell: ClientShellContext,
    statusBar: StatusBarContext,
    planStore: PlanStore,
    environment: SessionEnvironmentStore,
    readonly pullRequests: PullRequestsContext,
    agent?: AgentContext,
  ) {
    this.registry = new TabRegistry(sessions)
    this.controls = new SessionControls(this)
    this.prReview = new PrReviewActions(this)
    this.metadata = new SessionMetadata(this)
    this.opening = new SessionOpening(this)
    this.bootstrap = new SessionBootstrap(this)
    this.drafts = new SessionDrafts(this)
    this.dispatch = new PromptDispatch(this)
    this.runHosts = new RunHostChanges(this, (tabId) => {
      void this.environment.refreshEnvironment(this, { sourceId: tabId, level: 'full', force: true }).catch(() => null)
    })
    this.continuations = new SessionContinuations(this)
    this.settings = settings
    this.automationsStore.executionPreferences = () => settings.executionPreferences
    this.shell = shell
    this.statusBar = statusBar
    this.agent = agent
    this.planStore = planStore
    this.environment = environment
    this.environment.bindWorkspace(this)
    this.worksStore = new WorksStore()
    this.router.leadingHome = () => leadingHomeRoute({
      hasTabs: this.hasOpenTabs(),
      leadingBase: this.router.destination,
      drafts: this.drafts.sessionDrafts,
      composingDraftIds: this.drafts.composingDraftIds,
      createDraft: () => this.drafts.createSessionDraft({}),
    })
    this.router.poolDestinationKey = () => {
      const sessionId = this.tabs[this.activeTabId]?.sessionId
      return sessionId ? `session:${sessionId}` : null
    }
    this.router.onLocationChanged = () => this.loadShownConversations()
    this.router.canReturnTo = (ref) => canReturnToRoute(ref, {
      hasTabs: this.hasOpenTabs(),
      hasTabForSession: (sessionId) => !!this.tabIdForSession(sessionId),
      drafts: this.drafts.sessionDrafts,
      composingDraftIds: this.drafts.composingDraftIds,
    })
    this.outboxStore.registerOwnerResolver('tasks', (taskId) => this.issuesStore.get(taskId).ownerHost())
    this.outboxStore.registerOwnerResolver('works', (_workId, ops) => {
      const taskId = ops.map(issueOfWrite).find((issueId) => issueId !== undefined)
      return taskId ? this.issuesStore.get(taskId).ownerHost() : Promise.resolve(undefined)
    })
    this.goalSync = new GoalSync({
      sessionById: (sessionId) => this.sessions.byId[sessionId],
      apiForSession: (sessionId) => this.apiForSession(sessionId),
      ctxForSession: (sessionId) => this.ctxFor(this.tabIdForSession(sessionId) ?? ''),
    })
    this.config = new SessionConfigController({
      settings: this.settings,
      providerMetadataFor: (provider, run) => {
        const serverId = run ? checkoutHost(run) : this.settings.lastProject?.serverId ?? this.fallbackServerId
        const metadata = serverId ? hosts.get(serverId).machineInfo?.agents.find((agent) => agent.id === provider) : undefined
        return metadata ? agentForProject(metadata, checkoutGit(run)?.repoRoot ?? (run ? checkoutPlace(run)?.path : this.settings.lastProject?.directory)) : undefined
      },
      modelProfileFor: (provider, modelId, run) => {
        const serverId = run ? checkoutHost(run) : this.settings.lastProject?.serverId ?? this.fallbackServerId
        const metadata = serverId ? hosts.get(serverId).machineInfo?.agents.find((agent) => agent.id === provider) : undefined
        return modelProfileForAgent(provider, modelId, metadata ? agentForProject(metadata, checkoutGit(run)?.repoRoot ?? (run ? checkoutPlace(run)?.path : this.settings.lastProject?.directory)) : undefined)
      },
      registry: this.registry,
      statusBar: this.statusBar,
      setPluginCommands: (commands) => { this.pluginCommands = commands },
      openSessionDraft: (cwd, freshTask, gitContext) => {
        this.drafts.openSessionDraft({ freshTask, gitContext }, cwd)
      },
      draftFor: (sourceId) => this.drafts.sessionDrafts.get(sourceId),
      defaultRunConfig: () => this.defaultRunConfig,
      ctx: (tabId) => tabId ? this.ctxFor(tabId) : this.ctx,
      ctxForDirectory: (dir) => this.ctxForDirectory(dir),
      apiFor: (tabId) => tabId ? this.apiFor(tabId) : this.defaultHostApi(),
      apiForRun: (run) => this.apiForRun(run),
      refreshPluginCommands: (dir, tabId) => { void this.lifecycle.refreshPluginCommands(dir, tabId) },
      refreshGitRefs: (run, projectRoot, ctx) => {
        void this.environment.refreshRefs(run ? checkoutHost(run) : this.fallbackServerId, projectRoot, ctx, { force: true })
      },
      refreshGitState: (opts) => this.environment.refreshEnvironment(this, opts),
      selectTab: (tabId) => this.selectTab(tabId),
    })
    this.lifecycle = new WorkspaceLifecycleStore({
      registry: this.registry,
      sessions,
      settings: this.settings,
      config: this.config,
      planStore: this.planStore,
      agent: this.agent,
      defaultRunConfig: () => this.defaultRunConfig,
      unstartedRuns: () => this.unstartedRuns(),
      refreshGitState: (opts) => this.environment.refreshEnvironment(this, opts),
      ctxFor: (tabId) => this.ctxFor(tabId),
      apiFor: (tabId) => this.apiFor(tabId),
      serverIdFor: (tabId) => this.serverIdFor(tabId),
      loadTranscript: (args) => loadSessionTranscript(this, args),
      cloudHistory: (session) => this.cloudTranscripts.reader(session),
      rebuildAgentConversations: (session) => this.eventReducer.rebuildAgentConversations(session),
    })
    this.ui = new WorkspaceUiStore()
    this.workStreamTracker = new WorkStreamTracker(this.worksStore, this.router)
    this.eventReducer = new SessionEventReducer({
      registry: this.registry,
      sessions,
      settings: this.settings,
      planStore: this.planStore,
      worksStore: this.worksStore,
      issuesStore: this.issuesStore,
      automationsStore: this.automationsStore,
      workStreamTracker: this.workStreamTracker,
      addChangedFilesFromMessage: (sessionId, message) => this.lifecycle.addChangedFilesFromMessage(sessionId, message),
      onReplySettled: (sessionId, message) => { void attachReplyVisualLayout(this.apiForSession(sessionId), sessionId, message) },
      refreshTurnSnapshots: (sessionId) => { void this.lifecycle.refreshTurnSnapshots(sessionId) },
      setGitStatus: (serverId, cwd, status) => this.environment.set(serverId, cwd, status),
      onWorktreeSetupDone: (sessionId) => { void this.opening.settleStandIn(sessionId) },
      onSessionProject: (sessionId) => {
        const active = this.activeSession
        if (active?.id === sessionId) this.rememberLastProject(active.run)
      },
      closePlanModal: () => this.closePlanModal(),
      onTurnSettled: (sessionId, cwd) => {
        this.metadata.reportMissingGoal(sessionId)
        this.onTurnSettled?.(sessionId, cwd)
      },
      onGoalDefined: (sessionId) => {
        const tabId = this.tabIdForSession(sessionId)
        if (tabId) this.revealGoal(tabId)
      },
      applyGoalUpdated: (sessionId, goal) => this.goalSync.applyUpdated(sessionId, goal),
      applyGoalCleared: (sessionId, threadId) => this.goalSync.applyCleared(sessionId, threadId),
      onSessionInitialized: (sessionId) => {
        const tabId = this.tabIdForSession(sessionId)
        if (!tabId) return
        void this.metadata.generateSessionMetadata(tabId)
      },
      handlePendingInputSync: (session, events) => syncPendingInputFromEvent(this, session, events),
      onLoginRefused: (sessionId, session) => this.offerSignInAgain(sessionId, session),
      currentUserId: (serverId) => presenceStore.currentUserId(serverId),
      log: (eventType, session) => logDevSessionState(eventType, session),
    })
    this.promptComposer = new PromptComposer(this.planStore, this.worksStore, (sessionId) => {
      const draft = this.drafts.sessionDrafts.get(sessionId)
      if (draft) return draft.prompt
      const session = this.sessions.byId[sessionId]
      if (session && !session.agentSessionId && session.messages.length === 0) return session.prompt
    })
    this.ipcContextBuilder = new IpcContextBuilder({
      checkoutForRun: (run) => this.environment.environmentFor(run).checkout,
      sessionFor: (tabId) => this.sessionFor(tabId),
      runFor: (sourceId) => this.runFor(sourceId),
      hasDraft: (sourceId) => this.drafts.sessionDrafts.has(sourceId),
      defaultRunConfig: () => this.defaultRunConfig,
      activeOrganizationId: () => serversStore.activeOrganizationId,
      statusBar: this.statusBar,
    })
    organizationSelection.onChange(() => {
      void this.worksStore.loadAll()
      void this.automationsStore.loadAll()
    })

  }

  get pluginCommands(): Session['pluginCommands'] { return this.lifecycle.pluginCommands }
  set pluginCommands(value: Session['pluginCommands']) { this.lifecycle.pluginCommands = value }
  get tabs(): Record<string, Tab> { return this.registry.tabs }
  set tabs(value: Record<string, Tab>) { this.registry.tabs = value }
  get tabOrder(): string[] { return this.registry.tabOrder }
  set tabOrder(value: string[]) { this.registry.tabOrder = value }
  get activeTabId(): string { return this.registry.activeTabId }
  set activeTabId(value: string) {
    this.registry.setActiveTab(value)
    this.router.syncDestination()
  }
  chatTabIn(paneId: PaneId): string | null {
    if (!this.router.showsChat(paneId)) return null
    const sessionId = this.router.chatSessionIn(paneId)
    if (!sessionId) {
      return paneId === this.router.leadingPane.id ? this.activeTabId || null : null
    }
    return this.tabIdForSession(sessionId) ?? null
  }

  private get focusedSessionWindowTabId(): string | null {
    const sessionId = this.sessionWindows.focusedSessionId
    return sessionId ? this.tabIdForSession(sessionId) ?? null : null
  }

  get focusedChatTabId(): string | null {
    return this.focusedSessionWindowTabId ?? this.chatTabIn(this.router.focusedPaneId)
  }

  get focusedComposerPaneId(): string {
    const tabId = this.focusedChatTabId
    const sessionId = tabId ? this.tabs[tabId]?.sessionId : undefined
    return sessionId && this.sessionWindows.isOpen(sessionId)
      ? sessionWindowPaneId(sessionId)
      : this.router.focusedPaneId
  }

  get focusedSourceId(): string | null {
    if (this.focusedSessionWindowTabId) return this.focusedSessionWindowTabId
    const ref = activeSurface(this.router.focused)
    if (ref?.name === 'draft') return ref.params.draftId
    return this.focusedChatTabId
  }

  private tabCountsTowardOpenState: (tabId: string) => boolean = () => true

  setOpenTabPredicate(predicate: (tabId: string) => boolean): void {
    this.tabCountsTowardOpenState = predicate
  }

  hasOpenTabs(): boolean {
    return this.tabOrder.some(
      (tabId) => !!this.tabs[tabId] && this.tabCountsTowardOpenState(tabId),
    )
  }

  get chatSurfaceTabId(): string | null {
    const companion = this.router.companionPane
    return companion ? this.chatTabIn(companion.id) : null
  }
  get activeInput(): Prompt { return this.registry.activeInput }
  set activeInput(value: Prompt) { this.registry.activeInput = value }
  get projectPageScope(): ProjectPageScope {
    const scope = this.ui.projectPageScope
    if (scope.kind !== 'project' || !scope.checkout) return scope
    const key = foldersStore.projectKeyFor(scope.checkout.serverId, scope.checkout.projectRoot)
    return key === scope.key ? scope : { ...scope, key }
  }

  setProjectPageScope(scope: ProjectPageScope): void {
    this.ui.projectPageScope = scope
  }

  readonly logicalProjects: LogicalProject[] = $derived.by(() =>
    foldersStore.logicalProjects(),
  )

  readonly projectScopeOptions: ListProjectOption[] = $derived.by(() =>
    projectScopeOptions(
      this.logicalProjects,
      (serverId) => serversStore.readinessFor(serverId).readiness === 'ready',
      serversStore.activeCloudServerId,
    ),
  )

  projectOptionsFor(projectKeys: Iterable<string>): ListProjectOption[] {
    return projectOptionsFor(
      projectKeys,
      this.logicalProjects,
      (serverId) => serversStore.readinessFor(serverId).readiness === 'ready',
      serversStore.activeCloudServerId,
    )
  }

  scopePageToProject(projectKey: string): void {
    const project = this.logicalProjects.find((candidate) => candidate.key === projectKey)
    this.setProjectPageScope(project
      ? scopeForProject(project, (serverId) => serversStore.readinessFor(serverId).readiness === 'ready')
      : { kind: 'project', key: projectKey, checkout: null })
  }

  get hasProjectPageOpen(): boolean {
    return this.router.at('tasks') || this.router.at('prs') || this.router.at('folio') || this.router.at('automations')
  }

  scopeOpenProjectPage(project: ProjectRef): void {
    this.setProjectPageScope({
      kind: 'project',
      key: foldersStore.projectKeyFor(project.serverId, project.projectRoot),
      checkout: project,
    })
  }

  scopePageToCurrentProject(): boolean {
    const project = this.currentProject
    if (!project) return false
    this.scopeOpenProjectPage(project)
    return true
  }

  get currentProjectKey(): string | null {
    const project = this.currentProject
    return project ? foldersStore.projectKeyFor(project.serverId, project.projectRoot) : null
  }

  private get currentProject(): ProjectRef | null {
    const run = this.activeRun
    const root = projectRoot(run)
    const home = projectHome(run)
    return home && root ? { serverId: home.serverId, projectRoot: worktreeProjectRoot(root) } : null
  }
  projectDefaultBranchFor(run: RunConfig): string | null {
    const place = checkoutPlace(run)
    if (!place) return null
    const directory = checkoutGit(run)?.repoRoot ?? place.path
    if (!directory || directory === '~') return null
    const repositoryKey = foldersStore.repositoryKeyFor(place.serverId, directory)
    if (!repositoryKey) return null
    return projectsStore.items.flatMap((item) => item.repositories).find((repository) => repository.repositoryKey === repositoryKey)?.defaultBranch ?? null
  }

  get activeCheckout(): ProjectRef | null {
    const run = this.activeRun ?? this.defaultRunConfig
    const place = checkoutPlace(run)
    if (!place) return null
    const directory = checkoutGit(run)?.repoRoot ?? place.path
    if (!directory || directory === '~') return null
    return { serverId: place.serverId, projectRoot: worktreeProjectRoot(directory) }
  }

  projectRootOfTask(taskId: string): string | null {
    const task = this.issuesStore.get(taskId)
    const repositoryKey = taskRepositoryKey(task)
    if (!repositoryKey || !task.serverId) return null
    return foldersStore.checkoutsOf(repositoryKey)
      .find((checkout) => checkout.serverId === task.serverId)?.projectRoot ?? null
  }

  get tasksProjectCwd(): string | null {
    return this.activeCheckout?.projectRoot ?? null
  }

  private defaultModelConfigFor(agentId: AgentId): ModelConfig {
    return this.config.defaultModelConfigFor(agentId)
  }

  resolveTab(tabId: string): { sess: Session; tab: Tab } | null {
    return this.registry.resolveTab(tabId)
  }

  shownConversationTabIds(): Set<string> {
    const tabIds = new Set<string>()
    if (this.showsConversation && this.activeTabId) tabIds.add(this.activeTabId)
    const surfaceTabId = this.chatSurfaceTabId
    if (surfaceTabId) tabIds.add(surfaceTabId)
    for (const { sessionId } of this.sessionWindows.all) {
      const tabId = this.tabIdForSession(sessionId)
      if (tabId) tabIds.add(tabId)
    }
    return tabIds
  }

  loadShownConversations(): void {
    for (const tabId of this.shownConversationTabIds()) this.bootstrap.prioritizeTabHydration(tabId)
  }

  async openSessionWindow(tabId: string): Promise<void> {
    const session = this.sessionFor(tabId)
    if (!session) return
    this.bootstrap.prioritizeTabHydration(tabId)
    if (!await this.sessionWindows.open(session.id, sessionTitle(session))) {
      toasts.error("Couldn't open the session window")
    }
  }

  async returnSessionToMainWindow(sessionId: string): Promise<void> {
    await this.sessionWindows.close(sessionId)
    this.sessionWindows.revealMain()
    const tabId = this.tabIdForSession(sessionId)
    if (!tabId) return
    this.selectTab(tabId)
    requestInputFocus({ tabId })
  }

  toggleSessionWindow(tabId: string): void {
    const sessionId = this.tabs[tabId]?.sessionId
    if (sessionId && this.sessionWindows.isOpen(sessionId)) void this.returnSessionToMainWindow(sessionId)
    else void this.openSessionWindow(tabId)
  }

  setActiveTab(tabId: string): void {
    this.registry.setActiveTab(tabId)
    const run = this.sessionFor(tabId)?.run
    if (run) this.rememberLastProject(run)
    this.router.syncDestination()
  }

  canReadConversation(tabId: string): boolean {
    const tab = this.tabs[tabId]
    return !!tab && this.focusedChatTabId === tabId && this.isSessionVisible(tab.sessionId)
  }

  get hasCompanionPanes(): boolean {
    return this.shell.hasCompanionPanes
  }

  private isSessionVisible(sessionId: string): boolean {
    if (this.sessionWindows.isOpen(sessionId)) return this.sessionWindows.isVisible(sessionId)
    if (!this.shell.visible || this.router.at('settings')) return false
    const hasCompanionPanes = this.shell.hasCompanionPanes
    const companion = this.router.companionPane
    if (hasCompanionPanes && companion && this.router.chatSessionIn(companion.id) === sessionId) {
      return true
    }
    return this.tabs[this.activeTabId]?.sessionId === sessionId
      && this.showsConversation
  }

  isSessionVisibleOnHost(serverId: string, sessionId: string): boolean {
    const isInOwnWindow = this.sessionWindows.isOpen(sessionId)
    if (!isInOwnWindow && (!this.shell.visible || this.router.at('settings'))) return false
    const tabId = findOpenTabForSession(
      sessionId,
      this.tabs,
      this.sessions.byId,
      this.tabOrder,
      undefined,
      serverId,
    )
    if (!tabId || this.focusedChatTabId !== tabId) return false
    if (isInOwnWindow) return this.sessionWindows.isVisible(sessionId)
    const hasCompanionPanes = this.shell.hasCompanionPanes
    const companion = this.router.companionPane
    const surface = this.router.companionSurface
    if (hasCompanionPanes && companion && surface?.name === 'chat' && surface.params.sessionId === sessionId) {
      const isSameHost = surface.params.serverId
        ? surface.params.serverId === serverId
        : this.chatTabIn(companion.id) === tabId
      if (isSameHost) return true
    }
    return this.activeTabId === tabId && this.showsConversation
  }

  get showsConversation(): boolean {
    return this.router.destination.name === 'chat'
  }

  get onScreenTabId(): string {
    if (this.showsConversation) return this.activeTabId
    return this.chatSurfaceTabId ?? ''
  }

  revealConversation(): void {
    const destination = this.router.destination
    if (destination.name !== 'chat' && destination.name !== 'draft') this.router.close(destination.name)
    this.drafts.leaveDraftInLead()
    this.planStore.dismissPreview()
  }

  lastActiveTabForBranch(branchKey: string): string | null {
    return this.registry.lastActiveTabForBranch(branchKey)
  }

  sessionFor(tabId: string): Session | undefined {
    return this.registry.sessionFor(tabId)
  }

  tabIdForSession(sessionId: string, dockedTabId?: string): string | undefined {
    if (dockedTabId && this.tabs[dockedTabId]?.sessionId === sessionId) return dockedTabId
    return this.registry.tabIdsBySession.get(sessionId)?.[0]
  }

  tabIdsForSession(sessionId: string): string[] {
    return this.registry.tabIdsBySession.get(sessionId) ?? []
  }

  tabIdForHostSession(sessionId: string, serverId: string | undefined): string | undefined {
    if (!serverId) return undefined
    return this.registry.tabIdsByHostSession.get(hostKey(serverId, sessionId))?.[0]
  }

  runFor(sourceId: string): RunConfig | undefined {
    return this.sessionFor(sourceId)?.run ?? this.drafts.sessionDrafts.get(sourceId)?.run
  }

  inheritedRunFor(sourceId: string): RunConfig | undefined {
    const session = this.sessionFor(sourceId)
    if (!session) return this.drafts.sessionDrafts.get(sourceId)?.run
    if (session.readOnlyReason === CLOUD_COPY_READ_ONLY_REASON) return undefined
    return { ...session.run, location: usedProject(session.run.location) }
  }

  moveRun(sourceId: string, next: RunLocation): void {
    const session = this.sessionFor(sourceId)
    if (session) session.run.location = next
    else this.drafts.sessionDrafts.get(sourceId)?.moveTo(next)
  }

  private defaultServerId(): string {
    const serverId = serverConnections.runOnHostId() ?? serverConnections.defaultServerId()
    if (!serverId) throw new Error('Primary Solus connection has not been registered')
    return serverId
  }

  private defaultHostApi(): HostApi {
    return serverConnections.apiFor(this.defaultServerId())
  }

  apiForRun(run: RunConfig = this.defaultRunConfig): HostApi {
    const resolvedId = serverConnections.resolveId(runHost(run))
    const api = serverConnections.apiFor(resolvedId)
    serverConnections.retain(resolvedId)
    return api
  }

  apiFor(sourceId: string): HostApi {
    return this.apiForRun(this.runFor(sourceId))
  }

  apiForSession(sessionId: string): HostApi {
    const session = this.sessions.byId[sessionId]
    if (!session) return this.defaultHostApi()
    const recordHome = serverConnections.presenceOf(runHost(session.run)) === 'gone' ? recordHomeOf(session) : null
    return recordHome ? serverConnections.apiFor(recordHome) : this.apiForRun(session.run)
  }

  apiForContext(ctx: IpcContext): HostApi {
    return ctx.session.sessionId
      ? this.apiForSession(ctx.session.sessionId)
      : this.defaultHostApi()
  }

  serverIdForRun(run: RunConfig = this.defaultRunConfig): string {
    return serverConnections.resolveId(runHost(run))
  }

  serverIdFor(sourceId: string): string {
    return this.serverIdForRun(this.runFor(sourceId))
  }

  serverIdForSession(sessionId: string): string {
    return this.serverIdForRun(this.sessions.byId[sessionId]?.run)
  }

  serverIdForContext(ctx: IpcContext): string {
    return ctx.session.sessionId
      ? this.serverIdForSession(ctx.session.sessionId)
      : this.defaultServerId()
  }

  serverIdForContextOrNull(ctx: IpcContext): string | null {
    if (ctx.session.sessionId) return this.serverIdForSession(ctx.session.sessionId)
    return serverConnections.runOnHostId() ?? serverConnections.defaultServerId()
  }

  get activeTab(): Tab | undefined {
    return this.registry.activeTab
  }

  get currentInput(): Prompt {
    return this.registry.currentInput
  }

  inputFor(sourceId: string): Prompt {
    return this.sessionFor(sourceId)?.prompt
      ?? this.drafts.sessionDrafts.get(sourceId)?.prompt
      ?? this.currentInput
  }

  get leadingInput(): Prompt {
    const ref = this.router.destination
    if (ref.name === 'draft') {
      const draft = this.drafts.sessionDrafts.get(ref.params.draftId)
      if (draft) return draft.prompt
    }
    return this.currentInput
  }

  get activeSession(): Session | undefined {
    return this.registry.activeSession
  }

  get galleryProjectPath(): string {
    return runDirectoryName(this.activeSession?.run ?? this.defaultRunConfig)
  }

  get activeRun(): RunConfig | undefined {
    const ref = this.router.destination
    if (ref.name === 'draft') {
      const draft = this.drafts.sessionDrafts.get(ref.params.draftId)
      if (draft) return draft.run
    }
    return this.activeSession?.run
  }

  get openProjects(): OpenProject[] {
    const byKey = new Map<string, OpenProject>()
    for (const tabId of this.tabOrder) {
      const sess = this.sessionFor(tabId)
      if (!sess) continue
      const key = checkoutGit(sess.run)?.repoRoot ?? runDirectoryName(sess.run)
      let project = byKey.get(key)
      if (!project) {
        project = { key, label: projectDirLabel(key), roots: [] }
        byKey.set(key, project)
      }
      for (const root of [checkoutGit(sess.run)?.repoRoot, checkoutGit(sess.run)?.worktreePath, runDirectoryName(sess.run)]) {
        if (root && !project.roots.includes(root)) project.roots.push(root)
      }
      if (project.roots.length === 0) project.roots.push(key)
    }
    if (byKey.size === 0) {
      const key = this.galleryProjectPath
      return [{ key, label: projectDirLabel(key), roots: [key] }]
    }
    return [...byKey.values()]
  }

  get openProjectScopeRoots(): string[] {
    return [...new Set(this.openProjects.flatMap((project) => project.roots))]
  }

  addTabToOrder(tabId: string): void {
    this.registry.addTabToOrder(tabId)
  }

  pruneTabOrder(): void {
    this.registry.pruneTabOrder()
  }

  get tabCtx(): SessionCtx {
    return this.ipcContextBuilder.sessionCtx(this.activeTabId)
  }

  get ctx(): IpcContext {
    return this.ipcContextBuilder.forTab(this.activeTabId)
  }

  ctxFor(tabId: string): IpcContext {
    return this.ipcContextBuilder.forTab(tabId)
  }

  ctxForDirectory(workingDirectory: string): IpcContext {
    return this.ipcContextBuilder.forDirectory(this.activeTabId, workingDirectory)
  }

  ctxForSessionRecord(sessionId: string): IpcContext {
    return this.ipcContextBuilder.forSessionRecord(sessionId)
  }

  ctxForEnvironment(workingDirectory: string | null, gitContext: GitCheckout | null, tabId = ''): IpcContext {
    return this.ipcContextBuilder.forEnvironment(tabId, workingDirectory, gitContext)
  }

  update(patch: Partial<SessionFields>): void {
    if (patch.pendingInput !== undefined) this.pendingInput = patch.pendingInput
  }


  async switchToBranch(branch: string, sourceId?: string, via: Via = 'click', options?: { create?: boolean }): Promise<boolean> {
    const switched = await this.config.switchToBranch(branch, sourceId, options)
    if (switched) track('branch_switched', { via })
    return switched
  }

  adoptSessionId(tabId: string, sessionId: string): void {
    const tab = this.tabs[tabId]
    if (!tab) return
    if (this.sessions.rekey(tab.sessionId, sessionId)) tab.sessionId = sessionId
  }

  applyRuntimeAttach(tabId: string, info: RuntimeSessionInfo | null | undefined): void {
    const session = this.sessionFor(tabId)
    if (!session || info === undefined || (!info && !session.agentSessionId)) return
    if (info) {
      applyRuntimeConfig(session, info)
      session.status = info.status
      session.rateLimitInfo = info.rateLimitInfo
      session.backgroundWorkRunning = !!info.backgroundWorkRunning
      session.backgroundTasks = info.backgroundTasks
      this.lifecycle.reconcileQueuedPrompts(tabId, info.queuedPrompts)
    } else {
      if (session.status === 'background') session.status = 'idle'
      session.backgroundWorkRunning = false
      session.backgroundTasks = undefined
      for (const request of session.permissionQueue) request.expired ??= 'run_ended'
      for (const request of session.questionQueue) {
        if (request.responseMode !== 'message') request.expired ??= 'run_ended'
      }
    }
    void this.refreshThreadGoal(session.id)
  }

  applyWatchReply(session: Session, watched: Pick<WatchSessionResult, 'pendingQuestions' | 'sessionFolders' | 'project' | 'continuation' | 'workspace'>): void {
    for (const question of watched.pendingQuestions ?? []) {
      if (!session.questionQueue.some((current) => current.questionId === question.questionId)) {
        session.questionQueue.push(question)
      }
    }
    if (watched.workspace) this.eventReducer.applySessionWorkspace(session, watched.workspace)
    if (watched.sessionFolders) session.sessionFolders = watched.sessionFolders
    if (watched.project) this.eventReducer.applySessionProject(session, watched.project.projectId)
    this.continuations.applyWatchReply(session, watched.continuation)
  }

  async refreshThreadGoal(sessionId: string): Promise<void> {
    await this.goalSync.refresh(sessionId)
  }

  setThreadGoal(sessionId: string, update: Omit<ThreadGoalSetRequest, 'threadId'>): Promise<ThreadGoal> {
    return this.goalSync.set(sessionId, update)
  }

  createThreadGoal(sessionId: string, objective: string, options?: Pick<ThreadGoalSetRequest, 'promptFollows'>): Promise<ThreadGoal> {
    return this.goalSync.create(sessionId, objective, options)
  }

  clearThreadGoal(sessionId: string): Promise<void> {
    return this.goalSync.clear(sessionId)
  }

  revealGoal(tabId: string): void {
    const sessionId = this.tabs[tabId]?.sessionId
    if (!this.shell.hasProjectPanel) {
      if (!sessionId) return
      this.router.navigate({ name: 'goal', params: { sessionId, serverId: runHost(this.sessions.byId[sessionId]?.run) } })
      return
    }
    this.expandPanelSection(tabId, 'goal')
  }

  revealRunningServers(tabId: string): void {
    if (this.shell.hasProjectPanel) this.expandPanelSection(tabId, 'servers')
  }

  private expandPanelSection(tabId: string, section: 'goal' | 'servers'): void {
    const isSplit = tabId === this.chatSurfaceTabId
    const collapsed = isSplit ? this.settings.splitProjectPanelCollapsed : this.settings.projectPanelCollapsed
    collapsed[section] = false
    this.settings.setLayout(isSplit ? 'splitProjectPanelOpen' : 'projectPanelOpen', true)
    this.settings.setLayout(isSplit ? 'splitProjectPanelCollapsed' : 'projectPanelCollapsed', collapsed)
    this.panelSectionReveal = { tabId, section, seq: (this.panelSectionReveal?.seq ?? 0) + 1 }
  }



  async createTab(cwd?: string, options: CreateTabOptions = {}): Promise<string> {
    const sourceId = options.sourceId ?? this.focusedSourceId ?? this.activeTabId
    const run = resolveNewRunConfig(this.defaultRunConfig, this.inheritedRunFor(sourceId), {
      freshTask: options.freshTask,
      workingDirectory: cwd,
      gitContext: options.gitContext,
      serverId: options.serverId,
    })
    if (options.thread) Object.assign(run, this.config.threadRunFor(options.thread, run))
    else this.lifecycle.useAvailableProvider(run, { fresh: true })
    if (options.projectId !== undefined) run.location = chooseProject(run.location, options.projectId)
    const worktreeRequested = options.worktreeRequested ?? false
    if (worktreeRequested) run.location = chooseStart(run.location, { kind: 'new-worktree' })
    const session = makeSession(this.settings, {
      ...options.initialSession,
      id: options.sessionId,
      run,
      pluginCommands: this.pluginCommands,
      task: options.taskId ? { kind: 'existing', issueId: options.taskId } : (options.initialSession?.task ?? { kind: 'none' }),
    })
    const tab = makeTab(session.id)
    const tabId = tab.id
    this.sessions.byId[session.id] = session
    this.tabs[tab.id] = tab
    this.addTabToOrder(tab.id)
    track('tab_created', { via: options.via, worktree: worktreeRequested })
    if (options.activate !== false) {
      this.setActiveTab(tab.id)
      this.revealConversation()
    }
    if (options.gitInitialization !== 'skip') {
      const gitInitialization = this.environment.refreshEnvironment(this, { sourceId: tabId, worktreeRequested, force: false })
      if (options.gitInitialization === 'background') void gitInitialization
      else await gitInitialization
    }
    if (!options.skipPluginCommands) void this.lifecycle.refreshPluginCommands(checkoutPlace(run)?.path ?? null)
    if (options.activate !== false && options.focusInput !== false) requestInputFocus()
    return tabId
  }

  rootTaskIdFor(sourceId: string | undefined): string | null {
    const draftTaskId = sourceId
      ? existingTaskId(this.drafts.sessionDrafts.get(sourceId)?.task ?? { kind: 'none' })
      : null
    if (draftTaskId) return draftTaskId
    const anchor = sourceId ? this.sessionFor(sourceId) : undefined
    if (!anchor) return null
    return this.issuesStore.taskForSession(anchor.id)?.id
      ?? existingTaskId(anchor.task)
      ?? null
  }

  get fallbackServerId(): string {
    return serverConnections.runOnHostId()
      ?? serverConnections.defaultServerId()
      ?? LOCAL_SERVER_ID
  }

  createSession(spec: SessionSpec, options: CreateTabOptions = {}, sessionId?: string): string {
    const session = makeSession(this.settings, {
      id: sessionId,
      run: { ...spec.run },
      pluginCommands: this.pluginCommands,
      task: spec.task,
      boundWorkId: spec.boundWorkId,
      prReview: spec.prReview ?? null,
      pendingGoalObjective: spec.pendingGoalObjective ?? null,
      prompt: spec.prompt,
    })
    const tabId = uuid()
    this.sessions.byId[session.id] = session
    this.tabs[tabId] = makeTab(session.id, { id: tabId })
    this.addTabToOrder(tabId)
    track('tab_created', {
      via: options.via,
      worktree: startsWorktree(session.run),
    })
    if (options.activate !== false) {
      this.setActiveTab(tabId)
      if (options.reveal !== false) this.revealConversation()
    }
    void this.config.refreshSessionStartTarget(
      tabId,
      checkoutPlace(spec.run)?.path ?? null,
      startsWorktree(spec.run),
    ).catch(() => null)
    void this.lifecycle.refreshPluginCommands(checkoutPlace(spec.run)?.path ?? null, tabId)
    if (options.activate !== false && options.reveal !== false) requestInputFocus({ tabId })
    return tabId
  }

  private rememberLastProject(run: RunConfig): void {
    const next = startProjectOf(run)
    if (!next) return
    const last = this.settings.lastProject
    if (
      last?.serverId === next.serverId &&
      last.directory === next.directory &&
      last.projectId === next.projectId &&
      last.noProject === next.noProject
    ) return
    this.settings.setLayout('lastProject', next)
  }

  get defaultRunConfig(): RunConfig {
    const defaults = this.config.globalDefaults
    const project = defaultStartProject(
      this.settings.lastProject,
      (serverId) => {
        const { readiness } = serversStore.readinessFor(serverId)
        return readiness !== 'ready' && !isWaitingForHost(readiness)
      },
      { serverId: this.fallbackServerId, directory: NEW_CHAT_DIRECTORY },
    )
    return {
      location: folderLocation({ serverId: project.serverId, path: project.directory }, { projectId: project.projectId, noProject: project.noProject }),
      modelConfig: defaults.modelConfig,
      permissionMode: workPolicy(project.serverId).defaultMode(defaults.permissionMode),
      provider: this.settings.activeAgent,
      sessionSkills: [],
    }
  }

  unstartedRuns(): RunConfig[] {
    return this.unstartedSourceIds().flatMap((sourceId) => this.runFor(sourceId) ?? [])
  }

  unstartedSourceIds(): string[] {
    const sourceIds = this.tabOrder.filter((tabId) => {
      const session = this.sessionFor(tabId)
      return session && !hasSessionStarted(session)
    })
    sourceIds.push(...this.drafts.sessionDrafts.keys())
    return sourceIds
  }

  async createAutomationDraftSession(
    prompt: string,
    cwd: string,
    serverId?: string,
  ): Promise<string> {
    const agents = serverId ? hosts.get(serverId)?.machineInfo?.agents : undefined
    const provider = runnableAutomationAgent(agents?.map(agent => agentForProject(agent, cwd)) ?? [], this.settings.activeAgent)
    const modelConfig = this.defaultModelConfigFor(provider)
    const api = serverId
      ? serverConnections.apiFor(serverId)
      : this.defaultHostApi()
    const request = automationDraftSessionRequest(prompt, cwd, provider, modelConfig)
    const { sessionId } = await api.createHeadlessSession(request)
    return sessionId
  }

  selectTab(tabId: string, via: Via = 'click'): void {
    this.bootstrap.prioritizeTabHydration(tabId)
    const companion = this.router.companionPane
    if (companion && tabId === this.chatSurfaceTabId) {
      this.router.focusPane(companion.id)
      const surfaceSession = this.sessionFor(tabId)
      if (surfaceSession) void this.lifecycle.refreshPluginCommands(checkoutPlace(surfaceSession.run)?.path ?? null, tabId, { onlyIfStale: true })
      requestInputFocus({ tabId })
      track('tab_selected', { via })
      return
    }
    const session = this.sessionFor(tabId)
    const previousTabId = this.activeTabId
    if (tabId === this.activeTabId) {
      if (!this.showsConversation) this.revealConversation()
    } else {
      this.setActiveTab(tabId)
      this.revealConversation()
      if (session) {
        logDevSessionState(`tab-switch:${previousTabId}->${tabId}`, session)
      }
    }
    if (session) void this.lifecycle.refreshPluginCommands(checkoutPlace(session.run)?.path ?? null, tabId, { onlyIfStale: true })
    track('tab_selected', { via })
  }

  openTabAsSurface(tabId: string, opts: { background?: boolean } = {}): void {
    const tab = this.tabs[tabId]
    if (!tab) return
    if (tabId === this.activeTabId && this.showsConversation) {
      const others = this.tabOrder.filter((id) => id !== tabId && this.tabs[id])
      if (others.length === 0) {
        this.drafts.openSessionDraft({ sourceId: tabId, via: 'click', target: 'leading' })
      } else {
        const surfaceIndex = this.tabOrder.indexOf(tabId)
        this.selectTab(others.reduce((best, id) => {
          const idxA = this.tabOrder.indexOf(id)
          const idxB = this.tabOrder.indexOf(best)
          return Math.abs(idxA - surfaceIndex) < Math.abs(idxB - surfaceIndex) ? id : best
        }))
      }
    }
    this.openChatSurface(tab.sessionId, opts)
    track('tab_split_opened', {})
    if (!opts.background) requestInputFocus({ tabId })
  }

  async openSessionsAsSurfaces(references: readonly SessionReference[]): Promise<number> {
    let opened = 0
    for (const [index, reference] of references.entries()) {
      if (this.drafts.sessionDrafts.has(reference.sessionId)) {
        this.router.navigate({ name: 'draft', params: { draftId: reference.sessionId } }, {
          target: 'companion', background: index < references.length - 1,
        })
        opened++
        continue
      }
      if (!reference.serverId) continue
      const tabId = await this.revealSession(reference.sessionId, reference.serverId, { background: true })
      if (!tabId) continue
      this.openTabAsSurface(tabId, { background: index < references.length - 1 })
      opened++
    }
    return opened
  }

  openChatSurface(sessionId: string, opts: { background?: boolean } = {}): void {
    this.router.navigate(
      chatRoute(sessionId, runHost(this.sessions.byId[sessionId]?.run)),
      { target: 'companion', background: opts.background },
    )
    if (this.settings.splitProjectPanelOpen) this.settings.setLayout('splitProjectPanelOpen', false)
  }

  moveBetweenSurfaces(delta: 1 | -1): boolean {
    const companion = this.router.companionPane
    if (!companion || this.router.focusedPaneId !== companion.id) return false
    this.router.activateAdjacentSurface(delta)
    return true
  }

  closeSurface(index: number): void {
    const companion = this.router.companionPane
    const closing = companion?.surfaces[index]
    if (companion?.activeSurfaceIndex === index && closing?.name === 'browser' && closing.params.browserPageId) {
      const key = browserStore.keyOf(closing.params.serverId ?? this.fallbackServerId, closing.params.browserPageId)
      const sourcePageId = browserStore.pages.get(key)?.page.linkSource?.browserPageId
      const sourceIndex = sourcePageId
        ? companion.surfaces.findIndex((ref) => ref.name === 'browser' && ref.params.browserPageId === sourcePageId)
        : -1
      if (sourceIndex !== -1) this.router.activateSurface(sourceIndex)
    }
    this.router.closeSurface(index)
  }

  closeFocusedSurface(): boolean {
    const companion = this.router.companionPane
    if (!companion || this.router.focusedPaneId !== companion.id) return false
    this.closeSurface(companion.activeSurfaceIndex)
    requestInputFocus()
    return true
  }

  moveChatSurfaceToMain(): void {
    const surfaceTabId = this.chatSurfaceTabId
    const companion = this.router.companionPane
    if (!surfaceTabId || !companion) return
    const surfaceTab = this.tabs[surfaceTabId]
    const surfaceSession = this.sessionFor(surfaceTabId)
    if (!surfaceTab || !surfaceSession) return

    this.router.closeSurface(companion.activeSurfaceIndex)
    this.setActiveTab(surfaceTabId)
    this.revealConversation()
    requestInputFocus({ tabId: surfaceTabId })
  }

  closeChatSurface(): void {
    const companion = this.router.companionPane
    const surfaceTabId = this.chatSurfaceTabId
    if (!companion || !surfaceTabId) return
    const surfaceTab = this.tabs[surfaceTabId]
    const surfaceSession = this.sessionFor(surfaceTabId)
    const shouldCloseTab = surfaceTabId !== this.activeTabId
      && !!surfaceTab
      && !!surfaceSession
      && isPristineSplitTab(surfaceTab, surfaceSession)

    this.router.closeSurface(companion.activeSurfaceIndex)
    if (shouldCloseTab) this.closeTab(surfaceTabId)
  }

  closeTab(tabId: string, via: Via = 'click'): void {
    const serverId = runHost(this.sessionFor(tabId)?.run)
    const tab = this.tabs[tabId]
    const sessionId = tab?.sessionId
    const closedTabIndex = this.tabOrder.indexOf(tabId)
    const newOrder = this.tabOrder.filter((id) => id !== tabId)
    dictation.releaseMessageConsumer(`composer:${tabId}`)
    delete this.tabs[tabId]
    removeDraft(tabId)
    disposeGitActions(tabId)

    if (sessionId && this.tabIdsForSession(sessionId).length === 0) {
      void this.sessionWindows.close(sessionId)
      this.router.closeSurfacesWhere((ref) => ref.name === 'chat' && ref.params.sessionId === sessionId)
      void this.apiFor(tabId).unwatchSession(sessionId).catch(() => {})
      this.lifecycle.disposeSession(sessionId)
      this.cloudTranscripts.release(sessionId)
      delete this.sessions.byId[sessionId]
    }
    if (serverId && !this.tabOrder.some((id) => id !== tabId && runHost(this.sessionFor(id)?.run) === serverId)) {
      serverConnections.unretain(serverId)
      serverConnections.release(serverId)
    }

    if (this.activeTabId === tabId) {
      if (newOrder.length === 0) this.activeTabId = ''
      else this.setActiveTab(newOrder[0])
    }
    if (sessionId && this.tabIdsForSession(sessionId).length === 0) this.router.dropStrip(`session:${sessionId}`)
    if (closedTabIndex !== -1) this.tabOrder.splice(closedTabIndex, 1)
    removePersistedTab(tabId, this.activeTabId)
    track('tab_closed', { via })
    if (this.tabOrder.length === 0 && this.showsConversation) {
      this.drafts.openSessionDraft({ via })
    }
  }

  clearTabToDraft(tabId: string, via: Via = 'click'): void {
    const draft = this.drafts.openSessionDraft({ via, sourceId: tabId })
    this.clearTab(tabId)
    this.closeTab(tabId, via)
    this.drafts.openDraft(draft.id, via)
  }

  clearTab(tabId?: string): void {
    const targetTabId = tabId ?? this.activeTabId
    this.apiFor(targetTabId).resetSession(this.ctxFor(targetTabId))
    const session = this.sessionFor(targetTabId)
    if (!session) return
    session.agentSessionId = null
    session.handoffPending = false
    session.run.provider = null
    session.threadProvider = null
    session.handoffFrom = undefined
    session.messages = []
    session.sessionChangedFiles = []
    session.lastResult = null
    session.contextUsage = null
    session.runUsage = null
    session.isStreamingText = false
    session.permissionQueue = []
    session.questionQueue = []
    session.outboundPrompts.splice(0, session.outboundPrompts.length)
    session.status = 'idle'
    session.progress = null
    session.readOnlyReason = null
    if (checkoutGit(session.run)?.worktreePath) session.run.location = chooseStart(session.run.location, { kind: 'checkout' })
    session.title = 'New Tab'
    session.titleCustom = false
    this.metadata.metadataFinalizedTabs.delete(targetTabId)
    if (checkoutPlace(session.run) && !checkoutGit(session.run)) {
      void this.environment.refreshEnvironment(this, { sourceId: targetTabId })
    }
  }


  updateModelConfig(patch: Partial<import('@solus/contracts/types').ModelConfig>, tabId?: string, via: Via = 'click'): void {
    const session = tabId ? this.sessionFor(tabId) : this.activeSession
    const modelConfig = session?.run.modelConfig ?? this.config.globalDefaults.modelConfig
    const modelChanged = 'modelId' in patch && patch.modelId !== modelConfig.modelId
    this.config.updateModelConfig(patch, tabId)
    if (modelChanged) track('model_changed', { via })
  }

  setPermissionMode(mode: PermissionMode, tabId?: string, via: Via = 'click'): void {
    this.config.setPermissionMode(mode, tabId)
    track('permission_mode_set', { mode, via })
  }

  toggleWorktreeMode(sourceId?: string, via: Via = 'click'): void {
    const wasEnabled = startsWorktree(this.runFor(sourceId ?? this.activeTabId))
    this.config.toggleWorktreeMode(sourceId)
    const enabled = startsWorktree(this.runFor(sourceId ?? this.activeTabId))
    if (enabled !== wasEnabled) track('worktree_mode_toggled', { enabled, via })
  }

  async switchToWorktree(worktreePath: string, sourceId?: string, via: Via = 'click'): Promise<void> {
    await this.config.switchToWorktree(worktreePath, sourceId)
    track('worktree_switched', { via })
  }


  addAttachments(attachments: Attachment[], tabId?: string): void {
    const input = tabId === undefined ? this.currentInput : this.inputFor(tabId)
    input.attachments.push(...attachments)
  }


  addSystemMessage(content: string, tabId?: string): void {
    const session = tabId === undefined ? this.activeSession : this.sessionFor(tabId)
    if (!session) return
    session.messages.push({ id: nextMsgId(), role: 'system' as const, content, timestamp: Date.now() })
  }

  refreshStartTarget(sourceId: string, path: string | null, worktree: boolean): Promise<void> {
    return this.config.refreshSessionStartTarget(sourceId, path, worktree)
  }




  clearPlanWaiting(sessionId: string): void { clearPlanWaiting(this, sessionId) }
  async openPlanModal(planId: string, ref?: { sessionId?: string; planToolUseId?: string; status?: 'pending' | 'accepted' | 'rejected' }): Promise<void> {
    await openPlanModal(this, planId, ref)
    track('surface_viewed', { surface: 'plan_modal' })
  }
  closePlanModal(): void { closePlanModal(this) }

  offerSignInAgain(sessionId: string, session: Session): void {
    const provider = seatProviderOf(session.run.provider)
    if (provider && runHost(session.run)) seatsStore.noteLoginRefused(runHost(session.run), sessionId, provider)
  }

  async approvePlanWithModel(planId: string, mode: PlanApprovalMode, opts: ApprovePlanOptions = {}): Promise<void> {
    return approvePlanWithModel(this, planId, mode, opts, (session) => workPolicy(runHost(session.run), session.organizationId))
  }

  async rejectPlan(planId: string, comment?: string): Promise<void> {
    return rejectPlan(this, planId, comment)
  }

  async openPlanFromDescriptor(d: PlanDescriptor, via: Via = 'click'): Promise<void> {
    void via
    return openPlanFromDescriptor(this, d)
  }
  closePlanPreview(): void { closePlanPreview(this) }
  async resumeSessionFromDescriptor(d: PlanDescriptor): Promise<void> { return resumeSessionFromDescriptor(this, d) }
  async loadPlanContent(d: PlanDescriptor): Promise<string> { return loadPlanContent(this, d) }
  notifySessionUnavailable(provider?: AgentId, options?: { keepsPlan?: boolean }): void {
    toasts.error('Session no longer available', {
      description: unavailableSessionMessage(provider, options),
    })
  }

  async openWorkModal(workId: string, title?: string, opts: { via?: Via } = {}): Promise<void> {
    let resolvedId = workId
    if (!workId) {
      if (!title) return
      await this.worksStore.loadAll()
      const entry = Object.entries(this.worksStore.works).find(([, w]) => w.title === title)
      if (!entry) return
      resolvedId = entry[0]
    }
    this.openWork(resolvedId)
    track('surface_viewed', { surface: 'work_modal', via: opts.via })
  }

  openWork(workId: string): void {
    const serverId = this.worksStore.hostFor(workId) ?? undefined
    const params: Extract<RouteRef, { name: 'work' }>['params'] = { workId }
    if (serverId) params.serverId = serverId
    this.router.navigate({ name: 'work', params })
  }

  closeWork(paneId?: PaneId): void {
    if (paneId) this.router.closePane(paneId)
    else this.router.close('work')

    if (this.hasOpenTabs()) {
      requestInputFocus()
      return
    }

    const destination = this.router.destination
    if (destination.name === 'draft' && this.drafts.sessionDrafts.has(destination.params.draftId)) {
      this.router.focusPane(this.router.leadingPane.id)
      requestInputFocus()
      return
    }

    let latestDraft: SessionDraft | null = null
    for (const draft of this.drafts.sessionDrafts.values()) latestDraft = draft
    if (latestDraft) this.drafts.openDraft(latestDraft.id)
    else this.drafts.openSessionDraft({ target: 'leading', via: 'click' })
    requestInputFocus()
  }

  requestWorkDelete(work: WorkListing): void {
    if (this.router.params('work')?.workId === work.id) this.router.close('work')
    this.worksStore.beginWorkDelete(work.id)
    toasts.undo('Document deleted', () => this.worksStore.undoWorkDelete(work.id), {
      onDismiss: () => this.worksStore.commitWorkDelete(work.id),
    })
  }

  async createBlankWork(type: 'doc' | 'slides'): Promise<void> {
    await this.createWorkFromContent('Untitled document', type, '')
  }

  async createWorkFromContent(title: string, type: 'doc' | 'slides', content: string): Promise<void> {
    const sessionRun = this.sessionFor(this.activeTabId)?.run
    const run = sessionRun ?? this.defaultRunConfig
    const provider: AgentId = sessionRun?.provider ?? 'claude-code'
    const api = this.apiForRun(run)
    const serverId = this.serverIdForRun(run)
    const work = await api.createWork(title, type, content, workPreview(type, content), undefined, provider, runDirectoryName(run))
    this.worksStore.acceptCreated(work, serverId)
    this.openWork(work.id)
  }

  async saveFileAsWork(file: WorkspaceFileRef, content?: string): Promise<void> {
    const serverId = serverConnections.resolveId(file.serverId)
    const api = serverConnections.apiFor(serverId)
    try {
      let body = content
      if (body === undefined) {
        const result = await api.readProjectFile(this.ctxForEnvironment(file.cwd, null), { path: file.path, cwd: file.cwd })
        if (!result.ok) throw new Error(result.error)
        if (result.kind !== 'text') throw new Error('This file is not text.')
        if (result.truncated) throw new Error('This file is too large to save as a work.')
        body = result.contents
      }
      const title = workTitleForMarkdownFile(file.path, body)
      const work = await api.createWork(title, 'doc', body, workPreview('doc', body), undefined, 'claude-code', file.cwd)
      this.worksStore.acceptCreated(work, serverId)
      this.openWork(work.id)
      toasts.success('Saved as work', { description: title })
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : 'Could not save this file as a work.')
    }
  }

  async createArtifact(html: string, sourceTabId?: string, title?: string): Promise<{ workId: string; title: string } | null> {
    const sessionRun = this.sessionFor(sourceTabId ?? this.activeTabId)?.run
    const run = sessionRun ?? this.defaultRunConfig
    const provider: AgentId = sessionRun?.provider ?? 'claude-code'
    const api = this.apiForRun(run)
    const serverId = this.serverIdForRun(run)
    try {
      const work = await api.createWork(
        resolveArtifactTitle(title, html),
        'artifact',
        html,
        workPreview('artifact', html),
        undefined,
        provider,
        runDirectoryName(run),
      )
      this.worksStore.acceptCreated(work, serverId)
      return { workId: work.id, title: work.title }
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : 'Could not save this artifact.')
      return null
    }
  }

  async openChatForWork(workId: string, mode: 'resume' | 'new'): Promise<void> {
    const work = this.worksStore.get(workId)
    if (!work) return
    this.revealConversation()

    const resumeSid = work.sessionIds?.[work.sessionIds.length - 1] ?? work.sessionId

    let targetTabId: string | null = null
    let resumed = false
    void this.worksStore.ensureContent(workId, 'open-chat-for-work')
    if (mode === 'resume' && resumeSid) {
      const openTab = this.tabIdForHostSession(resumeSid, this.worksStore.hostFor(workId) ?? undefined)
      if (openTab) { this.selectTab(openTab); targetTabId = openTab; resumed = true }
      else {
        targetTabId = await this.opening.resumeSession({
          serverId: this.worksStore.hostFor(workId) ?? undefined,
          provider: work.agentProvider,
          sessionId: resumeSid,
          slug: null,
          firstMessage: work.title,
          lastTimestamp: work.updatedAt,
          size: 0,
          cwd: work.cwd,
          projectPath: '',
        })
        resumed = true
      }
    }

    if (!resumed) {
      this.drafts.openSessionDraft(
        { freshTask: true, workId, target: 'leading' },
        work.cwd,
      )
      this.openWork(workId)
      requestInputFocus()
      return
    }

    this.openWork(workId)

    if (targetTabId) {
      const s = this.sessionFor(targetTabId)
      if (s) {
        s.boundWorkId = workId
        this.worksStore.linkSession(workId, s.id)
      }
    }

    requestInputFocus()
  }

  async sendMessageToWorkSession(workId: string, prompt: string): Promise<boolean> {
    const work = this.worksStore.get(workId)
    const sessionId = work?.sessionIds?.at(-1) ?? work?.sessionId
    if (!sessionId) return this.sendMessageToNewWorkSession(workId, prompt)
    await this.openChatForWork(workId, 'resume')
    const tabId = this.tabIdForHostSession(sessionId, this.worksStore.hostFor(workId) ?? undefined)
    if (!tabId) return this.sendMessageToNewWorkSession(workId, prompt)
    return this.dispatch.sendMessage(prompt, undefined, tabId)
  }

  async sendMessageToNewWorkSession(workId: string, prompt: string): Promise<boolean> {
    const work = this.worksStore.get(workId)
    if (!work) return false

    const linkTarget = { kind: 'work' as const, targetScope: '', targetKey: workId }
    const taskServerId = this.worksStore.hostFor(workId) ?? undefined
    await this.issuesStore.ensureLinkedTasks([linkTarget], taskServerId)
    const owningTask = this.issuesStore.linkedTasksFor(linkTarget)?.[0]

    void this.worksStore.ensureContent(workId, 'send-message-to-work')

    const draft = this.drafts.createSessionDraft(
      owningTask ? { taskId: owningTask.issueId, workId } : { withoutTask: true, workId },
      work.cwd,
    )
    if (taskServerId) draft.moveTo(fileTasksOn(draft.run.location, taskServerId))
    const tabId = this.drafts.startSessionDraft(draft.id, { via: 'click' })
    if (!tabId) return false

    this.router.navigate(CHAT_ROUTE)
    this.openWork(workId)
    return this.dispatch.sendMessage(prompt, undefined, tabId)
  }


  showPage(
    ref: RouteRef,
    via: Via,
    surface: SolusEventMap['surface_viewed']['surface'],
  ): void {
    this.router.navigate(ref, { via })
    track('surface_viewed', { surface, via })
  }

  private togglePage(ref: RouteRef, via: Via, surface: SolusEventMap['surface_viewed']['surface']): boolean {
    if (this.router.at(ref.name)) {
      this.router.close(ref.name)
      return false
    }
    this.showPage(ref, via, surface)
    return true
  }


  toggleFolio(via: Via = 'click'): void {
    this.togglePage({ name: 'folio', params: {} }, via, 'workspace')
  }

  openSessionRecord(sessionId: string, serverId: string, via: Via = 'click'): void {
    this.showPage({ name: 'sessionRecord', params: { sessionId, serverId } }, via, 'tasks')
  }

  openFolio(via: Via = 'click'): void {
    this.showPage({ name: 'folio', params: {} }, via, 'workspace')
  }

  openPlan(planId: string): void {
    this.router.navigate({ name: 'plan', params: { planId, serverId: this.planStore.hostFor(planId) ?? undefined } })
  }

  openBrowser(browserPageId?: string, serverId?: string, opts: { automatic?: boolean } = {}): void {
    const params: Extract<RouteRef, { name: 'browser' }>['params'] = {}
    if (browserPageId) params.browserPageId = browserPageId
    if (serverId) params.serverId = serverId
    this.router.navigate({ name: 'browser', params }, { automatic: opts.automatic })
  }

  private get sessionBrowser(): RouteRef<'browser'> | null {
    const windowSessionId = this.tabs[this.focusedSessionWindowTabId ?? '']?.sessionId
    const isBesideMain = !windowSessionId || this.focusedSessionWindowTabId === this.chatSurfaceTabId
    return this.router.surfaceInStrip('browser', isBesideMain ? undefined : `session:${windowSessionId}`)
  }

  get browserPageKey(): string | null {
    const params = this.sessionBrowser?.params
    return params?.browserPageId ? browserStore.keyOf(params.serverId ?? this.fallbackServerId, params.browserPageId) : null
  }

  private showSessionBrowser(via: Via): void {
    const windowTabId = this.focusedSessionWindowTabId
    const browser = this.sessionBrowser
    if (windowTabId) this.selectTab(windowTabId, via)
    this.router.navigate(browser ?? { name: 'browser', params: {} }, { via })
    if (windowTabId) this.sessionWindows.revealMain()
  }

  toggleBrowser(via: Via = 'click'): void {
    if (!this.focusedSessionWindowTabId && !this.router.at('settings') && this.router.companionSurface?.name === 'browser') {
      this.router.hideCompanion()
      requestInputFocus()
      return
    }
    this.showSessionBrowser(via)
  }

  focusBrowserAddress(via: Via = 'click'): void {
    this.showSessionBrowser(via)
    browserStore.isAddressRequested = true
  }

  openDevices(sessionId?: string, serverId?: string, opts: { automatic?: boolean; newTab?: boolean } = {}): void {
    const params: Extract<RouteRef, { name: 'devices' }>['params'] = {}
    if (sessionId) params.sessionId = sessionId
    if (serverId) params.serverId = serverId
    if (opts.newTab && this.router.companionPane?.surfaces.some((surface) => surface.name === 'devices')) {
      params.surfaceId = Math.random().toString(36).slice(2, 10)
    }
    this.router.navigate({ name: 'devices', params }, { automatic: opts.automatic })
  }

  async openUrlInBrowser(url: string, serverId: string): Promise<void> {
    const key = await browserStore.open(serverId, { target: { kind: 'url', url } })
    this.openBrowser(splitHostKey(key).path, serverId)
  }


  toggleTasks(via: Via = 'click'): void {
    this.togglePage({ name: 'tasks', params: {} }, via, 'tasks')
  }

  async revealSession(
    sessionId: string,
    serverId: string,
    opts: { background?: boolean } = {},
  ): Promise<string | null> {
    const openTab = findOpenTabForSession(sessionId, this.tabs, this.sessions.byId, this.tabOrder, undefined, serverId)
    if (openTab) {
      if (!opts.background) this.selectTab(openTab)
      return openTab
    }
    if (sessionListStore.listed(sessionId)?.cloudOnly && !opts.background) {
      await this.opening.openCloudSession(sessionId)
      return this.tabIdForSession(sessionId) ?? null
    }
    const meta = await readSessionMeta(serverId, sessionId)
    return meta ? await this.opening.resumeSession(meta, { background: opts.background }) : null
  }

  sessionForHostSession(sessionId: string, serverId: string | undefined): Session | undefined {
    const tabId = this.tabIdForHostSession(sessionId, serverId)
    return tabId ? this.sessionFor(tabId) : undefined
  }

  goToTask(taskId: string, via: Via = 'palette'): void {
    this.showPage(
      { name: 'task', params: { taskId, serverId: this.issuesStore.get(taskId).serverId ?? undefined } },
      via,
      'tasks',
    )
  }

  issueSourceRequested = $state<string | null>(null)

  openTasks(via: Via = 'click', sourceKey: string | null = null): void {
    this.issueSourceRequested = sourceKey
    this.showPage({ name: 'tasks', params: {} }, via, 'tasks')
  }

  taskComposerRequested = $state(false)

  composeNewTask(via: Via = 'click'): void {
    this.taskComposerRequested = true
    this.openTasks(via)
  }


  togglePrs(via: Via = 'click'): void {
    this.togglePage({ name: 'prs', params: {} }, via, 'prs')
  }

  openPrs(projectPath: string | null = null, via: Via = 'click'): void {
    this.showPage({ name: 'prs', params: { projectPath: projectPath ?? undefined } }, via, 'prs')
  }


  toggleInsights(via: Via = 'click'): void {
    this.togglePage({ name: 'insights', params: {} }, via, 'insights')
  }

  openInsights(via: Via = 'click', target?: OpenTarget): void {
    this.showInsights({}, via, target)
  }

  openInsightsView(view: InsightsView, via: Via = 'click'): void {
    this.showInsights({ view }, via)
  }

  openInsightsTurn(traceId: string, spanId?: string, via: Via = 'click'): void {
    this.showInsights(spanId ? { traceId, spanId } : { traceId }, via)
  }

  openOrganizationInsights(organizationId: string, via: Via = 'click'): void {
    this.showInsights({ organizationId }, via)
  }

  openOrganizationInsightsTurn(organizationId: string, hostId: string, traceId: string, spanId?: string, via: Via = 'click'): void {
    this.showInsights(spanId ? { organizationId, hostId, traceId, spanId } : { organizationId, hostId, traceId }, via)
  }

  replaceWithOrganizationInsightsTurn(organizationId: string, hostId: string, traceId: string, spanId?: string): void {
    this.showInsights(spanId ? { organizationId, hostId, traceId, spanId } : { organizationId, hostId, traceId }, 'click', undefined, true)
  }

  openInsightsSession(sessionId: string, via: Via = 'click', target?: OpenTarget): void {
    this.showInsights({ sessionId }, via, target)
  }

  replaceWithInsightsTurn(traceId: string, spanId?: string): void {
    this.showInsights(spanId ? { traceId, spanId } : { traceId }, 'click', undefined, true)
  }

  private showInsights(params: RouteParams['insights'], via: Via, target?: OpenTarget, replace = false): void {
    const shownTarget = this.router.companionSurface?.name === 'insights' ? 'companion' : 'leading'
    this.router.navigate({ name: 'insights', params }, { via, target: target ?? shownTarget, replace })
    track('surface_viewed', { surface: 'insights', via })
  }


  toggleNotifications(via: Via = 'click'): void {
    this.togglePage({ name: 'notifications', params: {} }, via, 'notifications')
  }

  openNotifications(via: Via = 'click'): void {
    this.showPage({ name: 'notifications', params: {} }, via, 'notifications')
  }


  toggleProjects(via: Via = 'click'): void {
    if (this.router.at('projects')) this.router.close('projects')
    else this.router.navigate({ name: 'projects', params: {} }, { via })
  }

  openProjectPage(projectId?: string | null, via: Via = 'click'): void {
    this.router.navigate({ name: 'projects', params: { projectId: projectId ?? undefined } }, { via })
  }

  toggleAutomations(via: Via = 'click'): void {
    if (this.togglePage({ name: 'automations', params: {} }, via, 'automations')) {
      void this.automationsStore.loadAll()
    }
  }

  openAutomations(focusId?: string | null, via: Via = 'click'): void {
    if (focusId && this.shell.hasCompanionPanes) this.openAutomationBuilder(focusId)
    else {
      this.showPage(
        { name: 'automations', params: { automationId: focusId ?? undefined } },
        via,
        'automations',
      )
    }
    void this.automationsStore.loadAll()
  }

  openAutomationBuilder(automationId: string | null, opts: { sourceId?: string; serverId?: string } = {}): void {
    const serverId = opts.sourceId ? runHost(this.runFor(opts.sourceId)) : opts.serverId
    const params: Extract<RouteRef, { name: 'automation' }>['params'] = { automationId }
    if (serverId) params.serverId = serverId
    this.router.navigate({ name: 'automation', params })
    void this.automationsStore.loadAll(serverId)
  }


  submitDiffFeedback(generalComment: string, tabId?: string): boolean { const submitted = submitDiffFeedback(this, generalComment, tabId); if (submitted) track('diff_feedback_submitted', {}); return submitted }
  async submitDiffFeedbackToNewSession(opts: Parameters<typeof submitDiffFeedbackToNewSession>[1]): Promise<boolean> {
    const submitted = await submitDiffFeedbackToNewSession(this, opts); if (submitted) track('diff_feedback_submitted', {}); return submitted
  }


  get settingsTab(): SettingsTab {
    return this.router.params('settings')?.tab ?? 'general'
  }

  get settingsProjectCwd(): string | null {
    return this.router.params('settings')?.projectCwd ?? null
  }

  get settingsScopeProjectId(): string | null {
    return this.settingsTab === 'mcp' ? this.router.params('settings')?.project ?? null : null
  }

  get settingsWebhooksView(): string {
    return this.router.params('settings')?.webhooks ?? ''
  }

  setSettingsWebhooksView(webhooks: string) {
    this.router.navigate({ name: 'settings', params: webhooks ? { tab: 'webhooks', webhooks } : { tab: 'webhooks' } }, { replace: true })
  }

  showSettings(tab: SettingsTab = 'general', via: Via = 'click', webhooks?: string) {
    this.ui.unifiedPickerOpen = false
    this.showPage({ name: 'settings', params: webhooks ? { tab, webhooks } : { tab } }, via, 'settings')
    track('settings_opened', { tab, via })
  }

  selectSettingsTab(tab: SettingsTab) {
    this.router.navigate({ name: 'settings', params: { tab, projectCwd: this.settingsProjectCwd ?? undefined } }, { replace: true })
  }


  warmRoute(ref: RouteRef, opts: { sourceUrl?: string } = {}): void {
    if (ref.name !== 'prReview') return
    this.prReview.warmPullRequest({
      number: ref.params.number,
      title: ref.params.title,
      expectedRepo: ref.params.expectedRepo,
      url: opts.sourceUrl,
    }, {
      serverId: ref.params.serverId,
      ctx: ref.params.cwd ? this.ctxForDirectory(ref.params.cwd) : undefined,
    })
  }

  openRoute(
    ref: RouteRef,
    opts: { via?: Via; sourceUrl?: string; tab?: PrReviewTab } = {},
  ): void {
    if (this.sessionWindows.openRoute(ref, this.focusedSessionWindowTabId)) return
    switch (ref.name) {
      case 'plan':
        if (ref.params.planId) void this.openPlanModal(ref.params.planId)
        return
      case 'work':
        if (ref.params.serverId) {
          this.worksStore.rememberHost(ref.params.workId, ref.params.serverId)
        }
        void this.openWorkModal(ref.params.workId, undefined, { via: opts.via })
        return
      case 'task':
        this.showPage(ref, opts.via ?? 'click', 'tasks')
        return
      case 'prReview':
        void this.prReview.openPullRequest({
          number: ref.params.number,
          title: ref.params.title,
          expectedRepo: ref.params.expectedRepo,
          url: opts.sourceUrl,
        }, {
          tab: opts.tab,
          via: opts.via,
          serverId: ref.params.serverId,
          ctx: ref.params.cwd ? this.ctxForDirectory(ref.params.cwd) : undefined,
        })
        return
      case 'chat': {
        const sessionId = ref.params.sessionId
        const tabId = sessionId
          ? ref.params.serverId
            ? findOpenTabForSession(
                sessionId,
                this.tabs,
                this.sessions.byId,
                this.tabOrder,
                undefined,
                ref.params.serverId,
              )
            : this.tabIdForSession(sessionId) ?? null
          : null
        if (tabId && this.tabs[tabId]) this.selectTab(tabId)
        else if (sessionId && ref.params.serverId) {
          void readSessionMeta(ref.params.serverId, sessionId).then((meta) => {
            if (meta) void this.opening.resumeSession(meta)
          })
        }
        return
      }
      default:
        this.router.navigate(ref, { via: opts.via })
    }
  }


  private windowPanesFor(tabId: string) {
    if (this.focusedSessionWindowTabId === tabId) return this.sessionWindows.panesFor(this.tabs[tabId]?.sessionId)
  }

  toggleDiff(sourceTabId: string, scope: DiffScope = { kind: 'session' }, switchScope = false): void {
    const panes = this.windowPanesFor(sourceTabId)
    if (panes) {
      if (panes.active === 'review' && (!switchScope || panes.review?.scope?.kind === scope.kind)) panes.hidePane()
      else this.showDiff(sourceTabId, scope)
      return
    }
    const current = this.router.companionSurface
    if (current?.name === 'review' && (!switchScope || current.params.scope?.kind === scope.kind)) {
      this.router.close('review')
      return
    }
    if (!checkoutPlace(this.sessionFor(sourceTabId)?.run)?.path) return
    this.showDiff(sourceTabId, scope)
  }

  showDiff(sourceTabId: string, scope: DiffScope = { kind: 'session' }, filePath?: string): void {
    if ((scope.kind === 'turn' || filePath) && this.sessionFor(sourceTabId)?.sessionFolders.some((folder) => folder.state === 'git')) {
      this.showRepositoryDiff(sourceTabId, null, scope, filePath)
      return
    }
    const params: RouteParams['review'] = {
      sourceTabId,
      view: 'diff',
      scope,
    }
    if (filePath) params.filePath = filePath
    const panes = this.windowPanesFor(sourceTabId)
    if (panes) return panes.showDiff(params)
    this.router.navigate({ name: 'review', params })
  }

  showRepositoryDiff(sourceTabId: string, repositoryPath: string | null, scope?: DiffScope, filePath?: string): void {
    const panes = this.windowPanesFor(sourceTabId)
    void import('../../components/diff/lib/repository-diff').then(({ openRepositoryDiff }) =>
      openRepositoryDiff(this, sourceTabId, repositoryPath, scope, filePath, panes))
  }

  openFiles(sourceId: string, folderPath?: string): void {
    const run = this.runFor(sourceId)
    const cwd = folderPath ?? this.environment.environmentFor(run).cwd
    if (!cwd || cwd === '~') return
    const params = { serverId: this.serverIdForRun(run), sessionId: this.sessionFor(sourceId)?.id, cwd }
    const panes = this.windowPanesFor(sourceId)
    if (panes) return panes.showFiles(params)
    this.router.navigate({ name: 'files', params })
  }

  openFileInFiles(file: FilePreviewRequest, sourceId: string, folder?: string): void {
    const run = this.runFor(sourceId)
    const cwd = folder ?? this.environment.environmentFor(run).cwd
    if (!cwd || cwd === '~') return
    const params = { serverId: this.serverIdForRun(run), sessionId: this.sessionFor(sourceId)?.id, cwd, path: file.path, line: file.line }
    const panes = this.windowPanesFor(sourceId)
    if (panes) return panes.showFiles(params)
    this.router.navigate({ name: 'files', params })
  }

  openSubagent(owner: { sessionId: string; serverId?: string }, call: Pick<Message, 'id' | 'toolId'>): void {
    this.router.navigate({
      name: 'subagent',
      params: call.toolId ? { ...owner, toolId: call.toolId } : { ...owner, messageId: call.id },
    })
  }

  openArtifacts(sessionId: string, target: OpenTarget = 'companion'): void {
    this.router.navigate(
      { name: 'artifacts', params: { sessionId, serverId: this.serverIdForSession(sessionId) } },
      { target },
    )
  }

  openApp(serverId: string, slug: string, target: OpenTarget = 'companion', route?: string): void {
    const params: RouteParams['app'] = { slug, serverId }
    if (route) params.route = route
    this.router.navigate({ name: 'app', params }, { target })
  }

  openAppManage(serverId: string, slug: string, section?: AppManageSection, target: OpenTarget = 'companion'): void {
    const params: RouteParams['app'] = { slug, serverId, view: 'manage' }
    if (section) params.section = section
    this.router.navigate({ name: 'app', params }, { target })
  }

  openApps(via: Via = 'click'): void {
    this.showPage({ name: 'folio', params: { tab: 'apps' } }, via, 'workspace')
  }


  enterReview(
    sourceTabId?: string,
    view: ReviewView = 'diff',
  ): void {
    const reviewTabId = sourceTabId ?? this.activeTabId
    if (!reviewTabId) return
    const params: RouteParams['review'] = { sourceTabId: reviewTabId, view }
    this.router.navigate({ name: 'review', params })
  }

  openReviewGuide(
    target: ReviewGuideTarget,
    sourceTabId: string,
    prepared?: { repoRoot: string; key: string; serverId: string },
  ): void {
    if (target.kind === 'pr' && prepared) {
      this.router.navigate({
        name: 'review',
        params: {
          sourceTabId,
          view: 'guide',
          target,
          guideKey: prepared.key,
          cwd: prepared.repoRoot,
          serverId: prepared.serverId,
        },
      })
      reviewGuideStore.markOpened(prepared.serverId, {
        repoRoot: prepared.repoRoot,
        key: prepared.key,
        target,
        headSha: target.headSha,
      })
      requestInputFocus({ tabId: sourceTabId })
      return
    }
    const params: RouteParams['review'] = { sourceTabId, view: 'guide' }
    if (target.kind === 'working-tree') {
      params.scope = { kind: 'working-tree' }
      params.target = target
      params.guideKey = prepared?.key
    }
    this.router.navigate({ name: 'review', params })
    requestInputFocus({ tabId: sourceTabId })
  }

}

export const [getWorkspaceContext, setWorkspaceContext, hasWorkspaceContext] = createAppContext<WorkspaceContext>('workspace')
