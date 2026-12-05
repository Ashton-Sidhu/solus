import { hosts } from '../hosts/hosts.svelte'
import type { Session, RunConfig, Message, SessionDescription, SessionMeta, WatchSessionResult } from '@solus/contracts/types'
import type { Via } from '@solus/contracts/analytics-events'
import type { SurfaceContext } from '../app/surface-context.svelte'
import { findOpenTabForSession } from '../../lib/sessionUtils'
import { uuid } from '@solus/contracts/uuid'
import { isChat, NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { projectsStore } from '../projects/projects.store.svelte'
import { serversStore } from '../connections/servers.store.svelte'
import { chooseRunOnHost, type RunOnChoice, type RunOnHost } from '../projects/run-on-rule'
import { hostHasManagedCompute, hostIsCloud } from '../../components/servers/lib/managed-host'
import { isRepositoryKey } from '@solus/contracts/repository-key'
import { isSolusApiId } from '@solus/contracts/uplink'
import { type Issue } from '@solus/contracts/task-types'
import { toasts } from '../../lib/toasts'
import { makeSession, makeTab } from './session.factories'
import { worktreeProjectRoot, gitCheckoutFromState, isSolusWorktreePath, sessionProjectRoot } from '@solus/contracts/types'
import { isTaskFolderPath } from '@solus/contracts/codebases'
import { INITIAL_HISTORY_TURNS, sessionHistoryReader } from '@solus/client-core/session-history-page'
import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import { canReusePaintedPage, seedCachedSessionTranscript, type SeededHistoryBox } from './session-open-cache'
import { loadSessionTranscript, readTranscriptDependencies } from './session-transcript'
import { fitTranscriptToWatch } from './running-turn-fit'
import { measureOpenStep } from '../../lib/mount-timing'
import { track } from '../../lib/analytics'
import { requestInputFocus } from '../../lib/inputFocus'
import { guessTaskProject } from '../../lib/task-project'
import { serverConnections } from '@solus/client-core/server-connections'
import { readSessionMeta } from '@solus/client-core/session-meta'
import { ownedTaskId } from './session-draft.svelte'
import { type GitRefreshResult } from '../git/session-environment.store.svelte'
import { findLastUserIndex, parentSessionIdOf } from './session.utils'
import { SessionUnavailableError } from './session-errors'
import { sessionListStore, type ListedSession } from './session-list.store.svelte'
import { RUNNER_NOT_HERE_READ_ONLY_REASON } from './machine-references'
import { rememberRoles } from '../sharing/resource-roles'
import { quotedReplyDraft } from '@solus/client-core/quoted-reply'
import { applyWorktreeOfferResolution } from '../../components/conversation/lib/worktree-offer'
import type { SessionEnvironmentWorkspace } from '../git/session-environment.store.svelte'
import type { WorkspaceContext, ForkTabOptions, CreateTabOptions } from './workspace.context.svelte'
import type { OpenTarget } from './routing/location'
import type { SessionDraft } from './session-draft.svelte'
import { adoptGit, checkoutGit, checkoutPlace, chooseCodebase, chooseStart, codebaseOf, dispatchTo, folderLocation, newChatLocation, projectHome, refusesCodebase, runHost, startsWorktree, workInStandIn, workingPlace } from './run-location'

type SessionOpeningWorkspace = Pick<WorkspaceContext,
  | 'activeSession'
  | 'offerSignInAgain'
  | 'activeTab'
  | 'activeTabId'
  | 'addTabToOrder'
  | 'closeTab'
  | 'adoptSessionId'
  | 'apiFor'
  | 'applyRuntimeAttach'
  | 'applyWatchReply'
  | 'config'
  | 'createTab'
  | 'ctxFor'
  | 'dispatch'
  | 'drafts'
  | 'environment'
  | 'eventReducer'
  | 'lifecycle'
  | 'openSessionRecord'
  | 'openChatSurface'
  | 'planStore'
  | 'pluginCommands'
  | 'projectPageScope'
  | 'moveChatSurfaceToMain'
  | 'revealConversation'
  | 'runHosts'
  | 'router'
  | 'runFor'
  | 'selectTab'
  | 'serverIdFor'
  | 'sessionFor'
  | 'sessions'
  | 'setActiveTab'
  | 'settings'
  | 'chatSurfaceTabId'
  | 'tabOrder'
  | 'tabs'
  | 'issuesStore'
  | 'ui'
> & SurfaceContext & SessionEnvironmentWorkspace

function opensFromCloudCopy(listed: ListedSession): boolean {
  return !!listed.cloudOnly || (listed.runnerOffline && listed.status !== 'running')
}

function machineOf(listed: ListedSession): string | null {
  if (!isSolusApiId(listed.serverId)) return listed.serverId
  return sessionListStore.cloud.headFor(listed.sessionId)?.lastRunServerId ?? listed.awayRunnerServerId ?? null
}



type FirstPageFacts = Pick<SessionMeta, 'sessionId' | 'serverId' | 'provider' | 'projectPath' | 'cwd'>

export interface OpeningPrefetchLife {
  maxAgeMs: number
  isCurrent?: () => boolean
}

const MAX_PREFETCHED_DESCRIPTIONS = 16

function descriptionKey(serverId: string, sessionId: string): string {
  return `${serverId}\u0000${sessionId}`
}

interface PrefetchedDescription {
  serverId: string
  sessionId: string
  expiresAt: number
  isCurrent?: () => boolean
  result: Promise<SessionDescription>
}

interface Opening {
  meta: SessionMeta
  handoff: SessionDescription['lineage']
  activeProviderSessionId: string | null
}

function guessedOpening(meta: SessionMeta): Opening {
  return { meta, handoff: null, activeProviderSessionId: meta.sessionId }
}

function describedOpening(meta: SessionMeta, { lineage: handoff, meta: describedMeta }: SessionDescription): Opening {
  const activeMember = handoff?.active
  if (activeMember?.providerSessionId) {
    if (!describedMeta) throw new SessionUnavailableError(activeMember.providerSessionId)
    return {
      handoff,
      activeProviderSessionId: activeMember.providerSessionId,
      meta: { ...meta, ...describedMeta, provider: activeMember.provider, sessionId: meta.sessionId, cwd: activeMember.cwd, serverId: meta.serverId },
    }
  }
  if (activeMember) return { handoff, activeProviderSessionId: null, meta: { ...meta, provider: activeMember.provider, cwd: activeMember.cwd } }
  if (!describedMeta) throw new SessionUnavailableError(meta.sessionId)
  return { handoff, activeProviderSessionId: meta.sessionId, meta: { ...meta, ...describedMeta, serverId: meta.serverId } }
}

function sessionTitleOf(meta: SessionMeta): string {
  if (meta.customTitle) return meta.customTitle
  if (meta.firstMessage) return meta.firstMessage.length > 80 ? meta.firstMessage.substring(0, 80) : meta.firstMessage
  return meta.slug || 'Resumed'
}

function openingFolders(meta: SessionMeta) {
  const defaultDir = meta.cwd || hosts.get(meta.serverId)?.machineInfo?.homePath || '~'
  return { defaultDir, workingDirectory: sessionProjectRoot({ cwd: defaultDir, projectRoot: meta.projectRoot }) }
}

function applyDescribedOpening(session: Session, described: Opening, workingDirectory: string, run: Partial<RunConfig>): void {
  const meta = described.meta
  session.threadProvider = run.provider ?? session.threadProvider
  session.agentSessionId = described.activeProviderSessionId
  session.handoffPending = !!described.handoff && !described.activeProviderSessionId
  const working = workingPlace(session.run)
  if ((working?.path ?? NEW_CHAT_DIRECTORY) !== workingDirectory) {
    session.run.location = folderLocation({ serverId: runHost(session.run), path: workingDirectory })
  }
  session.title = sessionTitleOf(meta)
  session.titleCustom = !!meta.customTitle
  session.startedBy = meta.startedBy
  session.parentSessionId = parentSessionIdOf(meta) ?? session.parentSessionId
  session.organizationId = meta.organizationId ?? null
  Object.assign(session.run, run)
  adoptRecordCodebase(session, meta)
}

function adoptRecordCodebase(session: Session | undefined, meta: SessionMeta): void {
  if (session) session.run.location = chooseCodebase(session.run.location, meta.codebaseId ?? null)
}

export class SessionOpening {
  private taskOpenCount = 0
  private prefetchedDescriptions = new Map<string, PrefetchedDescription>()

  constructor(private readonly workspace: SessionOpeningWorkspace) {}

  async createWorktreeTab(): Promise<void> {
    const src = this.workspace.activeSession
    const sourceFolder = checkoutPlace(src?.run)?.path
    const projectRoot = checkoutGit(src?.run)?.repoRoot
      ?? (sourceFolder && sourceFolder !== '~' ? worktreeProjectRoot(sourceFolder) : undefined)
    const draft = this.workspace.drafts.openSessionDraft({ worktreeRequested: true }, projectRoot)
    const place = checkoutPlace(draft.run)
    if (!place) return
    draft.moveTo(folderLocation(place, {
      newWorktree: { baseBranch: null },
      project: projectHome(draft.run) ?? undefined,
    }))
    await this.workspace.config.pendingSessionStartTarget(draft.id)
  }

  async forkTab(sourceTabId: string, options: ForkTabOptions = {}): Promise<string | null> {
    const sourceSession = this.workspace.sessionFor(sourceTabId)
    if (!sourceSession?.agentSessionId) return null

    const tabId = uuid()

    const originalTitle = sourceSession.title || 'session'
    const sourceIsRunning = sourceSession.status === 'running' || sourceSession.status === 'connecting'
    const inFlightFrom = sourceIsRunning ? findLastUserIndex(sourceSession.messages) : -1
    const settledMessages = inFlightFrom === -1
      ? sourceSession.messages
      : sourceSession.messages.slice(0, inFlightFrom)
    const copiedMessages: Message[] = settledMessages.map((m) => ({ ...m, id: uuid() }))

    const taskId = ownedTaskId(this.workspace.issuesStore, sourceSession)
    const forkTask: Session['task'] = taskId
      ? { kind: 'existing', issueId: taskId }
      : { ...sourceSession.task }
    const forkedSession = makeSession(this.workspace.settings, {
      agentSessionId: sourceSession.agentSessionId,
      forked: true,
      forkExcludeLatestTurn: sourceIsRunning && inFlightFrom !== -1,
      forkedFromSessionId: null,
      messages: copiedMessages,
      run: {
        ...sourceSession.run,
        modelConfig: { ...sourceSession.run.modelConfig },
        sessionSkills: [...sourceSession.run.sessionSkills],
      },
      pluginCommands: this.workspace.pluginCommands,
      task: options.task ?? forkTask,
    })

    forkedSession.title = `Fork: ${originalTitle}`
    forkedSession.forkSourceSessionId = sourceSession.id
    const forkTab = makeTab(forkedSession.id, { id: tabId })

    this.workspace.sessions.byId[forkedSession.id] = forkedSession
    this.workspace.tabs[forkTab.id] = forkTab
    this.workspace.addTabToOrder(forkTab.id)
    if (options.activate !== false) {
      this.workspace.setActiveTab(forkTab.id)
      this.workspace.revealConversation()
    }
    void this.workspace.environment.refreshEnvironment(this.workspace, { sourceId: tabId, force: false }).catch(() => null)
    if (options.activate !== false) requestInputFocus()
    return tabId
  }

  async askInNewSession(sourceTabId: string, selectedText: string): Promise<void> {
    const draft = quotedReplyDraft(selectedText)
    const sourceSession = this.workspace.sessionFor(sourceTabId)
    if (!draft || !sourceSession?.agentSessionId) return

    if (this.workspace.chatSurfaceTabId === sourceTabId) this.workspace.moveChatSurfaceToMain()
    else if (sourceTabId !== this.workspace.activeTabId) this.workspace.selectTab(sourceTabId)

    const taskId = ownedTaskId(this.workspace.issuesStore, sourceSession)
    const forkTabId = await this.forkTab(sourceTabId, {
      activate: false,
      task: taskId ? { kind: 'existing', issueId: taskId } : { ...sourceSession.task },
    })
    if (!forkTabId) return
    const forked = this.workspace.sessionFor(forkTabId)!
    forked.prompt.text = draft
    this.workspace.openChatSurface(forked.id)
    requestInputFocus({ tabId: forkTabId })
  }

  async continueInWorktree(tabId: string, via: Via = 'click'): Promise<void> {
    void via
    const session = this.workspace.sessionFor(tabId)
    if (!session?.agentSessionId || checkoutGit(session.run)?.worktreePath || this.workspace.ui.isContinuingInWorktree(tabId)) return

    const firstUser = session.messages.find((m) => m.role === 'user')
    const namePrompt = firstUser?.content.slice(0, 200) ?? ''

    this.workspace.ui.beginContinueInWorktree(tabId)
    session.statusCard = {
      id: `continue-worktree-${tabId}`,
      title: 'Moving into a new worktree…',
      icon: 'git-branch',
      status: 'active',
      steps: [
        { id: 'worktree', label: 'Creating the worktree', status: 'active' },
        { id: 'session', label: 'Moving this.workspace session in', status: 'pending' },
      ],
    }
    try {
      const result = await this.workspace.apiFor(tabId).continueInWorktree(this.workspace.ctxFor(tabId), namePrompt)
      if (!result.success || !result.gitContext) {
        toasts.error("Couldn't create worktree", { description: result.error })
        return
      }

      session.run.location = chooseStart(session.run.location, {
        kind: 'worktree',
        path: result.gitContext.worktreePath ?? workingPlace(session.run)?.path ?? '',
        branch: result.gitContext.branch ?? '',
        git: result.gitContext,
      })
      void this.workspace.environment.refreshEnvironment(this.workspace, {
        sourceId: tabId,
        level: 'full',
        force: true,
      }).catch(() => null)
      requestInputFocus()
    } finally {
      if (session.statusCard?.id === `continue-worktree-${tabId}`) session.statusCard = null
      this.workspace.ui.endContinueInWorktree(tabId)
    }
  }

  async decideWorktreeOffer(tabId: string, offerId: string, decision: 'switch' | 'keep'): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    try {
      const resolution = await this.workspace.apiFor(tabId).decideWorktreeOffer(this.workspace.ctxFor(tabId), offerId, decision)
      applyWorktreeOfferResolution(session.messages, offerId, resolution)
      if (resolution.decision === 'switched') {
        void this.workspace.environment.refreshEnvironment(this.workspace, {
          sourceId: tabId,
          level: 'full',
          force: true,
        }).catch(() => null)
      }
    } catch (error) {
      toasts.error("Couldn't answer the worktree offer", { description: error instanceof Error ? error.message : String(error) })
    }
    requestInputFocus()
  }

  private firstPageRequest(meta: FirstPageFacts): SessionHistoryPageRequest & { projectPath: string } {
    const defaultDir = meta.cwd || hosts.get(meta.serverId)?.machineInfo?.homePath || '~'
    return {
      sessionId: meta.sessionId,
      projectPath: meta.projectPath || defaultDir,
      provider: meta.provider ?? this.workspace.settings.activeAgent,
      turnLimit: INITIAL_HISTORY_TURNS,
      deferArtifactHtml: true,
      replyLayout: true,
      knownHistoryBlocks: [],
    }
  }

  prefetchOpening(meta: FirstPageFacts, life: OpeningPrefetchLife = { maxAgeMs: 30_000 }): void {
    const { serverId } = meta
    if (!serverId || !hosts.hasExecution(serverId)) return
    const request = this.firstPageRequest(meta)
    if (findOpenTabForSession(meta.sessionId, this.workspace.tabs, this.workspace.sessions.byId,
      this.workspace.tabOrder, request.provider, serverId)) return
    const api = serverConnections.apiFor(serverId)
    void sessionHistoryReader.prefetch(api, serverId, request, {
      maxAgeMs: life.maxAgeMs,
      isCurrent: life.isCurrent,
    })
      .then((page) => {
        const dependencies = readTranscriptDependencies(this.workspace, page.messages, serverId)
        void dependencies.automations.catch(() => null)
        void dependencies.artifactFileBodies.catch(() => null)
      })
      .catch(() => null)
    if (this.servesDescription(serverId, meta.sessionId)) return
    const result = api.describeSession(meta.sessionId)
    result.catch(() => {})
    const key = descriptionKey(serverId, meta.sessionId)
    this.prefetchedDescriptions.delete(key)
    this.prefetchedDescriptions.set(key, { serverId, sessionId: meta.sessionId, expiresAt: Date.now() + life.maxAgeMs, isCurrent: life.isCurrent, result })
    while (this.prefetchedDescriptions.size > MAX_PREFETCHED_DESCRIPTIONS) {
      const oldest = this.prefetchedDescriptions.keys().next().value
      if (oldest === undefined) break
      this.prefetchedDescriptions.delete(oldest)
    }
  }

  private seedCachedTranscript(
    tabId: string,
    serverId: string,
    request: SessionHistoryPageRequest & { projectPath: string },
    workingDirectory: string,
    meta: SessionMeta,
  ): SeededHistoryBox {
    if (meta.status === 'running' || meta.status === 'connecting') return { page: null }
    const targetSession = this.workspace.sessionFor(tabId)
    if (!targetSession) return { page: null }
    return seedCachedSessionTranscript({
      workspace: this.workspace,
      tabId,
      serverId,
      request,
      displayCwd: workingDirectory,
      targetSession,
      requireLoadingHistory: true,
      applyMessages: (session, messages) => { session.messages.splice(0, session.messages.length, ...messages) },
    })
  }

  private servesDescription(serverId: string, sessionId: string): boolean {
    const held = this.prefetchedDescriptions.get(descriptionKey(serverId, sessionId))
    return !!held && held.expiresAt > Date.now() && (held.isCurrent?.() ?? true)
  }

  private describe(serverId: string, sessionId: string): Promise<SessionDescription> {
    const key = descriptionKey(serverId, sessionId)
    const held = this.servesDescription(serverId, sessionId) ? this.prefetchedDescriptions.get(key)!.result : null
    this.prefetchedDescriptions.delete(key)
    return held ?? serverConnections.apiFor(serverId).describeSession(sessionId)
  }

  async resumeSession(
    meta: SessionMeta,
    opts?: {
      background?: boolean
      intoTabId?: string
      stillWanted?: () => boolean
      parentSessionId?: string
    },
  ): Promise<string> {
    const openedAt = performance.now()
    if (!meta.serverId) throw new Error(`Session ${meta.sessionId} names no host`)
    sessionListStore.markOpened({ serverId: meta.serverId, sessionId: meta.sessionId, organizationId: meta.organizationId, publication: meta.publication })
    if (!hosts.hasExecution(meta.serverId)) return this.openFromRecordHome(meta.sessionId, meta.serverId)
    const selectedServerId = meta.serverId
    const resumedSessionId = meta.sessionId
    const background = opts?.background ?? false
    const intoTabId = opts?.intoTabId
    if (!intoTabId) {
      if (opts?.stillWanted?.() === false) return ''
      const earlyProvider = meta.provider ?? this.workspace.settings.activeAgent
      const openTabId = findOpenTabForSession(
        resumedSessionId,
        this.workspace.tabs,
        this.workspace.sessions.byId,
        this.workspace.tabOrder,
        earlyProvider,
        selectedServerId,
      )
      if (openTabId) {
        const openSession = this.workspace.sessionFor(openTabId)
        if (openSession && !openSession.parentSessionId && opts?.parentSessionId) openSession.parentSessionId = opts.parentSessionId
        if (!background) {
          if (openTabId === this.workspace.activeTabId) this.workspace.revealConversation()
          else this.workspace.selectTab(openTabId, 'click')
        }
        return openTabId
      }
    }
    const wasPrefetched = !intoTabId && this.servesDescription(selectedServerId, resumedSessionId)
    let combinedHistory: Promise<SessionHistoryPage> | null = null
    let combinedDescription: SessionDescription | undefined
    let combinedWatch: WatchSessionResult | undefined
    const usesCombinedOpen = !opts?.intoTabId && !wasPrefetched
    let describing: Promise<SessionDescription>
    const descriptionStartedAt = performance.now()
    if (usesCombinedOpen) {
      const api = serverConnections.apiFor(selectedServerId)
      const combinedRequest = this.firstPageRequest(meta)
      this.workspace.eventReducer.holdEvents(resumedSessionId)
      combinedHistory = sessionHistoryReader.open(
        api,
        selectedServerId,
        { ...combinedRequest, openSession: true },
        {
          resume: {
            onOpened: (opened) => {
              combinedDescription = opened.openingDescription
              combinedWatch = opened.resumedWatch
            },
          },
        },
      )
      combinedHistory.catch(() => {})
      describing = combinedHistory
        .then(() => {
          measureOpenStep('describeSession', descriptionStartedAt, { sessionId: resumedSessionId })
          return combinedDescription ?? { lineage: null, meta: null }
        })
    } else {
      describing = this.describe(selectedServerId, resumedSessionId).then((description) => {
        measureOpenStep('describeSession', descriptionStartedAt, { sessionId: resumedSessionId })
        return description
      })
    }
    describing.catch(() => {})
    const isGuessed = !opts?.intoTabId
    const guessedFrom = meta
    const opening = isGuessed ? guessedOpening(meta) : describedOpening(meta, await describing)
    meta = opening.meta
    const { handoff, activeProviderSessionId } = opening
    if (opts?.stillWanted?.() === false) {
      if (usesCombinedOpen) this.workspace.eventReducer.releaseEvents(resumedSessionId)
      return ''
    }
    const provider = meta.provider ?? this.workspace.settings.activeAgent
    const thread = { provider, model: meta.model, reasoningEffort: meta.reasoningEffort }
    if (!intoTabId) {
      const openTabId = findOpenTabForSession(
        resumedSessionId,
        this.workspace.tabs,
        this.workspace.sessions.byId,
        this.workspace.tabOrder,
        provider,
        meta.serverId,
      )
      if (openTabId) {
        if (!background) {
          if (openTabId === this.workspace.activeTabId) {
            this.workspace.revealConversation()
          } else this.workspace.selectTab(openTabId, 'click')
        }
        return openTabId
      }
    }
    let { defaultDir, workingDirectory } = openingFolders(meta)
    const firstPage = this.firstPageRequest({ ...meta, provider })
    const title = sessionTitleOf(meta)

    const hadActiveTab = !!this.workspace.activeTab
    let tabId = intoTabId ?? this.workspace.activeTabId
    const targetTab = intoTabId ? this.workspace.tabs[intoTabId] : this.workspace.activeTab
    const targetSession = intoTabId ? this.workspace.sessionFor(intoTabId) : this.workspace.activeSession
    const canTakeOver = targetTab && targetSession
      && (!targetSession.agentSessionId || (!!intoTabId && targetSession.id === resumedSessionId))
      && targetSession.status !== 'connecting' && targetSession.status !== 'running'
      && targetSession.messages.length === 0
    if (intoTabId && !canTakeOver) {
      throw new Error('A session can only resume into an empty, idle tab')
    }
    const shouldCreateNewTab = !intoTabId && (background || !canTakeOver)
    if (shouldCreateNewTab) {
      const shouldActivate = !background || !hadActiveTab
      const createTabStart = performance.now()
      tabId = await this.workspace.createTab(workingDirectory, {
        activate: shouldActivate,
        gitContext: null,
        gitInitialization: 'skip',
        skipPluginCommands: true,
        worktreeRequested: false,
        serverId: meta.serverId,
        thread,
      })
      measureOpenStep('createTab', createTabStart)
      const session = this.workspace.sessionFor(tabId)
      const tab = this.workspace.tabs[tabId]
      if (!session || !tab) throw new Error('The resumed session tab was not created')
      session.threadProvider = provider
      session.agentSessionId = activeProviderSessionId
      session.handoffPending = !!handoff && !activeProviderSessionId
      session.readOnlyReason = null
      session.loadingHistory = true
      session.title = title
      session.titleCustom = !!meta.customTitle
      session.startedBy = meta.startedBy
      session.parentSessionId = parentSessionIdOf(meta) ?? opts?.parentSessionId
      session.organizationId = meta.organizationId ?? null
      if (shouldActivate) {
        if (this.workspace.settings.activeAgent !== provider) {
          this.workspace.config.followActiveSessionAgent(provider)
        }
      }
    } else {
      const session = targetSession!
      session.threadProvider = provider
      session.agentSessionId = activeProviderSessionId
      session.handoffPending = !!handoff && !activeProviderSessionId
      session.run.location = folderLocation({ serverId: meta.serverId ?? runHost(session.run), path: workingDirectory })
      Object.assign(session.run, this.workspace.config.threadRunFor(thread, session.run))
      session.messages.splice(0, session.messages.length)
      this.workspace.eventReducer.rebuildAgentConversations(session)
      session.readOnlyReason = null
      session.loadingHistory = true
      session.title = title
      session.titleCustom = !!meta.customTitle
      session.startedBy = meta.startedBy
      session.parentSessionId = parentSessionIdOf(meta) ?? opts?.parentSessionId
      session.organizationId = meta.organizationId ?? null

      if (!background && !intoTabId) {
        this.workspace.setActiveTab(targetTab!.id)
        if (this.workspace.settings.activeAgent !== provider) {
          this.workspace.config.followActiveSessionAgent(provider)
        }
      }
    }
    this.workspace.adoptSessionId(tabId, resumedSessionId)
    adoptRecordCodebase(this.workspace.sessionFor(tabId), meta)
    const seeded = !intoTabId
      ? this.seedCachedTranscript(tabId, selectedServerId, firstPage, workingDirectory, meta)
      : { page: null }
    if (seeded.page) measureOpenStep('cachedTranscriptApplied', openedAt, { sessionId: resumedSessionId, tabId })
    if (!background && !intoTabId) this.workspace.revealConversation()
    sessionListStore.noteSessionMeta(selectedServerId, meta)
    if (meta.execution) this.workspace.sessions.adoptExecution(selectedServerId, resumedSessionId, meta.execution)
    this.workspace.runHosts.opened(tabId)
    if (this.workspace.settings.showDiffSummaryAfterTurn && activeProviderSessionId) {
      void this.workspace.lifecycle.refreshTurnSnapshots(resumedSessionId)
    }

    if (!usesCombinedOpen) this.workspace.eventReducer.holdEvents(resumedSessionId)
    let watchedTurn: number | undefined
    const watchPromise = combinedHistory
      ? combinedHistory.then(() => combinedWatch ?? { runtime: null })
      : this.workspace.apiFor(tabId).watchSession({ sessionId: resumedSessionId, attachRuntime: true })
    const runtimeAttach = watchPromise
      .then(
        (watched) => {
          watchedTurn = watched.runningTurnStartedAt
          if (watched.execution) this.workspace.sessions.adoptExecution(selectedServerId, resumedSessionId, watched.execution)
          this.workspace.applyRuntimeAttach(tabId, watched.runtime)
          const opened = this.workspace.sessionFor(tabId)
          if (opened) this.workspace.applyWatchReply(opened, watched)
          return null
        },
        (error: unknown) => activeProviderSessionId
          ? (error instanceof Error ? error : new Error(String(error)))
          : null,
      )

    const resumingSession = this.workspace.sessionFor(tabId)
    const currentResumeTarget = (): Session | null => {
      const s = this.workspace.sessionFor(tabId)
      return s && s === resumingSession ? s : null
    }

    try {
      const api = this.workspace.apiFor(tabId)
      const history = combinedHistory ?? sessionHistoryReader.consumeOrLoad(api, selectedServerId, firstPage)
      history.catch(() => {})
      void this.workspace.issuesStore.ensureSessionBinding(resumedSessionId, projectHome(this.workspace.runFor(tabId))?.serverId).catch(() => null)
      let threadProvider = provider
      if (isGuessed) {
        let described: Opening
        try {
          described = describedOpening(guessedFrom, await describing)
        } catch (error) {
          if (currentResumeTarget()) this.workspace.closeTab(tabId)
          throw error
        }
        ;({ defaultDir, workingDirectory } = openingFolders(described.meta))
        threadProvider = described.meta.provider ?? provider
        const describedSession = currentResumeTarget()
        if (describedSession) {
          const thread = { provider: threadProvider, model: described.meta.model, reasoningEffort: described.meta.reasoningEffort }
          applyDescribedOpening(describedSession, described, workingDirectory, this.workspace.config.threadRunFor(thread, describedSession.run))
          if (!background && this.workspace.settings.activeAgent !== threadProvider) {
            this.workspace.config.followActiveSessionAgent(threadProvider)
          }
        }
      }
      const identityPending = api.gitIdentity
        ? api.gitIdentity(defaultDir).catch(() => null)
        : Promise.resolve(null)
      const taskFolderPending = isTaskFolderPath(defaultDir) ? api.taskFolderOf(defaultDir).catch(() => null) : Promise.resolve(null)
      const transcriptArgs = { sessionId: resumedSessionId, loadPath: firstPage.projectPath, displayCwd: workingDirectory,
        provider: threadProvider, ctx: this.workspace.ctxFor(tabId), turnLimit: INITIAL_HISTORY_TURNS }
      const transcript = await loadSessionTranscript(this.workspace, { ...transcriptArgs, history })
      const loadedPage = await history
      const pageTurn = loadedPage.runningTurnStartedAt
      const earlyAttachFailure = pageTurn === undefined ? undefined : await runtimeAttach

      const session = currentResumeTarget()
      if (session) {
        const alreadyPaintedSame = canReusePaintedPage(seeded.page, loadedPage, pageTurn)
        if (!alreadyPaintedSame) {
          session.messages.splice(0, session.messages.length, ...transcript.messages)
          this.workspace.eventReducer.rebuildAgentConversations(session)
        }
        if (earlyAttachFailure !== undefined && watchedTurn === pageTurn) this.workspace.eventReducer.releaseEvents(resumedSessionId)
        session.progress = transcript.progress
        session.historyTruncated = transcript.truncated
        session.historyCursor = transcript.before
        session.historyPendingMessages = transcript.pendingMessages
        session.loadingHistory = false
        measureOpenStep('transcriptApplied', openedAt, { sessionId: resumedSessionId, tabId })
        if (transcript.endsInRefusedLogin) this.workspace.offerSignInAgain(session.id, session)

        void (async () => {
          const [identity, taskFolder] = await Promise.all([identityPending, taskFolderPending])
          const restoredSession = currentResumeTarget()
          if (!restoredSession) return
          const standsInForPlainMember = !!taskFolder && !taskFolder.primaryIsWorktree
          const worktreePath = isSolusWorktreePath(defaultDir) && !standsInForPlainMember ? defaultDir : undefined
          if (taskFolder && standsInForPlainMember) restoredSession.run.location = workInStandIn(restoredSession.run.location, taskFolder.primaryPath)
          this.workspace.lifecycle.recomputeChangedFiles(tabId)
          const gitContext = gitCheckoutFromState(identity, worktreePath)
          const restoredPlace = workingPlace(restoredSession.run)
          if (restoredPlace) restoredSession.run.location = adoptGit(restoredSession.run.location, restoredPlace, gitContext)
          if (gitContext) restoredSession.readOnlyReason = null
          await this.workspace.environment.registerEnvironment(this.workspace, tabId, worktreePath ?? workingDirectory, gitContext)
          if (!currentResumeTarget()) return
          let environmentRefresh: Promise<GitRefreshResult> | null = null
          if (worktreePath && !gitContext) {
            if (restoredPlace) restoredSession.run.location = adoptGit(restoredSession.run.location, restoredPlace, null)
            restoredSession.readOnlyReason = 'This session is read-only because its worktree no longer exists.'
          } else {
            environmentRefresh = this.workspace.environment.refreshEnvironment(this.workspace, { sourceId: tabId, level: 'full', force: false })
          }

          void this.workspace.lifecycle.refreshPluginCommands(workingDirectory, tabId)
          await Promise.all(transcript.planIds.map((planId) => this.workspace.planStore.hydrateAnnotations(planId)))

          if (environmentRefresh) await environmentRefresh
          if (worktreePath && gitContext && currentResumeTarget()) {
            await this.workspace.lifecycle.hydrateChangedFilesFromDiff(tabId)
          }
        })().catch((error) => console.warn("Session environment refresh failed", error))
      }

      const attachFailure = earlyAttachFailure !== undefined ? earlyAttachFailure : await runtimeAttach
      await fitTranscriptToWatch(this.workspace, tabId, currentResumeTarget(), { pageTurn, watchedTurn }, { ...firstPage, provider: threadProvider }, transcriptArgs)
      if (attachFailure) throw attachFailure
    } finally {
      this.workspace.eventReducer.releaseEvents(resumedSessionId)
      const session = currentResumeTarget()
      if (session) session.loadingHistory = false
    }

    if (intoTabId) requestInputFocus({ tabId })
    track('session_resumed', {})
    return tabId
  }

  async settleStandIn(sessionId: string): Promise<void> {
    const session = this.workspace.sessions.byId[sessionId]
    if (!session || !startsWorktree(session.run) || checkoutGit(session.run) || !codebaseOf(session.run)) return
    const api = serverConnections.apiFor(runHost(session.run))
    const record = (await api.describeSession(sessionId).catch(() => null))?.meta
    if (!record?.cwd || !isTaskFolderPath(record.cwd)) return
    const taskFolder = await api.taskFolderOf(record.cwd).catch(() => null)
    if (!taskFolder || taskFolder.primaryIsWorktree || this.workspace.sessions.byId[sessionId] !== session || checkoutGit(session.run)) return
    session.run.location = workInStandIn(session.run.location, taskFolder.primaryPath)
  }

  private async openFromRecordHome(sessionId: string, serverId: string): Promise<string> {
    const tabId = await this.openCloudSession(sessionId)
    if (tabId) return tabId
    this.workspace.openSessionRecord(sessionId, serverId)
    return ''
  }

  async openCloudSession(sessionId: string): Promise<string | null> {
    const listed = sessionListStore.listed(sessionId)
    if (!listed || !opensFromCloudCopy(listed)) return null
    const openTabId = findOpenTabForSession(sessionId, this.workspace.tabs, this.workspace.sessions.byId, this.workspace.tabOrder)
    if (openTabId) {
      this.workspace.selectTab(openTabId, 'click')
      return openTabId
    }
    const machineServerId = machineOf(listed)
    const serverId = machineServerId ?? hosts.runOn?.id ?? null
    if (!serverId) {
      if (listed.cloudOnly) toasts.error('Connect a machine to continue this session')
      return null
    }
    const provider = listed.opensWith.provider ?? this.workspace.settings.activeAgent
    const tabId = await this.workspace.createTab(NEW_CHAT_DIRECTORY, {
      activate: true,
      gitContext: null,
      gitInitialization: 'skip',
      skipPluginCommands: true,
      worktreeRequested: false,
      serverId,
      thread: { provider, model: sessionListStore.cloud.modelOf(sessionId) },
    })
    const session = this.workspace.sessionFor(tabId)
    if (!session) return null
    session.threadProvider = provider
    session.agentSessionId = sessionId
    session.title = listed.title ?? 'Session'
    session.organizationId = listed.cloudOnly ? null : listed.organizationId ?? null
    if (listed.role) rememberRoles(serverId, [{ kind: 'session', id: sessionId, role: listed.role }])
    this.workspace.adoptSessionId(tabId, sessionId)
    this.workspace.revealConversation()
    if (!listed.cloudOnly && !machineServerId) session.readOnlyReason = RUNNER_NOT_HERE_READ_ONLY_REASON
    else this.workspace.runHosts.opened(tabId)
    requestInputFocus({ tabId })
    return tabId
  }

  async openTaskSession(task: Issue): Promise<void> {
    this.taskOpenCount++
    const model = this.workspace.issuesStore.get(task.id)
    const taskServerId = model.serverId ?? undefined
    const inputBar = this.workspace.activeCheckout
    const inputBarProjectKey = inputBar ? projectsStore.projectKeyFor(inputBar.serverId, inputBar.projectRoot) : null
    const projectKey = guessTaskProject(
      model,
      (repositoryKey) => projectsStore.checkoutsOf(repositoryKey)
        .some((checkout) => serversStore.readinessFor(checkout.serverId).readiness === 'ready'),
      inputBarProjectKey,
    )
    if (projectKey && taskServerId) {
      const preferredServerId = projectKey === inputBarProjectKey ? inputBar?.serverId : undefined
      this.openRepositoryDraft(projectKey, { taskId: task.id, taskServerId }, preferredServerId)
    } else {
      this.workspace.drafts.openSessionDraft({ taskId: task.id, taskServerId, target: 'leading', serverId: taskServerId }, '~')
    }
    requestInputFocus()
  }

  private get runOnHosts(): RunOnHost[] {
    return serversStore.executionServers.map((host) => ({
      serverId: host.id,
      online: host.readiness === 'ready',
      cloud: hostIsCloud(host),
      hasManagedCompute: hostHasManagedCompute(host),
    }))
  }

  moveToRunOnHost(run: RunConfig): void {
    const place = checkoutPlace(run)
    const directory = place && (checkoutGit(run)?.repoRoot ?? place.path)
    if (!place || isChat(directory)) {
      const host = this.runOnHosts.find((candidate) => candidate.online)
      if (!host) return
      run.location = newChatLocation(host.serverId)
      return
    }
    if (!directory || directory === '~') return
    const choice = chooseRunOnHost(
      projectsStore.checkoutsOf(projectsStore.projectKeyFor(place.serverId, directory)),
      this.runOnHosts,
    )
    if (!choice?.path) return
    run.location = folderLocation({ serverId: choice.serverId, path: choice.path }, { codebaseId: codebaseOf(run), noCodebase: refusesCodebase(run) || undefined })
  }

  repositoryRunOn(repositoryKey: string, preferredServerId?: string): RunOnChoice | null {
    return chooseRunOnHost(projectsStore.checkoutsOf(repositoryKey), this.runOnHosts, preferredServerId)
  }

  openRepositoryDraft(
    projectKey: string | null,
    task?: { taskId: string; taskServerId: string },
    preferredServerId?: string,
    target: OpenTarget | undefined = 'leading',
  ): SessionDraft {
    const choice = projectKey ? this.repositoryRunOn(projectKey, preferredServerId) : null
    const open = (options: CreateTabOptions, cwd: string): SessionDraft => target
      ? this.workspace.drafts.openSessionDraft({ ...options, target }, cwd)
      : this.workspace.drafts.createSessionDraft(options, cwd)
    if (choice?.path) return open({ ...task, serverId: choice.serverId }, choice.path)
    const draft = open({ ...task }, choice ? '~' : (projectKey ?? '~'))
    if (choice && projectKey && isRepositoryKey(projectKey)) {
      draft.moveTo(dispatchTo(draft.run.location, choice.serverId, projectKey))
    }
    return draft
  }

  async openTaskLinkedSession(task: Issue): Promise<void> {
    const opening = ++this.taskOpenCount
    const stillWanted = () => opening === this.taskOpenCount
    const links = this.workspace.issuesStore.get(task.id).sessions
    const link = links?.[links.length - 1]
    if (!link?.sessionId) {
      await this.openTaskSession(task)
      return
    }

    const ownerServerId = await this.workspace.issuesStore.get(task.id).ownerHost()
    if (!ownerServerId || !stillWanted()) return
    const sessionServerId = serverConnections.resolveId(link.executionServerId ?? ownerServerId)
    const openTab = findOpenTabForSession(
      link.sessionId,
      this.workspace.tabs,
      this.workspace.sessions.byId,
      this.workspace.tabOrder,
      undefined,
      sessionServerId,
    )
    if (openTab) this.workspace.selectTab(openTab, 'click')
    else {
      const meta = await readSessionMeta(sessionServerId, link.sessionId)
      if (!meta || !stillWanted()) return
      await this.resumeSession(meta, { stillWanted })
    }
    if (stillWanted()) requestInputFocus()
  }
}
