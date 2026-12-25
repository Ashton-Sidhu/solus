import { materializeStartupTranscript } from './startup-session'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { afterPaint } from '../../lib/after-paint'
import { startupTranscript } from './startup-transcript'
import type { SessionLoadTarget } from '@solus/client-core/session-loader'
import { defaultContextWindowFor, isSessionBusyStatus, PERMISSION_MODES, type Message, type ModelConfig, type RunConfig, type Session, type SessionDescription, type SessionMeta, type WatchSessionResult } from '@solus/contracts/types'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { makePrompt, makeSession, makeTab } from './session.factories'
import { taskTargetFrom } from './session-draft.svelte'
import { fitTranscriptToWatch } from './running-turn-fit'
import { applyRuntimeConfig, followThreadProvider, nextMsgId, parentSessionIdOf } from './session.utils'
import { initDraftState, loadCachedStart, loadDrafts, loadPersistedSessionDrafts, loadPersistedTabs, type PersistedTab, type PersistedTabs, type TabDrafts } from './tab-persistence'
import type { WorkspaceContext } from './workspace.context.svelte'
import { readSessionMeta } from '@solus/client-core/session-meta'
import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../hosts/hosts.svelte'
import { sessionListStore } from './session-list.store.svelte'
import { isSolusApiId } from '@solus/contracts/uplink'
import { CLOUD_COPY_READ_ONLY_REASON, GONE_MACHINE_READ_ONLY_REASON, LOCAL_HOST_OFF_READ_ONLY_REASON, RUNNER_NOT_HERE_READ_ONLY_REASON, knownHostsAreAuthoritative } from './machine-references'
import { z } from 'zod'
import { checkoutGit, checkoutPlace, folderLocation, homeHost, runDirectoryName, isNewChat, remapHosts, runHost, savedLocation } from './run-location'

const permissionModeSchema = z.enum(PERMISSION_MODES).catch('full-access')

interface RestoredHydrationState {
  pending: Map<string, PersistedTab>
  running: Map<string, Promise<void>>
  hasStartedMetadataReads: boolean
}

export class SessionBootstrap {
  private materialized = false
  private snapshot: PersistedTabs | null = null
  private hydration: RestoredHydrationState | null = null

  constructor(private readonly workspace: WorkspaceContext) {}

  private async hydrateRestoredTab(tabId: string): Promise<void> {
    const state = this.hydration
    if (!state) return
    const snapTab = state.pending.get(tabId)
    if (!snapTab) return
    const existing = state.running.get(tabId)
    if (existing) return existing

    const hydration = hydrateTab(this.workspace, snapTab)
      .then((applied) => {
        if (applied) state.pending.delete(tabId)
      })
      .finally(() => {
        state.running.delete(tabId)
      })
    state.running.set(tabId, hydration)
    return hydration
  }

  isRestorePending(tabId: string): boolean {
    return this.hydration?.pending.has(tabId) ?? false
  }

  prioritizeTabHydration(tabId: string): void {
    if (!this.hydration?.pending.has(tabId)) return
    void this.hydrateRestoredTab(tabId).catch(() => null)
  }

