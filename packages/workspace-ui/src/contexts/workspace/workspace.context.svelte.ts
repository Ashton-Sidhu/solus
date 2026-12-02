import { dictation } from '../../lib/dictation.svelte'
import { agentForProject, modelProfileForAgent } from '@solus/contracts/provider-instance-models'
import { hosts } from '../hosts/hosts.svelte'
import { SessionQueueController } from './session-queue.store.svelte'
import { createAppContext } from '../app/create-app-context'
import { ToolHistoryStore } from './tool-history.store'
import { CloudTranscriptStore, workspaceCloudTranscriptDeps } from './cloud-transcript.store.svelte'
import { recordHomeOf } from './machine-references'
import { splitHostKey } from '@solus/client-core/host-key'
import { browserStore } from '../browser/browser.store.svelte'
import type { AgentId, PermissionMode, Tab, Prompt, Session, SessionSpec, RunConfig, RunLocation, Attachment, PlanDescriptor, SessionCtx, IpcContext, ModelConfig, RuntimeSessionInfo, GitCheckout, ThreadGoal, ThreadGoalSetRequest, SessionReference, WatchSessionResult } from '@solus/contracts/types'
import { type RepoRef } from '@solus/contracts/providers'
import { type ReviewGuideTarget } from '@solus/contracts/review'
import type { SolusEventMap, Via } from '@solus/contracts/analytics-events'
import type { SurfaceContext } from '../app/surface-context.svelte'
import { findOpenTabForSession, hasSessionStarted } from '../../lib/sessionUtils'
import { uuid } from '@solus/contracts/uuid'
import { resolveArtifactTitle, workPreview } from '@solus/contracts/work-preview'
import { notificationsStore } from '../notifications/notifications.store.svelte'
import { type PlanStore } from '../plans/plan.store.svelte'
import { WorksStore, type WorkListing } from '../works/works.store.svelte'
import { AutomationsStore } from '../automations/automations.store.svelte'
import { automationDraftSessionRequest } from '../automations/automation-draft-session'
import { IssuesStore } from '../tasks/tasks.store.svelte'
import { OutboxStore } from '../outbox/outbox.store.svelte'
import type { PullRequestsContext } from '../prs/pull-requests.context.svelte'
import type { PrReviewTab } from '../prs/pr-view.svelte'
import { projectsStore } from '../projects/projects.store.svelte'
import { workspaceProjectsStore } from '../projects/workspace-projects.store.svelte'
import { serversStore } from '../connections/servers.store.svelte'
import { presenceStore } from '../presence/presence.store.svelte'
import { seatProviderOf, seatsStore } from '../seats/seats.store.svelte'
import { projectOptionsFor, projectScopeOptions, scopeForProject, type LogicalProject, type ProjectPageScope, type ProjectRef } from '../projects/project-catalog'
import type { ListProjectOption } from '../../components/ui/list-page/list-page'
import { offersProjectPanel } from '../../components/project-panel/lib/panel-offer'
import { toasts } from '../../lib/toasts'
import { RouterStore } from './routing/router.store.svelte'
import { activeSurface, type OpenTarget, type PaneId } from './routing/location'
import { CHAT_ROUTE, chatRoute, type AppManageSection, type ReviewView, type RouteParams, type RouteRef, type SettingsTab } from './routing/route-registry'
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
import { readSessionMeta } from '@solus/client-core/session-meta'
import { sessionListStore } from './session-list.store.svelte'
import { RunHostChanges } from './run-host-changes'
import { SessionContinuations } from './session-continuations.store.svelte'
import { hostKey } from '@solus/client-core/host-key'
import { workPolicy } from '../policy/work-policy.svelte'
import { isPristineSplitTab } from '../../lib/split-chat'
import { GoalSync } from './goal-sync'
import { taskRepositoryKey } from '../../lib/task-project'
import { workTitleForMarkdownFile } from '../../components/files/lib/markdown-file'
import type { WorkspaceFileRef } from '../../components/files/lib/save-file-as-work'
import {
  reviewGuideStore,
} from '../../components/review/review-guide.store.svelte'
import { z } from 'zod'
import { checkoutGit, checkoutPlace, chooseStart, fileTasksOn, folderLocation, runDirectoryName, projectHome, projectRoot, runHost, startsWorktree, usedCodebase, checkoutHost } from './run-location'

export interface PullRequestOpenTarget {
  number: number
  title?: string
  /** The original remote link, when this target came from a durable link. */
  url?: string | null
  /** Provider identity carried by PR list records. */
  baseRepo?: RepoRef
  /** Provider identity parsed from a remote link. */
  expectedRepo?: RouteRef<'prReview'>['params']['expectedRepo']
}

const devSessionLogging = Boolean(import.meta.env.DEV)
const outboxTaskPayloadSchema = z.object({ issueId: z.string().optional() })

export interface PersistedSessionDrafts {
  version: 2
  order: string[]
  drafts: Record<string, SessionSpec>
}

function configuredAgent(value: string): AgentId {
  if (value === 'codex' || value === 'opencode' || value === 'replay') return value
  return 'claude-code'
}


function logDevSessionState(eventType: string, session: Session): void {
  if (!devSessionLogging) return
  // Log a shallow summary only — never $state.snapshot(session), which deep-clones
  // every message on each event and dominates the reducer's per-event cost.
  console.debug('[Solus][SessionState]', {
    sessionId: session.agentSessionId,
    provider: session.run.provider,
    status: session.status,
    eventType,
    messageCount: session.messages.length,
  })
}

/** An open project and every path root that belongs to it. */
export type OpenProject = {
  /** Repo root when git, else the working directory. Identifies the project. */
  key: string
  label: string
  roots: string[]
}

export type SessionFields = {
  pendingInput: string | null
}

export interface CreateTabOptions {
  activate?: boolean
  /** Where a draft opens: the leading pane or the companion strip. Defaults
   *  to the focused pane. */
  target?: OpenTarget
  /** Whether selecting this tab should also reveal its conversation. True for
   *  every tab a person asks for; false for the tab seeded at startup. */
  reveal?: boolean
  freshTask?: boolean
  withoutTask?: boolean
  taskId?: string
  workId?: string
  gitContext?: GitCheckout | null
  /** `skip` when the caller resolves the environment itself — a resume reads
   *  identity and registers the checkout on its own path. */
  gitInitialization?: 'blocking' | 'background' | 'skip'
  /** True when the caller reads the directory's commands itself. */
  skipPluginCommands?: boolean
  worktreeRequested?: boolean
  /** The host this tab's session runs on. Must be set here rather than after the
   *  fact: `createTab` resolves the git environment, and a remote working
   *  directory has to be read on the machine that holds it. */
  serverId?: string
  /** The host that owns the session's task, when it differs from `serverId`. */
  taskServerId?: string
  /** The tab or draft the gesture came from. The new run inherits this focused
   *  source, not whichever hidden tab happens to be active. */
  sourceId?: string
  /** The recorded session this tab opens. Its provider and model are the
   *  session's own, so they never come from the source. */
  thread?: SessionThread
  via?: Via
}

export interface ForkTabOptions {
  activate?: boolean
  task?: Session['task']
}

export class WorkspaceContext implements SurfaceContext {
  /** The narrow context a record surface reads is this workspace itself. */
  get workspace(): WorkspaceContext { return this }
  readonly toolHistory = new ToolHistoryStore()
  /** The cloud copy of each session that no host shows (portable-sessions-cloud, Phase 5B). */
  readonly cloudTranscripts = new CloudTranscriptStore(workspaceCloudTranscriptDeps(this))
  readonly presence = presenceStore
  registry: TabRegistry
  readonly controls: SessionControls
  readonly prReview: PrReviewActions
  readonly metadata: SessionMetadata
  readonly opening: SessionOpening
  /** Tab restoration, restored-tab hydration, and reconnect resync. */
  readonly bootstrap: SessionBootstrap
  readonly drafts: SessionDrafts
  readonly dispatch: PromptDispatch
  /** A started session's run host changes between turns (docs/plans/portable-sessions.md §10). */
  readonly runHosts: RunHostChanges
  /** Each session's continuation on another host (docs/plans/continue-on-another-host.md). */
  readonly continuations: SessionContinuations
  lifecycle: WorkspaceLifecycleStore
  pendingInput = $state<string | null>(null)
  eventReducer: SessionEventReducer

