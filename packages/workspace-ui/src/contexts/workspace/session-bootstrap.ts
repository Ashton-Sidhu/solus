import { materializeStartupTranscript } from './startup-session'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { afterPaint } from '../../lib/after-paint'
import { startupTranscript } from './startup-transcript'
import { INITIAL_HISTORY_TURNS, sessionHistoryReader } from '@solus/client-core/session-history-page'
import type { SessionHistoryPageRequest } from '@solus/contracts/session-history'
import { defaultContextWindowFor, isSessionBusyStatus, PERMISSION_MODES, type Message, type ModelConfig, type RunConfig, type Session, type SessionDescription, type SessionMeta, type WatchSessionResult } from '@solus/contracts/types'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { makePrompt, makeSession, makeTab } from './session.factories'
import { taskTargetFrom } from './session-draft.svelte'
import { loadRestoredSessionTranscript } from './session-transcript'
import { canReusePaintedPage, seedCachedSessionTranscript } from './session-open-cache'
import { fitTranscriptToWatch } from './running-turn-fit'
import { applyRuntimeConfig, followThreadProvider, nextMsgId, parentSessionIdOf } from './session.utils'
import { initDraftState, loadCachedStart, loadDrafts, loadPersistedSessionDrafts, loadPersistedTabs, type PersistedTab, type PersistedTabs, type TabDrafts } from './tab-persistence'
import type { WorkspaceContext } from './workspace.context.svelte'
import { readSessionMeta } from '@solus/client-core/session-meta'
import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../hosts/hosts.svelte'
import { GONE_MACHINE_READ_ONLY_REASON, LOCAL_HOST_OFF_READ_ONLY_REASON, RUNNER_NOT_HERE_READ_ONLY_REASON, knownHostsAreAuthoritative } from './machine-references'
import { z } from 'zod'
import { AUTO_MODEL_ID } from '@solus/contracts/model-routing'
import { checkoutGit, checkoutPlace, folderLocation, homeHost, runDirectoryName, isNewChat, remapHosts, runHost, savedLocation } from './run-location'

const permissionModeSchema = z.enum(PERMISSION_MODES).catch('full-access')

interface RestoredHydrationState {
  pending: Map<string, PersistedTab>
  running: Map<string, Promise<void>>
  hasStartedMetadataReads: boolean
}

/**
 * Owns tab restoration, cold-tab hydration, and reconnect resync state for one
 * workspace (sibling to `SessionOpening`).
 */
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

  /** Hydrate an inactive persisted tab when the user selects it (or it is live). */
  prioritizeTabHydration(tabId: string): void {
    if (!this.hydration?.pending.has(tabId)) return
    // A connection failure leaves the tab pending. Selection, startup retry, or
    // reconnect will call the same operation again; no separate retry path exists.
    void this.hydrateRestoredTab(tabId).catch(() => null)
  }

  /**
   * Synchronous first step: read persisted tabs and drafts from localStorage
   * and materialize tabs into the workspace context so the tab strip paints on
   * the first mounted frame.
   */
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
      if (!session || !tabId || session.forked) return

      if (this.hydration?.pending.has(tabId)) {
        await this.hydrateRestoredTab(tabId).catch(() => null)
        return
      }

      const api = ctx.apiFor(tabId)
      const afterEvent = ctx.eventReducer.cursorOf(sessionId)
      const resumed = afterEvent ? await api.watchSession({ sessionId, attachRuntime: true, afterEvent }).catch(() => null) : null
      const watched = resumed?.resumed ? resumed : await api.watchSession({
        sessionId,
        attachRuntime: true,
      }).catch(() => null)
      if (watched?.execution) ctx.sessions.adoptExecution(runHost(session.run), sessionId, watched.execution)
      // A continuation can change while the host was away; the reply says where it is now.
      if (watched) ctx.continuations.applyWatchReply(session, watched.continuation)

      void ctx.queue.refresh(tabId).catch(() => null)

      const environmentRefresh = ctx.environment.refreshEnvironment(ctx, { sourceId: tabId, level: 'status', force: false }).catch(() => null)

      const info = watched?.runtime ?? null
      if (info) {
        applyRuntimeConfig(session, info)
        session.status = info.status
        session.rateLimitInfo = info.rateLimitInfo
        ctx.lifecycle.reconcileQueuedPrompts(tabId, info.queuedPrompts)
      } else if (session.agentSessionId) {
        session.status = 'idle'
        session.rateLimitInfo = null
      }
      if (session.agentSessionId) void ctx.refreshThreadGoal(session.id)
      await environmentRefresh
    }))
  }
}