  materializeTabs(): void {
    if (this.materialized) return
    this.materialized = true
    const ctx = this.workspace
    const snapshot = loadPersistedTabs()
    const drafts = loadDrafts()
    this.snapshot = snapshot
    this.hydration = null
    initDraftState(drafts)
    const persistedDrafts = loadPersistedSessionDrafts()
    if (persistedDrafts) ctx.drafts.restoreSessionDrafts(persistedDrafts)
    ctx.router.restoreStrips(snapshot?.strips)
    if (!snapshot?.tabs?.length) {
      const hasCurrentDraftSnapshot = ctx.drafts.sessionDrafts.size > 0
      if (drafts) ctx.activeInput.text = drafts.activeInputText
      this.restoreLocation(snapshot?.location)
      const destination = ctx.router.destination
      const hasVisibleDraft = destination.name === 'draft' && ctx.drafts.sessionDrafts.has(destination.params.draftId)
      if (!hasVisibleDraft && destination.name === 'chat') {
        let latestDraftId: string | null = null
        for (const draftId of ctx.drafts.sessionDrafts.keys()) latestDraftId = draftId
        if (latestDraftId) ctx.drafts.openDraft(latestDraftId)
      }
      seedSessionDraft(ctx)
      if (!hasCurrentDraftSnapshot && ctx.activeInput.text) {
        let latestDraftId: string | null = null
        for (const draftId of ctx.drafts.sessionDrafts.keys()) latestDraftId = draftId
        const draft = latestDraftId ? ctx.drafts.sessionDrafts.get(latestDraftId) : undefined
        if (draft?.isEmpty) {
          draft.prompt.text = ctx.activeInput.text
          ctx.activeInput.text = ''
        }
      }
      ctx.lifecycle.hydrating = false
      return
    }
    _materializeTabs(ctx, snapshot.tabs, snapshot.tabOrder, snapshot.activeTabId, drafts)
    this.restoreLocation(snapshot.location)
    materializeStartupTranscript(ctx, snapshot)
    seedSessionDraft(ctx)
    ctx.lifecycle.hydrating = false
  }

  restoreLocation(serialized: string | undefined): void {
    if (!serialized) return
    this.workspace.router.enter(serialized, { replace: true })
    this.reconcileReloadLocation()
  }

  reconcileReloadLocation(): void {
    const ctx = this.workspace
    const hasRestoredTab = ctx.tabOrder.some((tabId) => !!ctx.tabs[tabId])
    ctx.router.closeSurfacesWhere((ref) =>
      (ref.name === 'chat' && !!ref.params.sessionId && !ctx.tabIdForSession(ref.params.sessionId))
      || (ref.name === 'draft' && !ctx.drafts.sessionDrafts.has(ref.params.draftId)))
    const destination = ctx.router.destination
    if (destination.name === 'draft' && (hasRestoredTab || !ctx.drafts.sessionDrafts.has(destination.params.draftId))) {
      ctx.router.closePane(ctx.router.leadingPane.id)
    }
  }

  async bootstrapRuntimeTabs(): Promise<void> {
    if (!this.materialized) this.materializeTabs()
    if (!this.snapshot?.tabs?.length) return
    const snapshot = this.snapshot
    const ctx = this.workspace

    let state = this.hydration
    if (!state) {
      state = {
        pending: new Map(snapshot.tabs.map((snapTab) => [snapTab.tabId, snapTab])),
        running: new Map(),
        hasStartedMetadataReads: false,
      }
      this.hydration = state
    }

    if (!ctx.tabs[ctx.activeTabId]) {
      ctx.activeTabId = ctx.tabOrder.find((tabId) => ctx.tabs[tabId]) ?? ''
    }
    ctx.pruneTabOrder()
    const activeHydration = ctx.activeTabId ? this.hydrateRestoredTab(ctx.activeTabId) : Promise.resolve()
    const surfaceTabId = ctx.chatSurfaceTabId
    if (surfaceTabId) void this.hydrateRestoredTab(surfaceTabId).catch(() => null)
    void afterPaint().then(() => startRestoredMetadataReads(ctx, snapshot.tabs, state))
    await activeHydration
  }