  planStore: PlanStore
  worksStore: WorksStore
  automationsStore = new AutomationsStore()
  issuesStore = new IssuesStore()
  /** The outbox courier: drains cross-host writes recorded on any connected
   *  host to the host that owns each resource (ADR-0007). */
  outboxStore = new OutboxStore()
  /** Where the workspace is: which routes are in which panes, plus history.
   *  Global — not per-tab. */
  router = new RouterStore()
  /** The one pane, if any, drawn over the whole window. Geometry rather than
   *  location: it survives navigation inside the pane and clears when the pane
   *  closes. Pane widths are PaneForge's own business — see WorkspaceBody. */
  maximizedPaneId = $state<PaneId | null>(null)
  /** The latest ask to show a section of a tab's project rail. The stored open
   *  flag is not enough: a rail hidden for width opens only when its owner
   *  reveals it, and an open one has to bring the section into view. The rail's
   *  owner (`WorkspaceBody`, or `AsidePaneShell` for the split chat) and the
   *  panel act on each new `seq`. */
  panelSectionReveal = $state<{ tabId: string; section: 'goal' | 'servers'; seq: number } | null>(null)
  ui: WorkspaceUiStore
  readonly queue = new SessionQueueController(this)
  config: SessionConfigController
  onTurnSettled?: (sessionId: string, cwd: string | null) => void
  onTabClosing?: (tabId: string) => void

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
    // Background work captures the person's preferences when it is made (plans/018 §6).
    this.automationsStore.executionPreferences = () => settings.executionPreferences
    this.shell = shell
    this.statusBar = statusBar
    this.agent = agent
    this.planStore = planStore
    this.environment = environment
    this.environment.bindWorkspace(this)
    this.worksStore = new WorksStore()
    // Closing a page with no tab open lands on the composer, not on an empty
    // pool. The router asks only when the leading pane is the one closing.
    this.router.leadingHome = () => leadingHomeRoute({
      hasTabs: this.hasOpenTabs(),
      leadingBase: this.router.destination,
      drafts: this.drafts.sessionDrafts,
      composingDraftIds: this.drafts.composingDraftIds,
      createDraft: () => this.drafts.createSessionDraft({}),
    })
    // The pool's conversation owns the strip beside it, so switching tabs
    // switches strips (docs/plans/companion-surfaces.md).
    this.router.poolDestinationKey = () => {
      const sessionId = this.tabs[this.activeTabId]?.sessionId
      return sessionId ? `session:${sessionId}` : null
    }
    this.router.onLocationChanged = () => this.loadShownConversations()
    // Settings hands its pane back to what it covered, unless that tab closed
    // or that draft was sent while it was open.
    this.router.canReturnTo = (ref) => canReturnToRoute(ref, {
      hasTabs: this.hasOpenTabs(),
      hasTabForSession: (sessionId) => !!this.tabIdForSession(sessionId),
      drafts: this.drafts.sessionDrafts,
      composingDraftIds: this.drafts.composingDraftIds,
    })
    // The courier stays domain-blind; each domain contributes only the answer
    // to "which connected host owns this resource id".
    this.outboxStore.registerOwnerResolver('tasks', (taskId) => this.issuesStore.get(taskId).ownerHost())
    // A dispatched session's works ops carry their task's id — the work row may
    // not exist on any host yet (a create in flight), so the task locates the
    // owner.
    this.outboxStore.registerOwnerResolver('works', (_workId, ops) => {
      const taskId = ops
        .flatMap((op) => {
          const parsed = outboxTaskPayloadSchema.safeParse(op.payload)
          return parsed.success && parsed.data.issueId ? [parsed.data.issueId] : []
        })
        .at(0)
      return taskId ? this.issuesStore.get(taskId).ownerHost() : Promise.resolve(undefined)
    })
    // A goal belongs to a thread, so GoalSync names sessions. The RPC surface
    // and IPC context are still reached through a tab — they describe where the
    // work runs — so the resolver supplies one.
    this.goalSync = new GoalSync({
      sessionById: (sessionId) => this.sessions.byId[sessionId],
      apiForSession: (sessionId) => this.apiForSession(sessionId),
      ctxForSession: (sessionId) => this.ctxFor(this.tabIdForSession(sessionId) ?? ''),
    })
    this.config = new SessionConfigController({
      settings: this.settings,
      providerMetadataFor: (provider, run) => {
        // With no run, the last project stands in. A new chat has a host and no folder.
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
      isSessionVisible: (sessionId) => this.isSessionVisible(sessionId),
      publishSessionViewed: (sessionId) => this.metadata.publishSessionViewed(sessionId),
      addChangedFilesFromMessage: (sessionId, message) => this.lifecycle.addChangedFilesFromMessage(sessionId, message),
      refreshTurnSnapshots: (sessionId) => { void this.lifecycle.refreshTurnSnapshots(sessionId) },
      setGitStatus: (serverId, cwd, status) => this.environment.set(serverId, cwd, status),
      onWorktreeSetupDone: (sessionId) => { void this.opening.settleStandIn(sessionId) },
      onSessionCodebase: (sessionId) => {
        const active = this.activeSession
        if (active?.id === sessionId) this.rememberLastProject(active.run)
      },
      playNotificationIfHidden: (sessionId, trigger) => {
        void notificationsStore.playSound(sessionId, this.sessions.byId[sessionId]?.agentSessionId ?? null, trigger)
      },
      closePlanModal: () => this.closePlanModal(),
      onTurnSettled: (sessionId, cwd) => this.onTurnSettled?.(sessionId, cwd),
      // These surfaces are still addressed by tab — the goal pane is a route
      // carrying one, and metadata generation reads a tab's IPC context. The
      // reducer no longer knows that: it names the session, and the resolver
      // turns that into the tab showing it.
      onGoalDefined: (sessionId) => {
        const tabId = this.tabIdForSession(sessionId)
        if (tabId) this.revealGoal(tabId)
      },
      applyGoalUpdated: (sessionId, goal) => this.goalSync.applyUpdated(sessionId, goal),
      applyGoalCleared: (sessionId, threadId) => this.goalSync.applyCleared(sessionId, threadId),
      onSessionInitialized: (sessionId) => {
        const tabId = this.tabIdForSession(sessionId)
        if (!tabId) return
        void this.metadata.definePendingGoal(tabId)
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
    // An organization switch re-reads the record stores that cache by the
    // workspace service connection (organization-scope §7); the tasks store
    // follows the new connection on its own, and the window filter hides the
    // rest.
    serversStore.onOrganizationChange(() => {
      void this.worksStore.loadAll()
      void this.automationsStore.loadAll()
    })

    // Start with no tabs — first tab is auto-created on prompt submission or snapshot hydration
    this.registry.tabs = {}
    this.registry.tabOrder = []
    this.registry.activeTabId = ''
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
  /**
   * The tab a pane's chat is rendered in — the session→tab hop, and the only
   * place it happens. A pinned chat names its session and resolves through the
   * registry's index; the leading pane names none, because it renders whichever
   * conversation the pool is on, so it answers with the active tab.
   */
  chatTabIn(paneId: PaneId): string | null {
    if (!this.router.showsChat(paneId)) return null
    const sessionId = this.router.chatSessionIn(paneId)
    if (!sessionId) {
      return paneId === this.router.leadingPane.id ? this.activeTabId || null : null
    }
    return this.tabIdForSession(sessionId) ?? null
  }

  get focusedChatTabId(): string | null {
    return this.chatTabIn(this.router.focusedPaneId)
  }

  /** The tab *or draft* the focused pane composes into. `focusedChatTabId`
   *  answers only once a conversation has started, but a draft owns a run too,
   *  so a command that changes where work happens resolves its source here. */
  get focusedSourceId(): string | null {
    const ref = activeSurface(this.router.focused)
    if (ref?.name === 'draft') return ref.params.draftId
    return this.focusedChatTabId
  }

  /** Sidebar lifecycle decides whether a mounted conversation is current work.
   * Before that lifecycle has loaded, every mounted tab remains open. */
  private tabCountsTowardOpenState: (tabId: string) => boolean = () => true

  setOpenTabPredicate(predicate: (tabId: string) => boolean): void {
    this.tabCountsTowardOpenState = predicate
  }

  hasOpenTabs(): boolean {
    return this.tabOrder.some(
      (tabId) => !!this.tabs[tabId] && this.tabCountsTowardOpenState(tabId),
    )
  }

  /** The tab of the chat surface the companion pane shows, if any. */
  get chatSurfaceTabId(): string | null {
    const companion = this.router.companionPane
    return companion ? this.chatTabIn(companion.id) : null
  }
  get activeInput(): Prompt { return this.registry.activeInput }
  set activeInput(value: Prompt) { this.registry.activeInput = value }
  /** The page scope, its key kept in step with its checkout: a folder picked
   *  before its host named the repository is found again under the repository
   *  once it does. */
  get projectPageScope(): ProjectPageScope {
    const scope = this.ui.projectPageScope
    if (scope.kind !== 'project' || !scope.checkout) return scope
    const key = projectsStore.projectKeyFor(scope.checkout.serverId, scope.checkout.projectRoot)
    return key === scope.key ? scope : { ...scope, key }
  }

  setProjectPageScope(scope: ProjectPageScope): void {
    this.ui.projectPageScope = scope
  }

  readonly logicalProjects: LogicalProject[] = $derived.by(() =>
    projectsStore.logicalProjects(workspaceProjectsStore.projectsFor(serversStore.activeCloudServerId)),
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

  /** A project chosen while a project page is visible scopes that page rather
   * than opening a composer behind it. */
  scopeOpenProjectPage(project: ProjectRef): void {
    this.setProjectPageScope({
      kind: 'project',
      key: projectsStore.projectKeyFor(project.serverId, project.projectRoot),
      checkout: project,
    })
  }

  /** Scope the project pages to the project the input bar is in — the
   *  "Current project" choice. The page scope never follows the tab in focus
   *  by itself (docs/plans/project-model.md §5); this is the one explicit way
   *  to ask for it. False when the input bar names no project. */
  scopePageToCurrentProject(): boolean {
    const project = this.currentProject
    if (!project) return false
    this.scopeOpenProjectPage(project)
    return true
  }

  /** The project the input bar is in, keyed as a page scope keys it, so a
   *  project selector can mark that row; null when the input bar names none. */
  get currentProjectKey(): string | null {
    const project = this.currentProject
    return project ? projectsStore.projectKeyFor(project.serverId, project.projectRoot) : null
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
    const repositoryKey = projectsStore.repositoryKeyFor(place.serverId, directory)
    return workspaceProjectsStore.projectFor(serversStore.activeCloudServerId, repositoryKey)?.defaultBranch ?? null
  }

  get activeCheckout(): ProjectRef | null {
    const run = this.activeRun ?? this.defaultRunConfig
    const place = checkoutPlace(run)
    if (!place) return null
    const directory = checkoutGit(run)?.repoRoot ?? place.path
    if (!directory || directory === '~') return null
    return { serverId: place.serverId, projectRoot: worktreeProjectRoot(directory) }
  }

  /** The folder of a GitHub issue's repository on the host that reads the
   *  task, for a call that names a working directory. A task belongs to no
   *  project, so null when the task names no repository or that host holds no
   *  checkout of it. */
  projectRootOfTask(taskId: string): string | null {
    const task = this.issuesStore.get(taskId)
    const repositoryKey = taskRepositoryKey(task)
    if (!repositoryKey || !task.serverId) return null
    return projectsStore.checkoutsOf(repositoryKey)
      .find((checkout) => checkout.serverId === task.serverId)?.projectRoot ?? null
  }

  /** The input bar's project folder, on the input bar's host: the folder a
   *  task editor's @-file menu reads. Tasks themselves belong to no project. */
  get tasksProjectCwd(): string | null {
    return this.activeCheckout?.projectRoot ?? null
  }

  private defaultModelConfigFor(agentId: AgentId): ModelConfig {
    return this.config.defaultModelConfigFor(agentId)
  }

  /** Resolve a tab id to its tab + session, or null if either is missing — the
   *  shared adapter for grouping helpers so the strip and keyboard nav agree. */
  resolveTab(tabId: string): { sess: Session; tab: Tab } | null {
    return this.registry.resolveTab(tabId)
  }

  /** A restored tab loads its transcript when its conversation is shown — in
   *  the leading pane or as a chat surface — not when it becomes active: a
   *  surface shows a tab that is not active, and a page can cover one that is.
   *  A tab already loaded is left as it is. */
  loadShownConversations(): void {
    if (this.showsConversation && this.activeTabId) this.bootstrap.prioritizeTabHydration(this.activeTabId)
    const surfaceTabId = this.chatSurfaceTabId
    if (surfaceTabId) this.bootstrap.prioritizeTabHydration(surfaceTabId)
  }

  setActiveTab(tabId: string): void {
    this.registry.setActiveTab(tabId)
    const run = this.sessionFor(tabId)?.run
    if (run) this.rememberLastProject(run)
    // The conversation owns the strip beside it: a review of the session left
    // behind goes with that session's strip.
    this.router.syncDestination()
  }

  /** Visibility can change without selecting a tab: window focus, closing a
   *  page, and restoring a companion pane all reveal chats. */
  trackVisibleConversations(): void {
    $effect(() => {
      const heldUnread = this.metadata.heldUnreadSessionIds
      // A mark-unread holds only while its session stays on screen: leaving
      // lets this effect read it on the way back.
      for (const sessionId of heldUnread) {
        if (!this.isSessionVisible(sessionId)) heldUnread.delete(sessionId)
      }
      for (const tabId of this.tabOrder) {
        const tab = this.tabs[tabId]
        if (tab?.hasUnread && this.isSessionVisible(tab.sessionId) && !heldUnread.has(tab.sessionId)) {
          tab.hasUnread = false
          // Seeing it here is what "read" means, so the host hears about it and
          // every other device clears the same session.
          this.metadata.publishSessionViewed(tab.sessionId)
        }
      }
    })
  }

  /** Whether a page can open beside the conversation at all: the desktop and
   *  the wide web layout have companion panes, the phone has one pane. */
  get hasCompanionPanes(): boolean {
    return this.shell.hasCompanionPanes
  }

  /** Is this conversation on screen anywhere? A session may be watched by
   *  several tabs; any one of them being on screen makes it visible. */
  private isSessionVisible(sessionId: string): boolean {
    if (!this.shell.visible) return false
    const hasCompanionPanes = this.shell.hasCompanionPanes
    // A chat pinned in a companion pane is on screen too — but only in
    // wide layouts, where companion panes actually render.
    const companion = this.router.companionPane
    if (hasCompanionPanes && companion && this.router.chatSessionIn(companion.id) === sessionId) {
      return true
    }
    return this.tabs[this.activeTabId]?.sessionId === sessionId
      && this.showsConversation
  }

  isSessionVisibleOnHost(serverId: string, sessionId: string): boolean {
    if (!this.shell.visible) return false
    const tabId = findOpenTabForSession(
      sessionId,
      this.tabs,
      this.sessions.byId,
      this.tabOrder,
      undefined,
      serverId,
    )
    if (!tabId) return false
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

  /** Whether the conversation pool is what the leading pane is showing. A page,
   *  an artifact or a draft sitting in it means the active tab exists but is
   *  not on screen — so selecting that tab still has somewhere to go. */
  get showsConversation(): boolean {
    return this.router.destination.name === 'chat'
  }

  /** The tab whose conversation is on screen, for surfaces that mark the current
   *  session. The leading pane wins when it shows a conversation; otherwise a
   *  companion pane showing one does — so a session split alongside a draft still
   *  reads as active. Empty when neither pane shows a session (a draft, page or
   *  artifact in the lead with nothing split beside it), so the sidebar
   *  highlights nothing rather than the tab you left behind. */
  get onScreenTabId(): string {
    if (this.showsConversation) return this.activeTabId
    return this.chatSurfaceTabId ?? ''
  }

  /** Leave whatever page or draft the leading pane shows — what selecting
   *  another tab or creating one does, so the conversation is what you see. Its
   *  strip comes with it. */
  revealConversation(): void {
    const destination = this.router.destination
    if (destination.name !== 'chat' && destination.name !== 'draft') this.router.close(destination.name)
    this.drafts.leaveDraftInLead()
    this.planStore.dismissPreview()
  }

  lastActiveTabForBranch(branchKey: string): string | null {
    return this.registry.lastActiveTabForBranch(branchKey)
  }

  /** Returns the Session for a given tab, or undefined. */
  sessionFor(tabId: string): Session | undefined {
    return this.registry.sessionFor(tabId)
  }

  /**
   * Where a session is showing. A surface that composes for a *session* — the
   * input bar — names the session and looks its tab up here, rather than being
   * handed a tab it may not have: a draft has none, and a session watched in a
   * split chat has two. `dockedTabId` is the one the caller is docked beside,
   * so view-routed events (quote insertion, file preview) land in the pane the
   * user is actually looking at instead of the first tab that matches.
   */
  tabIdForSession(sessionId: string, dockedTabId?: string): string | undefined {
    if (dockedTabId && this.tabs[dockedTabId]?.sessionId === sessionId) return dockedTabId
    return this.registry.tabIdsBySession.get(sessionId)?.[0]
  }

  /** Every tab watching a session, in strip order. Empty is a normal answer: a
   *  session that has not been opened, or was closed while still running. */
  tabIdsForSession(sessionId: string): string[] {
    return this.registry.tabIdsBySession.get(sessionId) ?? []
  }

  /** Where a *provider's* session is showing. A work item, a task link and a
   *  resume all name an agent session id; a fork inherits its source's, so this
   *  finds the branch too. The host is part of the question — a dispatched
   *  session's clone shares the provider id — so a caller without one gets no
   *  match rather than another host's conversation. */
  /** The tab showing a session on one host (docs/plans/session-identity.md). */
  tabIdForHostSession(sessionId: string, serverId: string | undefined): string | undefined {
    if (!serverId) return undefined
    return this.registry.tabIdsByHostSession.get(hostKey(serverId, sessionId))?.[0]
  }

  /**
   * The run a surface is scoped to, named by whichever thing owns it: a started
   * conversation's tab, or a draft that has yet to become one. Every surface
   * that describes *where work happens* — the project rail, its Git actions, a
   * file tree — resolves through this and so needs to know neither which of the
   * two it was handed nor how to reach a run from it.
   */
  runFor(sourceId: string): RunConfig | undefined {
    return this.sessionFor(sourceId)?.run ?? this.drafts.sessionDrafts.get(sourceId)?.run
  }

  /** The run a new session inherits from `sourceId`. A draft gives its run as
   *  it is. A session gives what it used: its codebase, or its project with no
   *  codebase (`usedCodebase`). */
  inheritedRunFor(sourceId: string): RunConfig | undefined {
    const session = this.sessionFor(sourceId)
    if (!session) return this.drafts.sessionDrafts.get(sourceId)?.run
    return { ...session.run, location: usedCodebase(session.run.location) }
  }

  /** Point a source's run at a new location, through whichever owns it: a
   *  draft moves itself, which reads its new checkout; a tab's session takes
   *  the location as written (docs/plans/run-location.md §10). */
  moveRun(sourceId: string, next: RunLocation): void {
    const session = this.sessionFor(sourceId)
    if (session) session.run.location = next
    else this.drafts.sessionDrafts.get(sourceId)?.moveTo(next)
  }

  /** The host for deliberately session-less operations: the Run on host, and
   *  the window's own host only when there is none. */
  private defaultServerId(): string {
    const serverId = serverConnections.runOnHostId() ?? serverConnections.defaultServerId()
    if (!serverId) throw new Error('Primary Solus connection has not been registered')
    return serverId
  }

  private defaultHostApi(): HostApi {
    return serverConnections.apiFor(this.defaultServerId())
  }

  /** Resolve the RPC surface that owns a run — the machine it runs on. With no
   *  run, the default run's: its directory names a folder on that host only. */
  apiForRun(run: RunConfig = this.defaultRunConfig): HostApi {
    const resolvedId = serverConnections.resolveId(runHost(run))
    const api = serverConnections.apiFor(resolvedId)
    serverConnections.retain(resolvedId)
    return api
  }

  /** Resolve the RPC surface that owns this tab's — or draft's — session. */
  apiFor(sourceId: string): HostApi {
    return this.apiForRun(this.runFor(sourceId))
  }

  /** The same surface, for callers holding only the session's own id. A
   *  session whose machine is gone is read from its record home. */
  apiForSession(sessionId: string): HostApi {
    const session = this.sessions.byId[sessionId]
    if (!session) return this.defaultHostApi()
    const recordHome = serverConnections.presenceOf(runHost(session.run)) === 'gone' ? recordHomeOf(session) : null
    return recordHome ? serverConnections.apiFor(recordHome) : this.apiForRun(session.run)
  }

  /** Resolve a host from a stateful IPC context, or choose the new-work
   *  default host for a deliberately session-less operation. */
  apiForContext(ctx: IpcContext): HostApi {
    return ctx.session.sessionId
      ? this.apiForSession(ctx.session.sessionId)
      : this.defaultHostApi()
  }

  /** The id half of `apiForRun`, for callers that need to name the host rather
   *  than talk to it. Resolved from the run, never from the API object: an id
   *  is a stable name, whereas recovering one by matching an API's identity
   *  holds only while that exact object is the registry's current connection.
   *  Answers only — the retain/bind side effects belong to `apiForRun`. */
  serverIdForRun(run: RunConfig = this.defaultRunConfig): string {
    return serverConnections.resolveId(runHost(run))
  }

  /** The host that owns this tab's — or draft's — session. */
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

  /**
   * The host a context reads from, or null while this client has no host: a
   * new Solus Cloud account on the web starts with none. A surface that only
   * shows host state reads this, so it renders with no host instead of throwing.
   */
  serverIdForContextOrNull(ctx: IpcContext): string | null {
    if (ctx.session.sessionId) return this.serverIdForSession(ctx.session.sessionId)
    return serverConnections.runOnHostId() ?? serverConnections.defaultServerId()
  }

  get activeTab(): Tab | undefined {
    return this.registry.activeTab
  }

  /** The composer the input bar reads/writes: the active tab's, or the tab-less one. */
  get currentInput(): Prompt {
    return this.registry.currentInput
  }

  /** The unsent message for a tab's conversation. Two tabs on one session get
   *  the same object, so what you type in either is what the other shows. A
   *  draft id names the draft's own prompt. */
  inputFor(sourceId: string): Prompt {
    return this.sessionFor(sourceId)?.prompt
      ?? this.drafts.sessionDrafts.get(sourceId)?.prompt
      ?? this.currentInput
  }

  /** The prompt owned by the leading pane's composer. A browser surface sits
   *  beside that pane, so annotations must follow its draft even when the tab
   *  strip still names an older session. */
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

  /** The run backing the leading pane — a started session's, or a draft's when
   *  the pane is composing one. This is the run the input header names, so a
   *  surface that must agree with it (the session picker's project scope) reads
   *  it here rather than off the active tab, which a draft has none of. */
  get activeRun(): RunConfig | undefined {
    const ref = this.router.destination
    if (ref.name === 'draft') {
      const draft = this.drafts.sessionDrafts.get(ref.params.draftId)
      if (draft) return draft.run
    }
    return this.activeSession?.run
  }

  /** The open projects, each with the path roots that belong to it — repo root,
   *  worktree path, and working directory — so an item created in any
   *  branch/worktree/subfolder of an open repo still attributes to its project.
   *  Mirrors how the sidebar groups sessions into projects. */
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

  /** Path roots used to scope plans/works to the open projects. */
  get openProjectScopeRoots(): string[] {
    return [...new Set(this.openProjects.flatMap((project) => project.roots))]
  }

  addTabToOrder(tabId: string): void {
    this.registry.addTabToOrder(tabId)
  }

  pruneTabOrder(): void {
    this.registry.pruneTabOrder()
  }

  /** Snapshot the active tab as a SessionCtx payload. */
  get tabCtx(): SessionCtx {
    return this.ipcContextBuilder.sessionCtx(this.activeTabId)
  }

  /** Full IpcContext for the active tab — passed into every stateful IPC call. */
  get ctx(): IpcContext {
    return this.ipcContextBuilder.forTab(this.activeTabId)
  }

  /** IpcContext for a specific tab (used when a non-active tab must drive a call). */
  ctxFor(tabId: string): IpcContext {
    return this.ipcContextBuilder.forTab(tabId)
  }

  /** IpcContext scoped to a bare directory — no session or tab coupling. */
  ctxForDirectory(workingDirectory: string): IpcContext {
    return this.ipcContextBuilder.forDirectory(this.activeTabId, workingDirectory)
  }

  /** Context naming only a session's Solus id; the host resolves the rest. */
  ctxForSessionRecord(sessionId: string): IpcContext {
    return this.ipcContextBuilder.forSessionRecord(sessionId)
  }

  /** Context scoped to an environment checkout, independent of chat-tab existence. */
  ctxForEnvironment(workingDirectory: string | null, gitContext: GitCheckout | null, tabId = ''): IpcContext {
    return this.ipcContextBuilder.forEnvironment(tabId, workingDirectory, gitContext)
  }

  update(patch: Partial<SessionFields>): void {
    if (patch.pendingInput !== undefined) this.pendingInput = patch.pendingInput
  }

  // ─── Static info ───

  async switchToBranch(branch: string, sourceId?: string, via: Via = 'click', options?: { create?: boolean }): Promise<boolean> {
    const switched = await this.config.switchToBranch(branch, sourceId, options)
    if (switched) track('branch_switched', { via })
    return switched
  }

  /**
   * Give a tab's session the id of the saved session it opens. A new tab mints
   * its own id; a saved session already has one (docs/plans/session-identity.md).
   *
   * Safe precisely because it runs before anything is published under the local
   * id — the session is empty, unbound, and not yet streaming.
   */
  adoptSessionId(tabId: string, sessionId: string): void {
    const tab = this.tabs[tabId]
    if (!tab) return
    if (this.sessions.rekey(tab.sessionId, sessionId)) tab.sessionId = sessionId
  }

  /** Land what the host answered about a session's live runtime when the tab's
   *  watch asked to attach: the run config, status, and queue. `undefined` means
   *  the watch did not ask, so nothing here changes. */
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
      // Background tasks live in the run's query, so with no run none are left.
      if (session.status === 'background') session.status = 'idle'
      session.backgroundWorkRunning = false
      session.backgroundTasks = undefined
      // No run is alive on the host, so no blocking request it asked can be answered.
      for (const request of session.permissionQueue) request.expired ??= 'run_ended'
      for (const request of session.questionQueue) {
        if (request.responseMode !== 'message') request.expired ??= 'run_ended'
      }
    }
    void this.refreshThreadGoal(session.id)
  }

  /**
   * The state that a watch reply carries: the open questions, the folders, the
   * codebase, and the continuation. A reply is never held or dropped as the replayed events of an
   * opening watch can be, so this state cannot be lost. Later changes come as events.
   */
  applyWatchReply(session: Session, watched: Pick<WatchSessionResult, 'pendingQuestions' | 'sessionFolders' | 'codebase' | 'continuation'>): void {
    for (const question of watched.pendingQuestions ?? []) {
      if (!session.questionQueue.some((current) => current.questionId === question.questionId)) {
        session.questionQueue.push(question)
      }
    }
    if (watched.sessionFolders) session.sessionFolders = watched.sessionFolders
    if (watched.codebase) this.eventReducer.applySessionCodebase(session, watched.codebase.codebaseId)
    this.continuations.applyWatchReply(session, watched.continuation)
  }

  async refreshThreadGoal(sessionId: string): Promise<void> {
    await this.goalSync.refresh(sessionId)
  }

  setThreadGoal(sessionId: string, update: Omit<ThreadGoalSetRequest, 'threadId'>): Promise<ThreadGoal> {
    return this.goalSync.set(sessionId, update)
  }

  createThreadGoal(sessionId: string, objective: string): Promise<ThreadGoal> {
    return this.goalSync.create(sessionId, objective)
  }

  clearThreadGoal(sessionId: string): Promise<void> {
    return this.goalSync.clear(sessionId)
  }

  /** Whether this client shows a project panel for a tab or draft: it has one,
   *  and the folder of the run is a Git repository or the session has a goal
   *  (`offersProjectPanel`). */
  offersProjectPanel(sourceId: string): boolean {
    return this.shell.hasProjectPanel
      && offersProjectPanel(this.environment.environmentFor(this.runFor(sourceId)), this.sessionFor(sourceId)?.goal)
  }

  /** Show the goal wherever this client keeps it. The wide layout has a project
   *  panel section, so it opens that panel and expands the section. The mobile
   *  layout has no project panel, so the goal takes the secondary pane. */
  revealGoal(tabId: string): void {
    const sessionId = this.tabs[tabId]?.sessionId
    if (!this.shell.hasProjectPanel) {
      if (!sessionId) return
      this.router.navigate({ name: 'goal', params: { sessionId, serverId: runHost(this.sessions.byId[sessionId]?.run) } })
      return
    }
    this.expandPanelSection(tabId, 'goal')
  }

  /** Show the servers the conversation's background row names: open the project
   *  panel and expand its Running servers section. A session without the panel
   *  has nothing to open. */
  revealRunningServers(tabId: string): void {
    if (this.offersProjectPanel(tabId)) this.expandPanelSection(tabId, 'servers')
  }

  private expandPanelSection(tabId: string, section: 'goal' | 'servers'): void {
    const isSplit = tabId === this.chatSurfaceTabId
    const collapsed = isSplit ? this.settings.splitProjectPanelCollapsed : this.settings.projectPanelCollapsed
    collapsed[section] = false
    this.settings.setLayout(isSplit ? 'splitProjectPanelOpen' : 'projectPanelOpen', true)
    this.settings.setLayout(isSplit ? 'splitProjectPanelCollapsed' : 'projectPanelCollapsed', collapsed)
    this.panelSectionReveal = { tabId, section, seq: (this.panelSectionReveal?.seq ?? 0) + 1 }
  }


  // ─── Tab management ───

  async createTab(cwd?: string, options: CreateTabOptions = {}): Promise<string> {
    const sourceId = options.sourceId ?? this.focusedSourceId ?? this.activeTabId
    const run = resolveNewRunConfig(this.defaultRunConfig, this.inheritedRunFor(sourceId), {
      freshTask: options.freshTask,
      workingDirectory: cwd,
      gitContext: options.gitContext,
      serverId: options.serverId,
    }, this.settings.modelOptionsByProvider)
    if (options.thread) Object.assign(run, this.config.threadRunFor(options.thread, run))
    // Isolation belongs to one piece of work, so a fresh tab only branches a
    // worktree when the gesture that opened it asked for one.
    const worktreeRequested = options.worktreeRequested ?? false
    // A tab is renderer-local now — the host only ever hears about the session,
    // and only once one is watched.
    if (worktreeRequested) run.location = chooseStart(run.location, { kind: 'new-worktree' })
    const session = makeSession(this.settings, {
      run,
      pluginCommands: this.pluginCommands,
      task: options.taskId ? { kind: 'existing', issueId: options.taskId } : { kind: 'none' },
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
    if (options.activate !== false) requestInputFocus()
    return tabId
  }

  /** The task the source belongs to — the anchor a new draft files under. */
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

  /** The host new sessions land on when nothing else names one. */
  get fallbackServerId(): string {
    return serverConnections.runOnHostId()
      ?? serverConnections.defaultServerId()
      ?? LOCAL_SERVER_ID
  }

  /**
   * Bring a session into being from a spec, and mount a tab showing it. The
   * only path from "what the user composed" to "a session exists" — every entry
   * point resolves a spec and arrives here, so there is one answer to what a new
   * session inherits and one place that answers it.
   */
  createSession(spec: SessionSpec, options: CreateTabOptions = {}, sessionId?: string): string {
    const session = makeSession(this.settings, {
      id: sessionId,
      // The composer's resolved target becomes the session's live one. Copied
      // rather than aliased: the composer may be reused, and a session's run
      // config is thereafter its own to change.
      run: { ...spec.run },
      pluginCommands: this.pluginCommands,
      task: spec.task,
      boundWorkId: spec.boundWorkId,
      prReview: spec.prReview ?? null,
      // The draft's prompt becomes the session's, same object: what the composer
      // is about to clear is what the send just read.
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

  /** The one write to `lastProject`: the project or the codebase of the active
   *  session, kept when it becomes active and when the host gives it a codebase. */
  private rememberLastProject(run: RunConfig): void {
    const next = startProjectOf(run)
    if (!next) return
    const last = this.settings.lastProject
    if (
      last?.serverId === next.serverId &&
      last.directory === next.directory &&
      last.codebaseId === next.codebaseId &&
      last.noCodebase === next.noCodebase
    ) return
    this.settings.setLayout('lastProject', next)
  }

  /** Where a session starts when nothing is carried over: the app's own saved
   *  preferences, as the same `RunConfig` a session and a draft both hold. Its
   *  project is `defaultStartProject`; its checkout is unresolved until the
   *  run's own Git refresh answers. */
  get defaultRunConfig(): RunConfig {
    const defaults = this.config.globalDefaults
    const project = defaultStartProject(
      this.settings.lastProject,
      // A remembered host that is gone is down too.
      (serverId) => {
        const { readiness } = serversStore.readinessFor(serverId)
        return readiness !== 'ready' && !isWaitingForHost(readiness)
      },
      { serverId: this.fallbackServerId, directory: NEW_CHAT_DIRECTORY },
    )
    return {
      location: folderLocation({ serverId: project.serverId, path: project.directory }, { codebaseId: project.codebaseId, noCodebase: project.noCodebase }),
      modelConfig: defaults.modelConfig,
      // New work takes the window's organization; the policy on its host lowers the default (plans/030 §7).
      permissionMode: workPolicy(project.serverId).defaultMode(defaults.permissionMode),
      provider: configuredAgent(this.settings.activeAgent),
      sessionSkills: [],
    }
  }

  /** Every run nothing has happened in yet: the tabs that have not started, and
   *  the drafts, which by definition never have. */
  unstartedRuns(): RunConfig[] {
    return this.unstartedSourceIds().flatMap((sourceId) => this.runFor(sourceId) ?? [])
  }

  /** The tabs nothing has happened in yet, and every draft. */
  unstartedSourceIds(): string[] {
    const sourceIds = this.tabOrder.filter((tabId) => {
      const session = this.sessionFor(tabId)
      return session && !hasSessionStarted(session)
    })
    sourceIds.push(...this.drafts.sessionDrafts.keys())
    return sourceIds
  }

  /** Author an automation in a low-reasoning session with no tab routing state. */
  async createAutomationDraftSession(
    prompt: string,
    cwd: string,
    serverId?: string,
  ): Promise<string> {
    const provider = configuredAgent(this.settings.activeAgent)
    const modelConfig = this.defaultModelConfigFor(provider)
    const api = serverId
      ? serverConnections.apiFor(serverId)
      : this.defaultHostApi()
    const request = automationDraftSessionRequest(prompt, cwd, provider, modelConfig)
    const { agentSessionId } = await api.createHeadlessSession(request)
    return agentSessionId
  }

  selectTab(tabId: string, via: Via = 'click'): void {
    // Selecting is the user's explicit request to see this transcript, so it
    // retries a failed load. Showing it is what loads it the first time
    // (`loadShownConversations`), but a conversation already on screen changes
    // no location, so only the click can try again.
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
    const tab = this.tabs[tabId]
    const session = this.sessionFor(tabId)
    const previousTabId = this.activeTabId
    // The two paths below clear the flag themselves, which the visibility
    // effect cannot see, so opening an unread tab tells the host here.
    if (tab?.hasUnread) this.metadata.publishSessionViewed(tab.sessionId)
    if (tabId === this.activeTabId) {
      // If a page covers the active conversation, selecting its tab reveals the
      // conversation again. Otherwise it is a no-op apart from read state.
      if (!this.showsConversation) this.revealConversation()
      if (tab) tab.hasUnread = false
    } else {
      this.setActiveTab(tabId)
      this.revealConversation()
      if (tab) {
        tab.hasUnread = false
      }
      if (session) {
        logDevSessionState(`tab-switch:${previousTabId}->${tabId}`, session)
      }
    }
    if (session?.run.provider && this.settings.activeAgent !== session.run.provider) {
      this.config.followActiveSessionAgent(session.run.provider)
    }
    if (session) void this.lifecycle.refreshPluginCommands(checkoutPlace(session.run)?.path ?? null, tabId, { onlyIfStale: true })
    track('tab_selected', { via })
  }

  /**
   * Open a tab's conversation as a surface beside the leading one. Opening the
   * active tab this way first activates its nearest neighbour (or a fresh draft
   * when it's the only one) so the same chat isn't rendered twice — the pool
   * and the surface are separate ConversationView instances.
   */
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
    tab.hasUnread = false
    this.openChatSurface(tab.sessionId, opts)
    track('tab_split_opened', {})
    if (!opts.background) requestInputFocus({ tabId })
  }

  /** Open sessions dropped beside the destination, each as a chat surface in
   *  the strip; the last one takes the active surface. A session with no tab
   *  here resumes in the background first. Answers how many opened. */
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

  /** Open a conversation as a surface in the strip. It is addressed by
   *  session; which tab renders it is resolved on the way out. The companion
   *  pane is already the narrow half, so it starts without its project rail —
   *  the user opens it deliberately from there. */
  openChatSurface(sessionId: string, opts: { background?: boolean } = {}): void {
    // The route is persisted and restored: it must name the session's host or
    // a restore resolves the bare id against whichever host answers first.
    this.router.navigate(
      chatRoute(sessionId, runHost(this.sessions.byId[sessionId]?.run)),
      { target: 'companion', background: opts.background },
    )
    if (this.settings.splitProjectPanelOpen) this.settings.setLayout('splitProjectPanelOpen', false)
  }

  /** The tab keys act on the pane with focus: in the companion pane they move
   *  between its surfaces. Answers whether they did. */
  moveBetweenSurfaces(delta: 1 | -1): boolean {
    const companion = this.router.companionPane
    if (!companion || this.router.focusedPaneId !== companion.id) return false
    this.router.activateAdjacentSurface(delta)
    return true
  }

  /** The close-tab key in the companion pane closes its active surface.
   *  Answers whether it did. */
  closeFocusedSurface(): boolean {
    const companion = this.router.companionPane
    if (!companion || this.router.focusedPaneId !== companion.id) return false
    this.router.closeSurface(companion.activeSurfaceIndex)
    requestInputFocus()
    return true
  }

  /** Make the chat surface on screen the leading conversation. */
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
    surfaceTab.hasUnread = false
    if (surfaceSession.run.provider && this.settings.activeAgent !== surfaceSession.run.provider) {
      this.config.followActiveSessionAgent(surfaceSession.run.provider)
    }
    requestInputFocus({ tabId: surfaceTabId })
  }

  /** Close the chat surface on screen, discarding only a never-used tab that
   *  was made for it. A used conversation keeps its tab, so it stays in the
   *  sidebar. */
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
    this.onTabClosing?.(tabId)
    delete this.tabs[tabId]
    // Purge the closed tab's persisted input draft so the drafts map can't grow
    // unbounded (patchActiveDraft only ever adds/updates, never removes).
    removeDraft(tabId)
    disposeGitActions(tabId)

    // Clean up the session once nothing is watching it any more. Only this —
    // the user closing the last view — unwatches; a dropped socket does not.
    if (sessionId && this.tabIdsForSession(sessionId).length === 0) {
      // Nothing shows this conversation as a surface now.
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

    // Which conversation comes next is the sidebar's call
    // (`SessionSidebarStore.closeTabs`); this only keeps the active id valid
    // until the caller selects it.
    if (this.activeTabId === tabId) {
      if (newOrder.length === 0) this.activeTabId = ''
      else this.setActiveTab(newOrder[0])
    }
    // After the switch above, which puts the closed conversation's strip away.
    if (sessionId && this.tabIdsForSession(sessionId).length === 0) this.router.dropStrip(`session:${sessionId}`)
    // Preserve the reactive array identity so closing one tab only invalidates the
    // removed index instead of rebuilding every tab-strip item.
    if (closedTabIndex !== -1) this.tabOrder.splice(closedTabIndex, 1)
    removePersistedTab(tabId, this.activeTabId)
    track('tab_closed', { via })
    // Only the conversation needs a replacement. Other pages can stay open
    // with no tabs; closing the page then returns to the workspace's home.
    if (this.tabOrder.length === 0 && this.showsConversation) {
      this.drafts.openSessionDraft({ via })
    }
  }

  /** Clear a conversation and remove its tab, then keep the focused pane on the
   *  dedicated draft surface. The draft is created first so it inherits the
   *  session's project and run configuration before the tab is removed. */
  clearTabToDraft(tabId: string, via: Via = 'click'): void {
    const draft = this.drafts.openSessionDraft({ via, sourceId: tabId })
    this.clearTab(tabId)
    this.closeTab(tabId, via)
    // Closing a split tab also closes its pane. Reopen the inherited draft in
    // whichever pane now owns focus; leading-pane clears are already a no-op.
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
    session.permissionDenied = null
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

  // ─── Tab configuration ───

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

  // ─── Attachments (UI-only, on the current input state) ───

  addAttachments(attachments: Attachment[], tabId?: string): void {
    const input = tabId === undefined ? this.currentInput : this.inputFor(tabId)
    input.attachments.push(...attachments)
  }

  // ─── Messaging ───

  addSystemMessage(content: string, tabId?: string): void {
    const session = tabId === undefined ? this.activeSession : this.sessionFor(tabId)
    if (!session) return
    session.messages.push({ id: nextMsgId(), role: 'system' as const, content, timestamp: Date.now() })
  }

  /** Read where a source will start, from the host that holds the directory.
   *  A tab moved to another machine and a draft opened on one arrive the same
   *  way — pointed at a path nothing here has read yet. */
  refreshStartTarget(sourceId: string, path: string | null, worktree: boolean): Promise<void> {
    // `worktree` is the run's own answer, which already folds in the saved
    // preference — so it is taken as final. Or-ing the preference back in here
    // would overrule a run that explicitly declined isolation.
    return this.config.refreshSessionStartTarget(sourceId, path, worktree)
  }

  // ─── Permissions & questions ───

  // ─── Event handlers ───

  // ─── Plans (open state lives in panes, not on Tab) ───

  clearPlanWaiting(sessionId: string): void { clearPlanWaiting(this, sessionId) }
  async openPlanModal(planId: string, ref?: { sessionId?: string; planToolUseId?: string; status?: 'pending' | 'accepted' | 'rejected' }): Promise<void> {
    await openPlanModal(this, planId, ref)
    track('surface_viewed', { surface: 'plan_modal' })
  }
  closePlanModal(): void { closePlanModal(this) }

  /** The provider refused the last turn's login, live or in loaded history: the conversation offers sign-in again. */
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
  notifySessionUnavailable(provider?: AgentId): void {
    toasts.error('Session no longer available', {
      description: unavailableSessionMessage(provider),
    })
  }

  /** Open a work as a surface beside the destination. */
  async openWorkModal(workId: string, title?: string, opts: { via?: Via } = {}): Promise<void> {
    let resolvedId = workId
    if (!workId) {
      if (!title) return
      // workId not yet resolved (historical message) — load the list once, find by title
      await this.worksStore.loadAll()
      const entry = Object.entries(this.worksStore.works).find(([, w]) => w.title === title)
      if (!entry) return
      resolvedId = entry[0]
    }
    // The pane's open-work lease reads the body once it has subscribed, and
    // shows its loading state until then. Opening does not read it again.
    this.openWork(resolvedId)
    track('surface_viewed', { surface: 'work_modal', via: opts.via })
  }

  /** Open a work as a surface beside the destination. */
  openWork(workId: string): void {
    const serverId = this.worksStore.hostFor(workId) ?? undefined
    const params: Extract<RouteRef, { name: 'work' }>['params'] = { workId }
    if (serverId) params.serverId = serverId
    this.router.navigate({ name: 'work', params })
  }

  /** Close a work and reveal a real prompt destination. A work can be opened
   *  before the first session exists; in that case the chat route has no tab
   *  to render, so restore the draft composer instead of exposing its empty
   *  conversation pool. */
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

  /** Delete a work with a brief undo window: close its pane, offer the undo, and
   *  open the store's undo window. The on-disk delete is deferred until the toast
   *  commits — undo is a no-op restore, commit is permanent. */
  requestWorkDelete(work: WorkListing): void {
    if (this.router.params('work')?.workId === work.id) this.router.close('work')
    // Show the toast before recording the pending delete: showing commits any
    // toast it replaces (permanently deleting the *previous* pendingWorkDelete),
    // so record ours afterwards to avoid it being wiped by that commit.
    toasts.undo('Document deleted', () => this.worksStore.undoWorkDelete(), {
      onDismiss: () => this.worksStore.commitWorkDelete(),
    })
    this.worksStore.beginWorkDelete(work)
  }

  /** Create an empty user-authored work and open it. Persisted immediately so it
   *  behaves like any other work; the editor opens focused for typing. */
  async createBlankWork(type: 'doc' | 'slides'): Promise<void> {
    await this.createWorkFromContent('Untitled document', type, '')
  }

  /** Create a user-authored work from existing content (blank or imported) and
   *  open it. Uses the active session's cwd/provider for origin context. */
  async createWorkFromContent(title: string, type: 'doc' | 'slides', content: string): Promise<void> {
    const sessionRun = this.sessionFor(this.activeTabId)?.run
    const run = sessionRun ?? this.defaultRunConfig
    const provider: AgentId = sessionRun?.provider ?? 'claude-code'
    // The work is remembered on the host that created it, so both halves read
    // the same run.
    const api = this.apiForRun(run)
    const serverId = this.serverIdForRun(run)
    const work = await api.createWork(title, type, content, workPreview(type, content), undefined, provider, runDirectoryName(run))
    this.worksStore.acceptCreated(work, serverId)
    this.openWork(work.id)
  }

  /** Promote a markdown file into a `doc` work on the host that holds the file:
   *  a copy, not a mirror. The work keeps the file's project as its `cwd`; the
   *  file itself stays git's. `content` is the editor's current text when the
   *  caller has it; otherwise the file is read from disk. Opens the new work. */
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

  /** Promote an HTML block the reader liked into an `artifact` work: a durable
   *  id the gallery lists, `update_work` revises, and a task can link. The
   *  block itself is ephemeral, so this is the one way it acquires identity.
   *  `sourceTabId` names the conversation it was read in; without one the work
   *  files against the active session, the way a hand-authored work does. */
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

    // Resume targets the most recently linked session (newest in sessionIds),
    // falling back to the session that made the work.
    const resumeSid = work.sessionIds?.[work.sessionIds.length - 1] ?? work.sessionId

    let targetTabId: string | null = null
    let resumed = false
    void this.worksStore.ensureContent(workId, 'open-chat-for-work')
    if (mode === 'resume' && resumeSid) {
      // find an open tab with this session on the work's own host, else resume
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
      // New work starts in the same pre-flight composer as every other fresh
      // session. The work binding crosses into the session only when Send
      // creates it, so an abandoned prompt leaves no empty tab behind.
      this.drafts.openSessionDraft(
        { freshTask: true, workId, target: 'leading' },
        work.cwd,
      )
      // In the draft's strip, so it is still beside the conversation once sent.
      this.openWork(workId)
      requestInputFocus()
      return
    }

    // In the resumed conversation's strip, now that it is the destination.
    this.openWork(workId)

    // A resumed session already exists, so attach the work immediately and
    // publish the back-reference now.
    if (targetTabId) {
      const s = this.sessionFor(targetTabId)
      if (s) {
        s.boundWorkId = workId
        this.worksStore.linkSession(workId, s.id)
      }
    }

    requestInputFocus()
  }

  /** Send a complete prompt to the work's own session: its newest linked
   *  session, resumed when no tab holds it. A work with no session, or one
   *  that cannot be resumed, gets a new session as `sendMessageToNewWorkSession`. */
  async sendMessageToWorkSession(workId: string, prompt: string): Promise<boolean> {
    const work = this.worksStore.get(workId)
    const sessionId = work?.sessionIds?.at(-1) ?? work?.sessionId
    if (!sessionId) return this.sendMessageToNewWorkSession(workId, prompt)
    await this.openChatForWork(workId, 'resume')
    const tabId = this.tabIdForHostSession(sessionId, this.worksStore.hostFor(workId) ?? undefined)
    if (!tabId) return this.sendMessageToNewWorkSession(workId, prompt)
    return this.dispatch.sendMessage(prompt, undefined, tabId)
  }

  /** Start a new session for work feedback. It joins the linked task when one
   *  exists and stays taskless otherwise. The comment is already a complete
   *  prompt, so no intermediate draft composer is needed. */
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

  // ─── Pages ───
  //
  // A page is a destination: it takes the leading pane, and the strip beside
  // it is its own (docs/plans/companion-surfaces.md).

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

  // ─── Folio (plans + docs ledger) ───

  toggleFolio(via: Via = 'click'): void {
    this.togglePage({ name: 'folio', params: {} }, via, 'workspace')
  }

  /** The read-only record of a session whose transcript this client cannot reach. */
  openSessionRecord(sessionId: string, serverId: string, via: Via = 'click'): void {
    this.showPage({ name: 'sessionRecord', params: { sessionId, serverId } }, via, 'tasks')
  }

  openFolio(via: Via = 'click'): void {
    this.showPage({ name: 'folio', params: {} }, via, 'workspace')
  }

  /** Open a plan as a surface beside the destination. */
  openPlan(planId: string): void {
    this.router.navigate({ name: 'plan', params: { planId, serverId: this.planStore.hostFor(planId) ?? undefined } })
  }

  /**
   * Open the browser pane — the running UI at a chosen viewport. Naming a page
   * deep-links it; without one the pane follows the browser store's active
   * page, or offers the dev servers the host discovered.
   */
  openBrowser(browserPageId?: string, serverId?: string, opts: { automatic?: boolean } = {}): void {
    const params: Extract<RouteRef, { name: 'browser' }>['params'] = {}
    if (browserPageId) params.browserPageId = browserPageId
    if (serverId) params.serverId = serverId
    this.router.navigate({ name: 'browser', params }, { automatic: opts.automatic })
  }

  /**
   * Open the Devices pane beside the conversation: the session's simulators
   * and emulators. Without a session the pane follows the focused one.
   * `newTab` adds another Devices tab when the strip already has one.
   */
  openDevices(sessionId?: string, serverId?: string, opts: { automatic?: boolean; newTab?: boolean } = {}): void {
    const params: Extract<RouteRef, { name: 'devices' }>['params'] = {}
    if (sessionId) params.sessionId = sessionId
    if (serverId) params.serverId = serverId
    if (opts.newTab && this.router.companionPane?.surfaces.some((surface) => surface.name === 'devices')) {
      params.surfaceId = Math.random().toString(36).slice(2, 10)
    }
    this.router.navigate({ name: 'devices', params }, { automatic: opts.automatic })
  }

  /**
   * Open an ordinary web address in Solus's own browser.
   *
   * The host is named by the caller and never assumed. A link in a transcript
   * belongs to the session that produced it, and that session's project may be
   * served by a machine other than this one — a `localhost:5173` in an agent's
   * output means the agent's host, not the device the user is holding. Opening
   * it through the ambient client shell would resolve the address here instead,
   * which for a remote session is either nothing or the wrong app.
   *
   * The user's default browser stays the default for a plain click. This is the
   * explicit second way in, for the page a person wants beside the conversation
   * they are directing.
   */
  async openUrlInBrowser(url: string, serverId: string): Promise<void> {
    const key = await browserStore.open(serverId, { target: { kind: 'url', url } })
    this.openBrowser(splitHostKey(key).path, serverId)
  }

  // ─── Tasks page ───

  toggleTasks(via: Via = 'click'): void {
    // The page's own $effect loads on open (it needs the active project's cwd),
    // so there's nothing to kick off here — toggling just flips the route.
    this.togglePage({ name: 'tasks', params: {} }, via, 'tasks')
  }

  /**
   * Focus a session's open tab, or resume the session from the host's index when
   * no tab holds it: the one command a surface uses to reach a session it names
   * by id. A surface never reads the tab strip to find out (surface boundary,
   * `scripts/check-surface-boundary.ts`). The id is Solus's own, so the indexed
   * record decides the agent backend; loading a Claude transcript through Codex
   * returns an empty conversation. Answers the tab, or null when the host no
   * longer has the session. A background reveal opens without switching.
   */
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

  /** The open session for a session id, on one host; see `tabIdForHostSession`. */
  sessionForHostSession(sessionId: string, serverId: string | undefined): Session | undefined {
    const tabId = this.tabIdForHostSession(sessionId, serverId)
    return tabId ? this.sessionFor(tabId) : undefined
  }

  /** Open one task as a surface beside the destination. Its own route, so it
   *  deep-links and joins history. */
  goToTask(taskId: string, via: Via = 'palette'): void {
    this.showPage(
      { name: 'task', params: { taskId, serverId: this.issuesStore.get(taskId).serverId ?? undefined } },
      via,
      'tasks',
    )
  }

  openTasks(via: Via = 'click'): void {
    this.showPage({ name: 'tasks', params: {} }, via, 'tasks')
  }

  /** The Tasks page must open its composer: `composeNewTask` asked for it. The
   *  Tasks page reads this when it is open, opens the composer, and sets it
   *  back to false. */
  taskComposerRequested = $state(false)

  /** New task: open the Tasks page with its composer open. A task is created
   *  on its provider, in one of the person's task sources; the composer asks
   *  for the title and the source. */
  composeNewTask(via: Via = 'click'): void {
    this.taskComposerRequested = true
    this.openTasks(via)
  }

  // ─── Pull Requests page ───

  // Opening the page is enough; PrsPage loads once on open. Loading here too
  // would double every `pulls.list` on open, so leave the fetch to the page.
  // The list's filters are the device's remembered choices, not reset here.
  togglePrs(via: Via = 'click'): void {
    this.togglePage({ name: 'prs', params: {} }, via, 'prs')
  }

  openPrs(projectPath: string | null = null, via: Via = 'click'): void {
    this.showPage({ name: 'prs', params: { projectPath: projectPath ?? undefined } }, via, 'prs')
  }

  // ─── Insights page ───
  //
  // The page loads its own registry, saved queries, and histogram on entry —
  // it needs the active host, which the store resolves — so opening one is
  // just a location change.

  toggleInsights(via: Via = 'click'): void {
    this.togglePage({ name: 'insights', params: {} }, via, 'insights')
  }

  /** Open Insights. It opens where it already is; otherwise it opens as the
   *  destination, or as a surface beside the conversation when asked. */
  openInsights(via: Via = 'click', target?: OpenTarget): void {
    this.showInsights({}, via, target)
  }

  /** One turn's waterfall, by the trace that identifies it: the Insights page
   *  with that turn's detail panel open beside the list. Naming a span opens
   *  the waterfall with that span's detail already expanded. */
  openInsightsTurn(traceId: string, spanId?: string, via: Via = 'click'): void {
    this.showInsights(spanId ? { traceId, spanId } : { traceId }, via)
  }

  /** Insights in an organization's scope: every member's turns, for an owner. */
  openOrganizationInsights(organizationId: string, via: Via = 'click'): void {
    this.showInsights({ organizationId }, via)
  }

  /** One turn of an organization, by the host that recorded it and its trace; a span lands its waterfall there. */
  openOrganizationInsightsTurn(organizationId: string, hostId: string, traceId: string, spanId?: string, via: Via = 'click'): void {
    this.showInsights(spanId ? { organizationId, hostId, traceId, spanId } : { organizationId, hostId, traceId }, via)
  }

  /** A session in Insights: the page opens its last complete turn. */
  openInsightsSession(sessionId: string, via: Via = 'click', target?: OpenTarget): void {
    this.showInsights({ sessionId }, via, target)
  }

  /** The turn a session route resolved to, in that route's history entry: Back
   *  must not land on the session route, which would resolve forward again. */
  replaceWithInsightsTurn(traceId: string): void {
    this.showInsights({ traceId }, 'click', undefined, true)
  }

  private showInsights(params: RouteParams['insights'], via: Via, target?: OpenTarget, replace = false): void {
    const shownTarget = this.router.companionSurface?.name === 'insights' ? 'companion' : 'leading'
    this.router.navigate({ name: 'insights', params }, { via, target: target ?? shownTarget, replace })
    track('surface_viewed', { surface: 'insights', via })
  }

  // ─── Notifications page ───
  //
  // The hub store reads every source on its own; opening the page is a location change.

  toggleNotifications(via: Via = 'click'): void {
    this.togglePage({ name: 'notifications', params: {} }, via, 'notifications')
  }

  openNotifications(via: Via = 'click'): void {
    this.showPage({ name: 'notifications', params: {} }, via, 'notifications')
  }

  // ─── Automations page ───

  toggleAutomations(via: Via = 'click'): void {
    if (this.togglePage({ name: 'automations', params: {} }, via, 'automations')) {
      // Unscoped: the store fans out over every connected host (dispatch-client
      // step 5 — the page aggregates the catalog, not the boot host).
      void this.automationsStore.loadAll()
    }
  }

  /** Open the automations page, optionally focused on one automation. In editor
   *  mode a focused automation opens in the side-panel builder; otherwise (and
   *  for the bare list) the full-page list is shown. */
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

  /** Open one automation as a surface beside the destination. */
  openAutomationBuilder(automationId: string | null, opts: { sourceId?: string } = {}): void {
    const serverId = opts.sourceId ? runHost(this.runFor(opts.sourceId)) : undefined
    const params: Extract<RouteRef, { name: 'automation' }>['params'] = { automationId }
    if (serverId) params.serverId = serverId
    this.router.navigate({ name: 'automation', params })
    void this.automationsStore.loadAll(serverId)
  }

  // ─── Diff comments (on Tab — UI-only) ───

  submitDiffFeedback(generalComment: string, tabId?: string): boolean { const submitted = submitDiffFeedback(this, generalComment, tabId); if (submitted) track('diff_feedback_submitted', {}); return submitted }
  async submitDiffFeedbackToNewSession(opts: Parameters<typeof submitDiffFeedbackToNewSession>[1]): Promise<boolean> {
    const submitted = await submitDiffFeedbackToNewSession(this, opts); if (submitted) track('diff_feedback_submitted', {}); return submitted
  }

  // ─── Settings page ───

  /** Which settings tab is showing — a route param, so a link can name it. */
  get settingsTab(): SettingsTab {
    const tab = this.router.params('settings')?.tab ?? 'general'
    return tab === 'projects' ? 'providers' : tab
  }

  get settingsProjectCwd(): string | null {
    return this.router.params('settings')?.projectCwd ?? null
  }

  /** The codebase of the MCP page's scope (docs/plans/project-mcp-servers.md), or null. */
  get settingsScopeCodebaseId(): string | null {
    return this.settingsTab === 'mcp' ? this.router.params('settings')?.codebase ?? null : null
  }

  /** The Webhooks page's view, as query text; empty when the page has none. */
  get settingsWebhooksView(): string {
    return this.router.params('settings')?.webhooks ?? ''
  }

  /** Change the Webhooks page's view in place: a filter is not a step back. */
  setSettingsWebhooksView(webhooks: string) {
    this.router.navigate({ name: 'settings', params: webhooks ? { tab: 'webhooks', webhooks } : { tab: 'webhooks' } }, { replace: true })
  }

  /** `webhooks` is the Webhooks page's view, as `webhooks-view.ts` writes it. */
  showSettings(tab: SettingsTab = 'general', via: Via = 'click', webhooks?: string) {
    this.ui.unifiedPickerOpen = false
    this.showPage({ name: 'settings', params: webhooks ? { tab, webhooks } : { tab } }, via, 'settings')
    track('settings_opened', { tab, via })
  }

  /** Move between settings tabs without stacking a history entry per tab. */
  selectSettingsTab(tab: SettingsTab) {
    this.router.navigate({ name: 'settings', params: { tab: tab === 'projects' ? 'providers' : tab, projectCwd: this.settingsProjectCwd ?? undefined } }, { replace: true })
  }

  // ─── Arriving from outside ───

  /** Read ahead for a route a pointer is resting on, so `openRoute` finds it
   *  loaded. Only a pull request has a slow host read to start early. */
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

  /**
   * Enter a route that came from somewhere other than a click in the UI: an
   * agent-emitted `plan://` link, a notification payload, a deep link. The
   * router places it; this adds whatever the destination needs on entry that a
   * bare navigation cannot know about — a plan's body off disk, a PR's provider
   * detail, or a session that must be resumed.
   */
  openRoute(
    ref: RouteRef,
    opts: { via?: Via; sourceUrl?: string; tab?: PrReviewTab } = {},
  ): void {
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
        // A chat names a session of ours; a notification or a deep link may
        // name the provider's instead. Our ids resolve hostless (client-minted,
        // collision-free); a provider id resolves only with the route's host.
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
          // A route without a host cannot be resolved — no probe, no guess.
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

  // ─── Viewers ───

  /** Show a session's changes in the review pane. A generic toggle closes
   *  whatever review is open; `switchScope` is the explicit "view working tree
   *  diff" action, which switches a mismatched-scope review instead of closing
   *  it. */
  toggleDiff(sourceTabId: string, scope: DiffScope = { kind: 'session' }, switchScope = false): void {
    const current = this.router.companionSurface
    if (current?.name === 'review' && (!switchScope || current.params.scope?.kind === scope.kind)) {
      this.router.close('review')
      return
    }
    if (!checkoutPlace(this.sessionFor(sourceTabId)?.run)?.path) return
    this.showDiff(sourceTabId, scope)
  }

  /** Open the review pane on the change itself. Diff is the primary reading
   *  view; the map and guide stay one tab away. */
  showDiff(sourceTabId: string, scope: DiffScope = { kind: 'session' }, filePath?: string): void {
    // A turn and a file are as the session names them. In a session with more
    // than one repository, the repository and its own turn index come first.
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
    this.router.navigate({ name: 'review', params })
  }

  /**
   * Open the review pane of a tab on one repository of its session, with the
   * repository picker on it (docs/plans/codebases.md §9). `repositoryPath` is
   * the `path` or the `repositoryPath` of a `git` session folder; each other
   * path is the working directory, and null is the repository of `filePath`.
   * `scope` and `filePath` are as the session names them: a turn of the
   * working directory's list, and a path from the working directory. No scope
   * opens the Changes review.
   */
  showRepositoryDiff(sourceTabId: string, repositoryPath: string | null, scope?: DiffScope, filePath?: string): void {
    void import('../../components/diff/lib/repository-diff').then(({ openRepositoryDiff }) =>
      openRepositoryDiff(this, sourceTabId, repositoryPath, scope, filePath))
  }

  /** `sourceId` is a tab or a draft: the file tree follows its run, so browsing
   *  from a draft opens the project that draft will run in. The route keeps the
   *  resolved target, not this temporary owner, so starting the draft cannot
   *  reload the pane. `folderPath` opens a session folder of the run, on the
   *  same host, in place of its working directory. */
  openFiles(sourceId: string, folderPath?: string): void {
    const run = this.runFor(sourceId)
    const cwd = folderPath ?? this.environment.environmentFor(run).cwd
    if (!cwd || cwd === '~') return
    this.router.navigate({
      name: 'files',
      params: {
        serverId: this.serverIdForRun(run),
        cwd,
      },
    })
  }

  /** `folder` opens the Files pane on another folder of the session, on the same host: a search result of that folder. */
  openFileInFiles(file: FilePreviewRequest, sourceId: string, folder?: string): void {
    const run = this.runFor(sourceId)
    const cwd = folder ?? this.environment.environmentFor(run).cwd
    if (!cwd || cwd === '~') return
    this.router.navigate({
      name: 'files',
      params: { serverId: this.serverIdForRun(run), cwd, path: file.path, line: file.line },
    })
  }

  /** Pop a sub-agent's nested transcript out of its card into a companion pane. */
  openSubagent(tabId: string, messageId: string): void {
    const sessionId = this.tabs[tabId]?.sessionId
    if (!sessionId) return
    this.router.navigate({
      name: 'subagent',
      params: { sessionId, messageId, serverId: runHost(this.sessions.byId[sessionId]?.run) },
    })
  }

  /** Open what a session produced or linked: beside its conversation, or as
   *  the destination ("in main pane"). */
  openArtifacts(sessionId: string, target: OpenTarget = 'companion'): void {
    this.router.navigate(
      { name: 'artifacts', params: { sessionId, serverId: this.serverIdForSession(sessionId) } },
      { target },
    )
  }

  /** Open one app (docs/plans/apps.md §9): beside the destination, or as the
   *  destination. `slug` is the app's slug, or its id where only the id is known. */
  openApp(serverId: string, slug: string, target: OpenTarget = 'companion'): void {
    this.router.navigate({ name: 'app', params: { slug, serverId } }, { target })
  }

  /** Open the Manage page of one app (docs/plans/apps.md §9.2), on `section`
   *  when the caller names one. */
  openAppManage(serverId: string, slug: string, section?: AppManageSection, target: OpenTarget = 'companion'): void {
    const params: RouteParams['app'] = { slug, serverId, view: 'manage' }
    if (section) params.section = section
    this.router.navigate({ name: 'app', params }, { target })
  }

  /** The Workspace page on its Apps tab. */
  openApps(via: Via = 'click'): void {
    this.showPage({ name: 'folio', params: { tab: 'apps' } }, via, 'workspace')
  }

  // ─── Reviews ───

  /** Open the branch review for the active checkout. */
  enterReview(
    sourceTabId?: string,
    view: ReviewView = 'diff',
  ): void {
    const reviewTabId = sourceTabId ?? this.activeTabId
    if (!reviewTabId) return
    const params: RouteParams['review'] = { sourceTabId: reviewTabId, view }
    this.router.navigate({ name: 'review', params })
  }

  /** Open the exact guide selected by a durable conversation reference. */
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
    if (target.kind === 'working-tree') params.scope = { kind: 'working-tree' }
    this.router.navigate({ name: 'review', params })
    requestInputFocus({ tabId: sourceTabId })
  }

}

export const [getWorkspaceContext, setWorkspaceContext] = createAppContext<WorkspaceContext>('workspace')