/** History hydration replaces the provider transcript wholesale. Preserve an
 * activity row (an agent switch, a decision) that arrived live while a restored
 * tab was still loading: it is newer than the transcript request and would
 * otherwise disappear until the next reload. */
export function replaceHydratedMessages(session: Pick<Session, 'messages'>, hydrated: Message[]): void {
  const hydratedIds = new Set(hydrated.map((message) => message.id))
  const newestHydrated = hydrated.at(-1)?.timestamp ?? -Infinity
  const liveActivity = session.messages.filter((message) =>
    message.activity && !hydratedIds.has(message.id) && message.timestamp >= newestHydrated)
  session.messages.splice(0, session.messages.length, ...hydrated, ...liveActivity)
}

/**
 * A workspace with nothing restored opens onto a draft — the prompt the user was
 * going to write anyway. Nothing is created but the draft itself: no session, no
 * tab, nothing persisted, so an app opened and closed without typing leaves no
 * trace.
 */
function seedSessionDraft(ctx: WorkspaceContext): void {
  if (ctx.hasOpenTabs()) return
  // A restored draft is already the thing the seed would have created.
  if (ctx.drafts.sessionDrafts.size > 0) return
  ctx.drafts.openSessionDraft({ reveal: false })
}

/** Snapshots written before tabs carried a window have `contextWindow: null`,
 *  which would keep those tabs on the provider default forever. Backfill from
 *  the model's profile; an explicit choice already in the snapshot wins. */
function restoredModelConfig(snapTab: PersistedTab): ModelConfig {
  const modelConfig = { ...snapTab.modelConfig }
  modelConfig.contextWindow ??= defaultContextWindowFor(snapTab.provider, modelConfig.modelId)
  return modelConfig
}

/** Apply the lightweight host record that every restored tab reads on startup.
 * This path updates sidebar-visible state only; transcript hydration remains a
 * separate active-first operation and cannot gate these fields on selection. */
export function applyRestoredSessionMeta(session: Session, meta: SessionMeta): void {
  if (meta.status) session.status = meta.status
  // The host's provider owns the thread. An open pick keeps the composer's
  // provider and model; the next send hands over (plans/021).
  followThreadProvider(session, meta.provider)
  const followsThread = session.run.provider === meta.provider
  if (followsThread && meta.model && session.run.modelConfig.modelId !== AUTO_MODEL_ID) {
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

/** Synchronous builder: create tabs/sessions from the snapshot and restore order +
 *  active tab. Pure client-state mutation, no RPC — safe to run before first paint. */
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
      // A host's registry id can change when it is paired again; its
      // installation id does not.
      const reidentify = (serverId: string, installationId: string | undefined): string =>
        installationId
          ? knownHosts.find((server) => server.installationId === installationId)?.id ?? serverId
          : serverId
      const saved = snapTab.location
      const location = savedLocation(remapHosts(saved, (serverId) =>
        serverId === runHost(snapTab)
          ? reidentify(serverId, snapTab.serverInstallationId)
          : reidentify(serverId, snapTab.projectInstallationId)))
      const serverId = runHost({ location })
      const run: Partial<RunConfig> = {
        location: isNewChat({ location }) || checkoutPlace({ location })?.path
          ? location
          : folderLocation({ serverId, path: machineProjectPath(serverId) || NEW_CHAT_DIRECTORY }),
        provider: snapTab.provider,
        permissionMode: permissionModeSchema.parse(snapTab.permissionMode),
      }
      if (snapTab.modelConfig) run.modelConfig = restoredModelConfig(snapTab)
      const overrides: NonNullable<Parameters<typeof makeSession>[1]> = {
        // Keep the id the snapshot carried: the persisted location names chats
        // by session, so a restored split pane has to find the same one back.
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
        // Only a composer carries these; a started session's task comes from its
        // session link. Restoring them is what keeps a composer under the task
        // it was opened in when the client refreshes out from under it.
        task: taskTargetFrom(snapTab),
        terminalFailure: snapTab.terminalFailure
          ? { ...snapTab.terminalFailure }
          : null,
        contextUsage: snapTab.contextUsage ? { ...snapTab.contextUsage } : null,
        organizationId: snapTab.organizationId,
        // The active transcript is attached after the first paint. Mark it now
        // so the renderer shows a finite loading state instead of inferring one
        // forever from agentSessionId + an empty transcript.
        loadingHistory: !snapTab.pendingFork && snapTab.tabId === activeTabId && !!(snapTab.agentSessionId || snapTab.handoffFrom),
      }
      if (snapTab.sessionId) overrides.id = snapTab.sessionId
      session = makeSession(ctx.settings, overrides)
      // The name is the session's; the snapshot still carries it per tab
      // because that is the record it was written from.
      session.title = snapTab.title || 'New Tab'
      session.titleCustom = snapTab.titleCustom ?? false
      // A name typed before the host knew the session is saved on its first init.
      if (session.titleCustom && (!snapTab.agentSessionId || snapTab.pendingFork)) ctx.metadata.unsavedTitleSessionIds.add(session.id)
      tab = makeTab(session.id, { id: snapTab.tabId })
      // The unsent prompt is the session's, so a restored draft lands there —
      // the persisted map is still keyed by tab because that is the id the
      // snapshot carries.
      session.prompt = makePrompt({ text: draftText })
      tab.hasUnread = snapTab.hasUnread ?? false
      ctx.sessions.byId[session.id] = session
      ctx.tabs[tab.id] = tab
    } else if (draftText) {
      session.prompt.text = draftText
    }
  }

  // Restore order and active tab from snapshot.
  for (const tabId of tabOrder) {
    if (ctx.tabs[tabId] && !ctx.tabOrder.includes(tabId)) ctx.tabOrder.push(tabId)
  }
  // Any tabs that weren't in the persisted order get appended.
  for (const tabId of Object.keys(ctx.tabs)) {
    if (!ctx.tabOrder.includes(tabId)) ctx.tabOrder.push(tabId)
  }

  if (ctx.tabs[activeTabId]) ctx.activeTabId = activeTabId
}