  private async reloadConversation(tabId: string, session: Session): Promise<WatchSessionResult | undefined> {
    const ctx = this.workspace
    if (!session.agentSessionId || ctx.cloudTranscripts.shows(session.id)) return undefined
    const serverId = runHost(session.run)
    const displayCwd = runDirectoryName(session.run)
    let watched: WatchSessionResult | undefined
    ctx.eventReducer.holdEvents(session.id, serverId)
    try {
      // The host still sends this client live events, and a new watch replays the running turn: without this they show twice.
      await ctx.apiFor(tabId).unwatchSession(session.id)
      ctx.eventReducer.dropHeldEvents(session.id)
      await ctx.sessionLoader.load({
        tabId,
        target: {
          sessionId: session.id,
          serverId,
          source: 'host',
          provider: session.threadProvider ?? session.run.provider ?? ctx.settings.activeAgent,
          projectPath: checkoutGit(session.run)?.worktreePath || displayCwd,
        },
        displayCwd,
        openSession: true,
        allowCachedSeed: false,
        isCurrent: () => ctx.sessionFor(tabId) === session,
        applyMessages: (target, messages) => replaceHydratedMessages(target, messages),
        onOpened: (opened) => { watched = opened.resumedWatch },
      })
    } catch (error) {
      console.warn('[Solus] The conversation did not reload after a reconnect.', error)
    } finally {
      ctx.eventReducer.releaseEvents(session.id)
    }
    return watched
  }

  async resyncRuntime(serverId?: string): Promise<void> {
    const ctx = this.workspace
    const tabIds = ctx.tabOrder.filter((tabId) => !serverId || runHost(ctx.sessionFor(tabId)?.run) === serverId)
    for (const tabId of tabIds) {
      const sessionId = ctx.tabs[tabId]?.sessionId
      if (!sessionId) continue
      const session = ctx.sessions.byId[sessionId]
      if (session) session.isStreamingText = false
      delete ctx.lifecycle.turnSnapshots[sessionId]
    }
    const sessionIds = [...new Set(tabIds.map((tabId) => ctx.tabs[tabId]?.sessionId).filter(Boolean))]
    await Promise.all(sessionIds.map(async (sessionId) => {
      const session = ctx.sessions.byId[sessionId]
      const tabId = ctx.tabIdsForSession(sessionId)[0]
      if (!session || !tabId || session.forked || this.isRestorePending(tabId)) return

      const api = ctx.apiFor(tabId)
      const watched = await this.reloadConversation(tabId, session)
        ?? await api.watchSession({ sessionId, attachRuntime: true }).catch(() => null)
      if (!watched) return
      if (watched.view && ctx.apiFor(tabId) === api) sessionListStore.adoptReadState(runHost(session.run), sessionId, watched.view)
      if (watched.execution) ctx.sessions.adoptExecution(runHost(session.run), sessionId, watched.execution)
      ctx.applyWatchReply(session, watched)

      void ctx.queue.refresh(tabId).catch(() => null)

      const environmentRefresh = ctx.environment.refreshEnvironment(ctx, { sourceId: tabId, level: 'status', force: false }).catch(() => null)

      const info = watched.runtime ?? null
      ctx.applyRuntimeAttach(tabId, info)
      if (!info && session.agentSessionId) {
        session.status = 'idle'
        session.rateLimitInfo = null
      }
      await environmentRefresh
    }))
  }
}

export function replaceHydratedMessages(session: Pick<Session, 'messages'>, hydrated: Message[]): void {
  const hydratedIds = new Set(hydrated.map((message) => message.id))
  const newestHydrated = hydrated.at(-1)?.timestamp ?? -Infinity
  const liveActivity = session.messages.filter((message) =>
    message.activity && !hydratedIds.has(message.id) && message.timestamp >= newestHydrated)
  session.messages.splice(0, session.messages.length, ...hydrated, ...liveActivity)
}

function seedSessionDraft(ctx: WorkspaceContext): void {
  if (ctx.hasOpenTabs()) return
  if (ctx.drafts.sessionDrafts.size > 0) return
  ctx.drafts.openSessionDraft({ reveal: false })
}

function restoredModelConfig(snapTab: PersistedTab): ModelConfig {
  const modelConfig = { ...snapTab.modelConfig }
  modelConfig.contextWindow ??= defaultContextWindowFor(snapTab.provider, modelConfig.modelId)
  return modelConfig
}

export function applyRestoredSessionMeta(session: Session, meta: SessionMeta): void {
  if (meta.status) session.status = meta.status
  followThreadProvider(session, meta.provider)
  const followsThread = session.run.provider === meta.provider
  if (followsThread && meta.model && meta.model !== 'auto') {
    session.run.modelConfig.modelId = meta.model
  }
  if (followsThread && meta.reasoningEffort) session.run.modelConfig.reasoningEffort = meta.reasoningEffort
  session.startedBy = meta.startedBy
  session.parentSessionId = parentSessionIdOf(meta) ?? session.parentSessionId
  if (meta.organizationId) session.organizationId = meta.organizationId
  session.currentTurnStartedAt = isSessionBusyStatus(session.status)
    ? meta.currentTurnStartedAt ?? session.currentTurnStartedAt
    : null
}

function _materializeTabs(
  ctx: WorkspaceContext,
  persistedTabs: PersistedTab[],
  tabOrder: string[],
  activeTabId: string,
  drafts: TabDrafts | null,
): void {
  const knownHosts = hostCatalog.hosts()
  for (const snapTab of persistedTabs) {
    let tab = ctx.tabs[snapTab.tabId]
    let session = tab ? ctx.sessions.byId[tab.sessionId] : undefined
    const draftText = drafts?.tabs[snapTab.tabId] ?? ''

    if (!tab || !session) {
      const reidentify = (serverId: string, hostId: string | undefined): string =>
        hostId
          ? knownHosts.find((server) => server.hostId === hostId)?.id ?? serverId
          : serverId
      const saved = snapTab.location
      const location = savedLocation(remapHosts(saved, (serverId) =>
        serverId === runHost(snapTab)
          ? reidentify(serverId, snapTab.serverHostId)
          : reidentify(serverId, snapTab.projectHostId)))
      const serverId = runHost({ location })
      const run: Partial<RunConfig> = {
        location: isNewChat({ location }) || checkoutPlace({ location })?.path
          ? location
          : folderLocation({ serverId, path: machineProjectPath(serverId) || NEW_CHAT_DIRECTORY }),
        provider: snapTab.provider,
        permissionMode: permissionModeSchema.parse(snapTab.permissionMode),
      }
      if (snapTab.modelConfig && snapTab.modelConfig.modelId !== 'auto') run.modelConfig = restoredModelConfig(snapTab)
      const overrides: NonNullable<Parameters<typeof makeSession>[1]> = {
        agentSessionId: snapTab.agentSessionId,
        forked: !!snapTab.pendingFork,
        forkSourceSessionId: snapTab.pendingFork?.sourceSessionId ?? null,
        forkExcludeLatestTurn: snapTab.pendingFork?.excludeLatestTurn ?? false,
        forkedFromSessionId: snapTab.forkedFromSessionId ?? null,
        messages: snapTab.pendingFork?.messages ?? [],
        handoffFrom: snapTab.handoffFrom ? { ...snapTab.handoffFrom } : undefined,
        status: snapTab.pendingFork ? 'idle' : snapTab.status ?? 'idle',
        currentTurnStartedAt: snapTab.currentTurnStartedAt ?? null,
        startedAt: snapTab.startedAt ?? null,
        lastSentAt: snapTab.lastSentAt ?? null,
        run,
        task: taskTargetFrom(snapTab),
        terminalFailure: snapTab.terminalFailure
          ? { ...snapTab.terminalFailure }
          : null,
        contextUsage: snapTab.contextUsage ? { ...snapTab.contextUsage } : null,
        organizationId: snapTab.organizationId,
        loadingHistory: !snapTab.pendingFork && snapTab.tabId === activeTabId && !!(snapTab.agentSessionId || snapTab.handoffFrom),
      }
      if (snapTab.sessionId) overrides.id = snapTab.sessionId
      session = makeSession(ctx.settings, overrides)
      session.title = snapTab.title || 'New Tab'
      session.titleCustom = snapTab.titleCustom ?? false
      if (session.titleCustom && (!snapTab.agentSessionId || snapTab.pendingFork)) ctx.metadata.unsavedTitleSessionIds.add(session.id)
      tab = makeTab(session.id, { id: snapTab.tabId })
      session.prompt = makePrompt({ text: draftText })
      ctx.sessions.byId[session.id] = session
      ctx.tabs[tab.id] = tab
    } else if (draftText) {
      session.prompt.text = draftText
    }
  }

  for (const tabId of tabOrder) {
    if (ctx.tabs[tabId] && !ctx.tabOrder.includes(tabId)) ctx.tabOrder.push(tabId)
  }
  for (const tabId of Object.keys(ctx.tabs)) {
    if (!ctx.tabOrder.includes(tabId)) ctx.tabOrder.push(tabId)
  }

  if (ctx.tabs[activeTabId]) ctx.activeTabId = activeTabId
}