/** Start side-effect-free status reads once. They can promote a busy inactive
 * tab, but all transcript and runtime work still goes through hydrateRestoredTab. */
function startRestoredMetadataReads(
  ctx: WorkspaceContext,
  persistedTabs: PersistedTab[],
  state: RestoredHydrationState,
): void {
  if (state.hasStartedMetadataReads) return
  state.hasStartedMetadataReads = true

  // Transcript hydration for inactive tabs is intentionally deferred, but their
  // tab-strip status must still reflect live work immediately after refresh.
  // getSessionInfo is side-effect free, unlike bindRuntimeSession, which may
  // replay in-flight events before the persisted transcript has loaded.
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

/**
 * Hydrate a single tab: load its (windowed) transcript, then bind any live
 * runtime session. The order is fixed: durable history, watch, then bind. Git
 * and task state are independent and run alongside that sequence.
 */
/**
 * A restored tab whose machine is gone (docs/plans/workspace-and-machines.md §6):
 * nothing on that machine can be asked, so the tab is read-only. It reads no
 * rows here: the conversation shows the session's copy in Solus Cloud, or says
 * that there is none (`CloudTranscriptStore`), as for any session with no host
 * online. Left pending until the saved hosts are authoritative, since a host
 * missing before the directory answers may still be listed.
 */
export function hydrateTabOnGoneMachine(session: Session): boolean {
  const isTurnedOff = serverConnections.isLocalHostOff(runHost(session.run))
  if (!isTurnedOff && !knownHostsAreAuthoritative()) return false
  session.readOnlyReason = isTurnedOff ? LOCAL_HOST_OFF_READ_ONLY_REASON : GONE_MACHINE_READ_ONLY_REASON
  // No host reads its history, so nothing else ends the loading state. The copy is read after it ends.
  session.loadingHistory = false
  return true
}

/** The project path of the tab's own host, read or cached. Restore runs before
 *  most hosts answer, so the last cached answer stands in until they do. */
function machineProjectPath(serverId: string | undefined): string | undefined {
  if (!serverId) return undefined
  return hosts.get(serverId)?.machineInfo?.projectPath ?? loadCachedStart(serverId)?.projectPath
}

async function hydrateTab(ctx: WorkspaceContext, snapTab: PersistedTab): Promise<boolean> {
  const tab = ctx.tabs[snapTab.tabId]
  const session = tab ? ctx.sessions.byId[tab.sessionId] : undefined
  if (!tab || !session || session.forked || snapTab.pendingFork) return true
  if (serverConnections.presenceOf(runHost(session.run)) === 'gone') return hydrateTabOnGoneMachine(session)
  // An organization session on a host that is not its machine: this host has no
  // copy of it, so no history is read here. The conversation reads the copy in Solus Cloud.
  if (snapTab.runnerNotHere) {
    session.readOnlyReason = RUNNER_NOT_HERE_READ_ONLY_REASON
    session.loadingHistory = false
    return true
  }

  const api = ctx.apiFor(snapTab.tabId)
  const snapshotProvider = snapTab.provider ?? ctx.settings.activeAgent
  const displayCwd = runDirectoryName(snapTab) || machineProjectPath(runHost(session.run)) || NEW_CHAT_DIRECTORY
  // The host reads the session's whole lineage from its session id. Read the
  // bytes alongside the lineage, but build cards using the lineage below. A
  // worktree transcript lives under its checkout, not the repo root.
  const loadPath = checkoutGit(snapTab)?.worktreePath || displayCwd
  const hostId = runHost(session.run)
  const pageRequest: SessionHistoryPageRequest = {
    sessionId: session.id, projectPath: loadPath, provider: snapshotProvider,
    turnLimit: INITIAL_HISTORY_TURNS, deferArtifactHtml: true, replyLayout: true,
    knownHistoryBlocks: [],
  }
  const usesCombinedOpen = !!snapTab.agentSessionId && !sessionHistoryReader.hasPrefetched(api, pageRequest)
  let combinedDescription: SessionDescription | undefined
  let combinedWatch: WatchSessionResult | undefined
  let watching: Promise<WatchSessionResult> | undefined
  if (usesCombinedOpen) ctx.eventReducer.holdEvents(session.id)
  const history = snapTab.agentSessionId
    ? (usesCombinedOpen
        ? sessionHistoryReader.open(api, hostId, { ...pageRequest, openSession: true }, {
            resume: {
              onOpened: (opened) => {
                combinedDescription = opened.openingDescription
                combinedWatch = opened.resumedWatch
              },
            },
          })
        : sessionHistoryReader.consumeOrLoad(api, hostId, pageRequest))
    : undefined
  // Observe an early rejection while lineage is pending; awaiting history below
  // still propagates it so selection/reconnect can retry the hydration.
  void history?.catch(() => null)
  // Paint a resting restored tab from L1 or L2 IndexedDB cache immediately while
  // waiting for the host (especially remote hosts connecting at boot).
  const seeded = snapTab.agentSessionId && session.messages.length === 0 && !isSessionBusyStatus(session.status)
    ? seedCachedSessionTranscript({
        workspace: ctx,
        tabId: snapTab.tabId,
        serverId: hostId,
        request: { ...pageRequest, projectPath: loadPath },
        displayCwd,
        targetSession: session,
        applyMessages: (target, messages) => replaceHydratedMessages(target, messages),
        onApplied: () => startupTranscript.markApplied(snapTab.tabId),
      })
    : { page: null }
  if (!usesCombinedOpen && session.agentSessionId) {
    // When startup already prefetched the history page, start the watch in
    // parallel with describeSession instead of waiting an extra round trip.
    ctx.eventReducer.holdEvents(session.id)
    watching = api.watchSession({ sessionId: session.id, attachRuntime: true })
    void watching.then((watched) => {
      if (ctx.sessionFor(snapTab.tabId) === session) ctx.applyWatchReply(session, watched)
    }, () => null)
  }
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
      return false
    }
    handoff = combinedDescription?.lineage ?? null
    if (combinedWatch) {
      ctx.applyWatchReply(session, combinedWatch)
      watching = Promise.resolve(combinedWatch)
    }
  } else {
    handoff = (await api.describeSession(session.id).catch(() => null))?.lineage ?? null
    if (ctx.sessionFor(snapTab.tabId) !== session) {
      if (watching) {
        void watching.then(() => api.unwatchSession(session.id).catch(() => {}), () => {})
        ctx.eventReducer.releaseEvents(session.id)
      }
      return false
    }
  }
  const activeMember = handoff?.active
  if (activeMember) {
    session.handoffPending = !activeMember.providerSessionId
    followThreadProvider(session, activeMember.provider)
    session.agentSessionId = activeMember.providerSessionId
  }
  // A pending-handoff tab learns its agentSessionId from describeSession above.
  if (!watching && session.agentSessionId) {
    ctx.eventReducer.holdEvents(session.id)
    watching = api.watchSession({ sessionId: session.id, attachRuntime: true })
    void watching.then((watched) => {
      if (ctx.sessionFor(snapTab.tabId) === session) ctx.applyWatchReply(session, watched)
    }, () => null)
  }

  if (snapTab.agentSessionId || handoff) {
    const sessionId = session.id
    const provider = activeMember?.provider ?? snapshotProvider
    const tabId = snapTab.tabId
    session.loadingHistory = session.messages.length === 0
    let isPageRead = false
    try {
      const shouldApply = () => {
        const t = ctx.tabs[tabId]
        if (!t) return false
        const s = ctx.sessions.byId[t.sessionId]
        // Provider ids are replaceable handoff bindings. Only replacing this
        // stable Solus session makes the disk result stale.
        return s === session
      }
      const transcript = sessionId
        ? await loadRestoredSessionTranscript(ctx, {
            sessionId,
            loadPath,
            displayCwd,
            provider,
            ctx: ctx.ctxFor(tabId),
            history,
            shouldApply,
          })
        : { messages: [], planIds: [], progress: null, truncated: false, before: undefined, pendingMessages: undefined }
      if (!shouldApply()) return false
      const loadedPage = await history?.catch(() => null)
      const pageTurn = loadedPage?.runningTurnStartedAt
      const watchedEarly = pageTurn === undefined ? undefined : await watching?.catch(() => null)
      if (!shouldApply()) return false
      const t = ctx.tabs[tabId]
      const s = t ? ctx.sessions.byId[t.sessionId] : undefined
      if (s) {
        s.historyTruncated = transcript.truncated
        s.historyCursor = transcript.before
        s.historyPendingMessages = transcript.pendingMessages
      }
      const alreadyPaintedSame = canReusePaintedPage(seeded.page, loadedPage ?? null, pageTurn)
      if (s && transcript.messages.length > 0 && !alreadyPaintedSame) {
        // The host's rows take the place of a cloud copy shown while it was away.
        ctx.cloudTranscripts.release(s.id)
        replaceHydratedMessages(s, transcript.messages)
        startupTranscript.markApplied(tabId)
        ctx.eventReducer.rebuildAgentConversations(s)
        s.progress = transcript.progress
        ctx.lifecycle.recomputeChangedFiles(tabId)
        for (const planId of transcript.planIds) void ctx.planStore.hydrateAnnotations(planId)
        if (transcript.endsInRefusedLogin) ctx.offerSignInAgain(s.id, s)
      } else if (s && alreadyPaintedSame) {
        ctx.lifecycle.recomputeChangedFiles(tabId)
        for (const planId of transcript.planIds) void ctx.planStore.hydrateAnnotations(planId)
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
      // A page that never came holds nothing back: the session's events apply as they are.
      if (!isPageRead) ctx.eventReducer.releaseEvents(session.id)
      const t = ctx.tabs[tabId]
      const s = t ? ctx.sessions.byId[t.sessionId] : undefined
      if (s === session) s.loadingHistory = false
    }
  }

  // Secondary reads run after the transcript can paint and never gate live attachment.
  void afterPaint().then(async () => {
    if (ctx.sessionFor(snapTab.tabId) !== session) return
    const environmentRefresh = ctx.environment.refreshEnvironment(ctx, { sourceId: snapTab.tabId, level: 'details', force: false }).catch(() => null)
    const taskHydration = ctx.issuesStore.ensureSessionBinding(session.id, homeHost(snapTab)).catch(() => null)
    await Promise.all([environmentRefresh, taskHydration])
  })

  if (watching) {
    // A page and a watch that name different running turns are read again in one opening read.
    let watched: WatchSessionResult
    try {
      watched = await watching
      const pageTurn = (await history?.catch(() => null))?.runningTurnStartedAt
      const provider = activeMember?.provider ?? snapshotProvider
      if (history && ctx.sessionFor(snapTab.tabId) === session) {
        await fitTranscriptToWatch(ctx, snapTab.tabId, session, { pageTurn, watchedTurn: watched.runningTurnStartedAt },
          { sessionId: session.id, projectPath: loadPath, provider, turnLimit: INITIAL_HISTORY_TURNS, deferArtifactHtml: true, replyLayout: true },
          { sessionId: session.id, loadPath, displayCwd, provider, ctx: ctx.ctxFor(snapTab.tabId), turnLimit: INITIAL_HISTORY_TURNS })
      }
    } finally {
      ctx.eventReducer.releaseEvents(session.id)
    }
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
      // An optimistic status probe may race the session settling before its
      // deferred bind. Reconcile that stale busy state when no runtime remains.
      // 'background' needs the live query too: after a host restart its tasks
      // are gone, and a kept status offers a stop that can never succeed.
      session.status = 'idle'
      session.rateLimitInfo = null
    }
    // With no run on the host, no background work is left.
    if (info === null) {
      session.backgroundWorkRunning = false
      session.backgroundTasks = undefined
    }
    void ctx.refreshThreadGoal(session.id)
  }

  return true
}