function startRestoredMetadataReads(
  ctx: WorkspaceContext,
  persistedTabs: PersistedTab[],
  state: RestoredHydrationState,
): void {
  if (state.hasStartedMetadataReads) return
  state.hasStartedMetadataReads = true

  for (const snapTab of persistedTabs) {
    if (!snapTab.agentSessionId || snapTab.pendingFork) continue
    const sourceServerId = runHost(ctx.sessionFor(snapTab.tabId)?.run) ?? runHost(snapTab)
    const serverId = serverConnections.resolveId(sourceServerId)
    void readSessionMeta(serverId, snapTab.agentSessionId)
      .then((meta) => {
        const tab = ctx.tabs[snapTab.tabId]
        const session = tab ? ctx.sessions.byId[tab.sessionId] : undefined
        if (session?.agentSessionId !== snapTab.agentSessionId || !meta) return
        applyRestoredSessionMeta(session, meta)
        if (isSessionBusyStatus(session.status)) ctx.bootstrap.prioritizeTabHydration(snapTab.tabId)
      })
      .catch(() => null)
  }
}



export function hydrateTabOnGoneMachine(session: Session): boolean {
  const isTurnedOff = serverConnections.isLocalHostOff(runHost(session.run))
  session.loadingHistory = false
  if (!isTurnedOff && !knownHostsAreAuthoritative()) return false
  session.readOnlyReason = isTurnedOff ? LOCAL_HOST_OFF_READ_ONLY_REASON : GONE_MACHINE_READ_ONLY_REASON
  return true
}

function machineProjectPath(serverId: string | undefined): string | undefined {
  if (!serverId) return undefined
  return hosts.get(serverId)?.machineInfo?.projectPath ?? loadCachedStart(serverId)?.projectPath
}

async function hydrateTab(ctx: WorkspaceContext, snapTab: PersistedTab): Promise<boolean> {
  const tab = ctx.tabs[snapTab.tabId]
  const session = tab ? ctx.sessions.byId[tab.sessionId] : undefined
  if (!tab || !session || session.forked || snapTab.pendingFork) return true
  if (serverConnections.presenceOf(runHost(session.run)) === 'gone') return hydrateTabOnGoneMachine(session)
  if (snapTab.runnerNotHere) {
    session.loadingHistory = false
    if (!isSolusApiId(runHost(session.run))) {
      session.readOnlyReason = RUNNER_NOT_HERE_READ_ONLY_REASON
      return true
    }
    session.readOnlyReason = CLOUD_COPY_READ_ONLY_REASON
    const machineId = sessionListStore.cloud.machineFor(session.id)
    if (machineId && serverConnections.readinessFor(machineId).readiness === 'ready') ctx.runHosts.continueCloudCopy(snapTab.tabId, machineId)
    return true
  }

  const api = ctx.apiFor(snapTab.tabId)
  const snapshotProvider = snapTab.provider ?? ctx.settings.activeAgent
  const displayCwd = runDirectoryName(snapTab) || machineProjectPath(runHost(session.run)) || NEW_CHAT_DIRECTORY
  const loadPath = checkoutGit(snapTab)?.worktreePath || displayCwd
  const hostId = runHost(session.run)
  const loadTarget: SessionLoadTarget = {
    sessionId: session.id,
    serverId: hostId,
    source: 'host',
    provider: snapshotProvider,
    projectPath: loadPath,
  }
  const pageRequest = ctx.sessionLoader.requestFor(loadTarget, { allowCold: true })
  const usesCombinedOpen = !!snapTab.agentSessionId
  let combinedDescription: SessionDescription | undefined
  let combinedWatch: WatchSessionResult | undefined
  let watching: Promise<WatchSessionResult> | undefined
  if (usesCombinedOpen) {
    ctx.eventReducer.holdEvents(session.id, hostId)
    session.loadingHistory = session.messages.length === 0
  }
  const history = snapTab.agentSessionId
    ? ctx.sessionLoader.fetchPage(loadTarget, {
        turnLimit: pageRequest.turnLimit,
        openSession: true,
        onOpened: (opened) => {
          combinedDescription = opened.openingDescription
          combinedWatch = opened.resumedWatch
        },
      }).page
    : undefined
  void history?.catch(() => null)
  const seeded = snapTab.agentSessionId && session.messages.length === 0 && !isSessionBusyStatus(session.status)
    ? ctx.sessionLoader.seedCached({
        tabId: snapTab.tabId,
        target: loadTarget,
        request: pageRequest,
        displayCwd,
        targetSession: session,
        applyMessages: (target, messages) => replaceHydratedMessages(target, messages),
        onApplied: () => startupTranscript.markApplied(snapTab.tabId),
      })
    : { page: null }
  let handoff: SessionDescription['lineage'] = null
  if (usesCombinedOpen) {
    try {
      await history
    } catch (error) {
      ctx.eventReducer.releaseEvents(session.id)
      session.loadingHistory = false
      throw error
    }
    if (ctx.sessionFor(snapTab.tabId) !== session) {
      if (combinedWatch) void api.unwatchSession(session.id).catch(() => {})
      ctx.eventReducer.releaseEvents(session.id)
      session.loadingHistory = false
      return false
    }
    handoff = combinedDescription?.lineage ?? null
    if (combinedWatch) {
      ctx.applyWatchReply(session, combinedWatch)
      watching = Promise.resolve(combinedWatch)
    }
  } else {
    handoff = (await api.describeSession(session.id).catch(() => null))?.lineage ?? null
    if (ctx.sessionFor(snapTab.tabId) !== session) return false
  }
  const activeMember = handoff?.active
  if (activeMember) {
    session.handoffPending = !activeMember.providerSessionId
    followThreadProvider(session, activeMember.provider)
    session.agentSessionId = activeMember.providerSessionId
  }
  if (!watching && session.agentSessionId) {
    ctx.eventReducer.holdEvents(session.id, hostId)
    watching = api.watchSession({ sessionId: session.id, attachRuntime: true })
    void watching.then((watched) => {
      if (ctx.sessionFor(snapTab.tabId) === session) ctx.applyWatchReply(session, watched)
    }, () => null)
  }

  if (snapTab.agentSessionId || handoff) {
    const provider = activeMember?.provider ?? snapshotProvider
    const tabId = snapTab.tabId
    session.loadingHistory = session.messages.length === 0
    let isPageRead = false
    try {
      const shouldApply = () => {
        const t = ctx.tabs[tabId]
        if (!t) return false
        const s = ctx.sessions.byId[t.sessionId]
        return s === session
      }
      const loadedPage = history
        ? await history
        : await ctx.sessionLoader.fetchPage({ ...loadTarget, provider }, { turnLimit: pageRequest.turnLimit }).page
      if (!shouldApply()) return false
      const pageTurn = loadedPage.runningTurnStartedAt
      const watchedEarly = pageTurn === undefined ? undefined : await watching?.catch(() => null)
      if (!shouldApply()) return false
      const applied = await ctx.sessionLoader.applyLoadedPage({
        tabId,
        target: { ...loadTarget, provider },
        request: { ...pageRequest, provider },
        displayCwd,
        loadedPage,
        seeded,
        isCurrent: shouldApply,
        applyMessages: (target, messages) => replaceHydratedMessages(target, messages),
        onApplied: (target) => {
          if (target.messages.length > 0) ctx.cloudTranscripts.release(target.id)
          startupTranscript.markApplied(tabId)
        },
      })
      const t = ctx.tabs[tabId]
      const s = t ? ctx.sessions.byId[t.sessionId] : undefined
      if (s && applied) {
        ctx.lifecycle.recomputeChangedFiles(tabId)
        for (const planId of applied.planIds) void ctx.planStore.hydrateAnnotations(planId)
        if (applied.endsInRefusedLogin) ctx.offerSignInAgain(s.id, s)
      }
      if (watchedEarly && watchedEarly.runningTurnStartedAt === pageTurn) ctx.eventReducer.releaseEvents(session.id)
      isPageRead = true
      if (
        s &&
        snapTab.terminalFailure &&
        !s.messages.some(
          (message) =>
            message.role === 'system' &&
            message.content === snapTab.terminalFailure?.content,
        )
      ) {
        s.messages.push({
          id: nextMsgId(),
          role: 'system',
          content: snapTab.terminalFailure.content,
          timestamp: snapTab.terminalFailure.timestamp,
        })
      }
    } finally {
      if (!isPageRead) ctx.eventReducer.releaseEvents(session.id)
      const t = ctx.tabs[tabId]
      const s = t ? ctx.sessions.byId[t.sessionId] : undefined
      if (s === session) s.loadingHistory = false
    }
  }

  void afterPaint().then(async () => {
    if (ctx.sessionFor(snapTab.tabId) !== session) return
    const environmentRefresh = ctx.environment.refreshEnvironment(ctx, { sourceId: snapTab.tabId, level: 'details', force: false }).catch(() => null)
    const taskHydration = ctx.issuesStore.ensureSessionBinding(session.id, homeHost(snapTab)).catch(() => null)
    await Promise.all([environmentRefresh, taskHydration])
  })

  if (watching) {
    let watched: WatchSessionResult
    try {
      watched = await watching
      const pageTurn = (await history?.catch(() => null))?.runningTurnStartedAt
      const provider = activeMember?.provider ?? snapshotProvider
      if (history && ctx.sessionFor(snapTab.tabId) === session) {
        await fitTranscriptToWatch(ctx, snapTab.tabId, session, { pageTurn, watchedTurn: watched.runningTurnStartedAt },
          { ...pageRequest, provider },
          { sessionId: session.id, loadPath, displayCwd, provider, ctx: ctx.ctxFor(snapTab.tabId), turnLimit: pageRequest.turnLimit })
      }
    } finally {
      ctx.eventReducer.releaseEvents(session.id)
    }
    if (watched.view && ctx.sessionFor(snapTab.tabId) === session) sessionListStore.adoptReadState(runHost(session.run), session.id, watched.view)
    if (watched.execution) ctx.sessions.adoptExecution(runHost(session.run), session.id, watched.execution)
    const info = watched.runtime ?? null
    if (info && session) {
      applyRuntimeConfig(session, info)
      session.status = info.status
      session.rateLimitInfo = info.rateLimitInfo
      session.backgroundWorkRunning = !!info.backgroundWorkRunning
      session.backgroundTasks = info.backgroundTasks
      if (info.handoffFrom) session.handoffFrom = info.handoffFrom
      ctx.lifecycle.reconcileQueuedPrompts(snapTab.tabId, info.queuedPrompts)
    } else if (info === null && (isSessionBusyStatus(session.status) || session.status === 'background')) {
      session.status = 'idle'
      session.rateLimitInfo = null
    }
    if (info === null) {
      session.backgroundWorkRunning = false
      session.backgroundTasks = undefined
    }
    void ctx.refreshThreadGoal(session.id)
  }

  return true
}
