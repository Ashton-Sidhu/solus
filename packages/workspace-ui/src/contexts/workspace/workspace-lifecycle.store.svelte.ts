import { agentForProject, needsOnlyConnection } from '@solus/contracts/provider-instance-models'
import { availableSessionProvider } from '@solus/contracts/provider-model-settings'
import type { HistoryFindRequest, SessionHistoryPage, WireSessionLoadMessage } from '@solus/contracts/session-history'
import { isSessionBusyStatus, type AgentId, type IpcContext, type Message, type QueuedPromptSnapshot, type RunConfig, type Session, type StartInfo, type TurnSnapshot } from '@solus/contracts/types'
import type { GitRefreshResult } from '../git/session-environment.store.svelte'
import { loadCachedStart, saveCachedStart } from './tab-persistence'
import { hasSessionStarted } from '../../lib/sessionUtils'
import type { AgentContext } from '../app/agent.context.svelte'
import type { PlanStore } from '../plans/plan.store.svelte'
import type { SessionConfigController } from './session-config.svelte'
import { OLDER_HISTORY_TURNS } from '@solus/client-core/session-history-page'
import { reconcileQueuedPromptsForSession } from './session-transcript'
import type { SettingsContext } from '../app/settings.context.svelte'
import type { TabRegistry } from './tab-registry.svelte'
import type { SessionRecords } from './session-records.svelte'
import { TransportDisconnectedError } from '@solus/client-core/ws-transport'
import type { HostApi } from '@solus/client-core/host-api'
import { hosts } from '../hosts/hosts.svelte'
import { checkoutGit, checkoutPlace, projectIdOf, runDirectoryName, checkoutHost, checkoutRoot } from './run-location'


type ChangedFilesScan = typeof import('../../lib/changedFiles')
let changedFilesScan: ChangedFilesScan | null = null
const changedFilesScanLoad = import('../../lib/changedFiles').then((module) => (changedFilesScan = module))
const PLUGIN_COMMANDS_MAX_AGE_MS = 5 * 60 * 1000

function withChangedFilesScan(run: (scan: ChangedFilesScan) => void): void {
  if (changedFilesScan) run(changedFilesScan)
  else void changedFilesScanLoad.then(run)
}

export interface WorkspaceLifecycleStoreDeps {
  registry: TabRegistry
  sessions: SessionRecords
  settings: SettingsContext
  config: SessionConfigController
  planStore: PlanStore
  agent?: AgentContext
  defaultRunConfig(): RunConfig
  unstartedRuns(): RunConfig[]
  refreshGitState(opts?: { sourceId?: string; cwd?: string; force?: boolean }): Promise<GitRefreshResult>
  ctxFor(tabId: string): IpcContext
  apiFor(tabId: string): HostApi
  serverIdFor(tabId: string): string
  loadTranscript(args: {
    sessionId: string
    loadPath: string
    displayCwd: string
    provider: AgentId
    ctx: IpcContext
    turnLimit?: number
    before?: string
    pendingMessages?: WireSessionLoadMessage[]
    history?: Promise<SessionHistoryPage>
    serverId?: string
  }): Promise<{ messages: Session['messages']; progress: Session['progress']; planIds: string[]; truncated?: boolean; before?: string | null; pendingMessages?: WireSessionLoadMessage[] }>
  cloudHistory?(session: Session): { serverId: string; read(before: string, turnLimit: number): Promise<SessionHistoryPage>; find?(before: string, find: HistoryFindRequest): Promise<SessionHistoryPage> } | null
  rebuildAgentConversations(session: Session): void
}

export class WorkspaceLifecycleStore {
  pluginCommands = $state<Session['pluginCommands']>({ global: [], project: [] })
  pluginCommandsRevision = $state(0)
  turnSnapshots = $state<Record<string, TurnSnapshot[]>>({})
  private readonly turnSnapshotReads = new Map<string, { running: Promise<void>; queued: Promise<void> | null }>()
  hydrating = $state(true)

  private agentsServerId: string | null = null
  private agentsInitialization: Promise<void> | null = null
  private pluginCommandRequestSequence = 0
  private pluginCommandRequests = new Map<string, number>()
  private pluginCommandSources = new WeakMap<Session, string>()
  private readonly pluginCommandsBySource = new Map<string, Session['pluginCommands']>()
  private readonly pluginCommandsReadAt = new Map<string, number>()
  private composerCommands: { source: string; commands: Session['pluginCommands'] } | null = null
  private pluginCommandInflight = new Map<string, { source: string; promise: Promise<void> }>()
  private historyExpansions = new Map<string, Promise<void>>()
  private restoredWindows = new WeakMap<Session, {
    firstMessageId: string
    cursor: string
    pendingMessages: Session['historyPendingMessages']
  }>()

  constructor(private deps: WorkspaceLifecycleStoreDeps) {}

  releaseOlderHistory(tabId: string): void {
    const session = this.deps.registry.sessionFor(tabId)
    if (!session || isSessionBusyStatus(session.status)) return
    const restored = this.restoredWindows.get(session)
    if (!restored || session.historyCursor === restored.cursor) return
    const start = session.messages.findIndex((message) => message.id === restored.firstMessageId)
    if (start <= 0) return
    session.messages.splice(0, start)
    session.historyCursor = restored.cursor
    session.historyPendingMessages = restored.pendingMessages
    session.historyTruncated = true
    this.restoredWindows.delete(session)
    this.deps.rebuildAgentConversations(session)
  }

  private applyAgents(result: StartInfo, opts: { fresh: boolean }): void {
    this.deps.agent?.hydrate(result.agents ?? [])
    if (opts.fresh) {
      for (const run of this.deps.unstartedRuns()) this.useAvailableProvider(run, { fresh: false })
    }
  }

  useAvailableProvider(run: RunConfig, options: { fresh: boolean }): void {
    if (!run.provider) return
    const agents = hosts.get(checkoutHost(run)).machineInfo?.agents
    if (!agents?.length) return
    const preferred = this.deps.settings.activeAgent
    const scoped = agents.map((agent) => agentForProject(agent, checkoutRoot(run) ?? undefined))
    const current = scoped.find((agent) => agent.id === run.provider)
    if (current?.available) {
      if (options.fresh) run.modelConfig = this.deps.config.defaultModelConfigFor(current.id, run)
      return
    }
    if (current && needsOnlyConnection(current) && run.provider !== preferred) return
    const next = availableSessionProvider(preferred, scoped)
    if (!next) return
    run.provider = next
    run.modelConfig = this.deps.config.defaultModelConfigFor(next, run)
    run.sessionSkills = []
  }

  private unstartedTabIds(): string[] {
    return this.deps.registry.tabOrder.filter(
      (tabId) => !hasSessionStarted(this.deps.registry.sessionFor(tabId)),
    )
  }

  hydrateAgentsFromCache(): void {
    if (this.agentsServerId !== null || (this.deps.agent?.agents.length ?? 0) > 0) return
    const host = hosts.runOn
    const cached = host ? loadCachedStart(host.id) : null
    if (cached) this.applyAgents(cached, { fresh: false })
  }

  async readRunOnAgents(): Promise<void> {
    const host = hosts.runOn
    if (!host || host.id === this.agentsServerId) return
    if (this.agentsInitialization) return this.agentsInitialization

    const initialization = (async () => {
      this.hydrateAgentsFromCache()
      const coldLoad = this.unstartedTabIds().length === this.deps.registry.tabOrder.length
      const result = await host.when('machine')
      this.applyAgents(result, { fresh: true })
      saveCachedStart(host.id, result)
      if (coldLoad) {
        await this.deps.refreshGitState({ force: false })
      }
      const commandDirectory = checkoutPlace(this.deps.registry.activeSession?.run ?? this.deps.defaultRunConfig())?.path ?? null
      void this.refreshPluginCommands(commandDirectory).catch((error) => {
        if (!(error instanceof TransportDisconnectedError)) {
          console.error('getPluginCommands failed', error)
        }
      })
    })()
    this.agentsInitialization = initialization

    try {
      await initialization
      this.agentsServerId = host.id
    } finally {
      if (this.agentsInitialization === initialization) this.agentsInitialization = null
    }
  }

  async refreshAgentAvailability(): Promise<void> {
    const host = hosts.runOn
    if (!host) return
    await host.refresh('machine')
    const result = await host.when('machine')
    this.applyAgents(result, { fresh: true })
    saveCachedStart(host.id, result)
    this.agentsServerId = host.id
  }

  async refreshPluginCommands(workingDirectory: string | null, tabId?: string, opts: { onlyIfStale?: boolean; maxAgeMs?: number } = {}): Promise<void> {
    const targetTabId = tabId ?? this.deps.registry.activeTabId
    const serverId = this.deps.serverIdFor(targetTabId)
    if (!hosts.hasExecution(serverId)) return
    const targetSession = this.deps.registry.sessionFor(targetTabId)
    const provider = targetSession?.run.provider ?? this.deps.settings.activeAgent
    const source = this.pluginCommandSource(targetTabId, provider, workingDirectory)
    const onlyIfStale = this.isOldPluginCommandRead(source, opts.maxAgeMs) ? false : opts.onlyIfStale
    if (onlyIfStale !== false && (targetSession
      ? this.pluginCommandSources.get(targetSession) === source
      : this.composerCommands?.source === source)) {
      if (this.deps.registry.activeTabId === targetTabId) {
        this.pluginCommands = targetSession?.pluginCommands ?? this.composerCommands!.commands
      }
      return
    }
    if (this.takeKnownPluginCommands(targetTabId, targetSession, source, onlyIfStale)) return
    if (onlyIfStale === false) {
      if (targetSession) this.pluginCommandSources.delete(targetSession)
      else this.composerCommands = null
    }
    const requestKey = targetSession ? targetTabId : ''
    const inflight = this.pluginCommandInflight.get(requestKey)
    if (inflight?.source === source) return inflight.promise
    const promise = this.readPluginCommands(requestKey, targetTabId, targetSession, provider, workingDirectory, source)
      .finally(() => {
        if (this.pluginCommandInflight.get(requestKey)?.promise === promise) this.pluginCommandInflight.delete(requestKey)
      })
    this.pluginCommandInflight.set(requestKey, { source, promise })
    return promise
  }

  forgetPluginCommands(serverId: string): void {
    for (const source of this.pluginCommandsBySource.keys()) {
      if (!source.startsWith(`${serverId}\0`)) continue
      this.pluginCommandsBySource.delete(source)
      this.pluginCommandsReadAt.delete(source)
    }
    this.pluginCommandSources = new WeakMap()
    this.pluginCommandInflight.clear()
    this.composerCommands = null
    this.pluginCommandsRevision++
    const run = this.deps.registry.activeSession?.run ?? this.deps.defaultRunConfig()
    void this.refreshPluginCommands(checkoutPlace(run)?.path ?? null).catch((error) => {
      if (!(error instanceof TransportDisconnectedError)) console.error('getPluginCommands failed', error)
    })
  }

  async refreshOldPluginCommands(tabId?: string): Promise<void> {
    const targetTabId = tabId ?? this.deps.registry.activeTabId
    const run = this.deps.registry.sessionFor(targetTabId)?.run ?? this.deps.defaultRunConfig()
    const directory = checkoutPlace(run)?.path ?? null
    await this.refreshPluginCommands(directory, targetTabId, { maxAgeMs: PLUGIN_COMMANDS_MAX_AGE_MS }).catch(() => {})
  }

  private pluginCommandSource(tabId: string, provider: AgentId, workingDirectory: string | null): string {
    const session = this.deps.registry.sessionFor(tabId)
    const folders = session?.sessionFolders.map((folder) => folder.path) ?? []
    return [this.deps.serverIdFor(tabId), provider, workingDirectory, projectIdOf(session?.run), ...folders].join('\0')
  }

  private isOldPluginCommandRead(source: string, maxAgeMs: number | undefined): boolean {
    const readAt = this.pluginCommandsReadAt.get(source)
    return maxAgeMs !== undefined && readAt !== undefined && Date.now() - readAt > maxAgeMs
  }

  private takeKnownPluginCommands(targetTabId: string, targetSession: Session | undefined, source: string, onlyIfStale: boolean | undefined): boolean {
    const known = onlyIfStale === false ? undefined : this.pluginCommandsBySource.get(source)
    if (!known || !targetSession) return false
    targetSession.pluginCommands = known
    this.pluginCommandSources.set(targetSession, source)
    if (this.deps.registry.activeTabId === targetTabId) this.pluginCommands = known
    return true
  }

  private async readPluginCommands(
    requestKey: string,
    targetTabId: string,
    targetSession: Session | undefined,
    provider: AgentId,
    workingDirectory: string | null,
    source: string,
  ): Promise<void> {
    const requestSequence = ++this.pluginCommandRequestSequence
    this.pluginCommandRequests.set(requestKey, requestSequence)
    const ctx = this.deps.ctxFor(targetTabId)
    ctx.session.provider = provider
    const directory = workingDirectory ?? '~'
    if (workingDirectory === null) ctx.session.workingDirectory = ctx.session.projectPath = directory
    const result = await this.deps.apiFor(targetTabId)
      .getPluginCommands(directory, $state.snapshot(ctx))
    if (this.pluginCommandRequests.get(requestKey) !== requestSequence) return
    this.pluginCommandsBySource.set(source, result)
    this.pluginCommandsReadAt.set(source, Date.now())
    const currentProvider = this.deps.registry.sessionFor(targetTabId)?.run.provider ?? this.deps.settings.activeAgent
    if (this.pluginCommandSource(targetTabId, currentProvider, workingDirectory) !== source) return

    if (targetSession) {
      const currentSession = this.deps.registry.sessionFor(targetTabId)
      if (currentSession !== targetSession || (checkoutPlace(currentSession.run)?.path ?? null) !== workingDirectory) return
      currentSession.pluginCommands = result
      this.pluginCommandSources.set(currentSession, source)
      if (this.deps.registry.activeTabId === targetTabId) this.pluginCommands = result
      return
    }

    if (this.deps.registry.activeSession) return
    if ((checkoutPlace(this.deps.defaultRunConfig())?.path ?? null) !== workingDirectory) return
    this.composerCommands = { source, commands: result }
    this.pluginCommands = result
  }

  recomputeChangedFiles(tabId: string): void {
    const requested = this.deps.registry.sessionFor(tabId)
    if (!requested) return
    const listAtRequest = requested.sessionChangedFiles.join('\n')
    withChangedFilesScan(({ extractChangedFilePaths }) => {
      const session = this.deps.registry.sessionFor(tabId)
      if (!session || session.sessionChangedFiles.join('\n') !== listAtRequest) return
      session.sessionChangedFiles.splice(0, session.sessionChangedFiles.length, ...extractChangedFilePaths(session.messages))
    })
  }

  addChangedFilesFromMessage(sessionId: string, message: Message): void {
    withChangedFilesScan(({ extractChangedFilePathsFromMessage }) => {
      const session = this.deps.sessions.byId[sessionId]
      if (!session) return
      for (const path of extractChangedFilePathsFromMessage(message)) {
        if (!session.sessionChangedFiles.includes(path)) session.sessionChangedFiles.push(path)
      }
    })
  }

  async expandHistory(tabId: string, opts?: { full?: boolean; turnLimit?: number }): Promise<void> {
    const existing = this.historyExpansions.get(tabId)
    if (existing) {
      await existing
      if (!opts?.full) return
    }
    const target = this.deps.registry.sessionFor(tabId)
    const expansion = (async () => {
      do {
        await this.expandHistoryOnce(tabId, opts?.turnLimit ?? OLDER_HISTORY_TURNS)
      } while (opts?.full && target === this.deps.registry.sessionFor(tabId)
        && target?.historyTruncated && target.historyCursor != null)
    })()
    this.historyExpansions.set(tabId, expansion)
    try {
      await expansion
    } finally {
      if (this.historyExpansions.get(tabId) === expansion) this.historyExpansions.delete(tabId)
    }
  }

  async readFindHistory(tabId: string, find: HistoryFindRequest, extension?: { direction: 'older' | 'newer'; rows: WireSessionLoadMessage[]; older: string | null }) {
    const targetSession = this.deps.registry.sessionFor(tabId)
    await this.historyExpansions.get(tabId)
    const session = this.deps.registry.sessionFor(tabId)
    if (session !== targetSession) return undefined
    const before = session?.historyCursor
    if (!session || !before) return undefined
    const cloud = this.deps.cloudHistory?.(session)
    const loadPath = checkoutGit(session.run)?.worktreePath || runDirectoryName(session.run)
    const provider = session.run.provider ?? this.deps.settings.activeAgent
    const api = this.deps.apiFor(tabId)
    const current = () => session === this.deps.registry.sessionFor(tabId)
      && before === session.historyCursor && api === this.deps.apiFor(tabId)
      && cloud?.serverId === this.deps.cloudHistory?.(session)?.serverId
    const page = await (cloud?.find ? cloud.find(before, find) : api.loadSessionPage({
      sessionId: session.id, projectPath: loadPath, provider, turnLimit: 1, before, find,
      deferArtifactHtml: true, replyLayout: true,
    }))
    if (!current()) return undefined
    if (!page.findWindow) return { page, transcript: null, before }
    const rows = !extension ? page.messages
      : extension.direction === 'older' ? page.messages.concat(extension.rows)
      : extension.rows.concat(page.messages)
    const history = Promise.resolve({
      ...page, messages: rows, before: extension?.direction === 'newer' ? extension.older : page.before,
    })
    const transcript = await this.deps.loadTranscript({
      sessionId: session.id, loadPath, displayCwd: runDirectoryName(session.run),
      provider, ctx: this.deps.ctxFor(tabId), history,
      serverId: cloud?.serverId,
    })
    if (!current()) return undefined
    for (const planId of transcript.planIds) void this.deps.planStore.hydrateAnnotations(planId)
    return { page, transcript, before, rows }
  }

  private async prependHistoryPage(tabId: string, session: Session, agentSessionId: string, before: string, turnLimit: number): Promise<void> {
    const cloud = this.deps.cloudHistory?.(session) ?? null
    const transcript = await this.deps.loadTranscript({
      sessionId: session.id,
      loadPath: checkoutGit(session.run)?.worktreePath || runDirectoryName(session.run),
      displayCwd: runDirectoryName(session.run),
      provider: session.run.provider ?? this.deps.settings.activeAgent,
      ctx: this.deps.ctxFor(tabId), turnLimit, before,
      pendingMessages: session.historyPendingMessages,
      history: cloud?.read(before, turnLimit), serverId: cloud?.serverId,
    })
    if (this.deps.registry.sessionFor(tabId) !== session
      || session.agentSessionId !== agentSessionId || session.historyCursor !== before) return
    if (transcript.before === before) throw new Error('History paging made no progress.')
    const firstMessageId = session.messages[0]?.id
    if (!this.restoredWindows.has(session) && firstMessageId) {
      this.restoredWindows.set(session, {
        firstMessageId, cursor: before, pendingMessages: session.historyPendingMessages,
      })
    }
    const older = transcript.messages
    for (let end = older.length; end > 0; end -= 1000) {
      session.messages.unshift(...older.slice(Math.max(0, end - 1000), end))
    }
    session.historyCursor = transcript.before ?? null
    session.historyPendingMessages = transcript.pendingMessages
    session.historyTruncated = session.historyCursor !== null
    this.deps.rebuildAgentConversations(session)
    this.recomputeChangedFiles(tabId)
    for (const planId of transcript.planIds) void this.deps.planStore.hydrateAnnotations(planId)
  }

  private async expandHistoryOnce(tabId: string, turnLimit: number): Promise<void> {
    const session = this.deps.registry.sessionFor(tabId)
    if (!session?.agentSessionId || !session.historyTruncated || session.historyCursor == null) return
    return this.prependHistoryPage(tabId, session, session.agentSessionId, session.historyCursor, turnLimit)
  }

  async hydrateChangedFilesFromDiff(tabId: string): Promise<void> {
    const session = this.deps.registry.sessionFor(tabId)
    if (!session?.agentSessionId || session.sessionChangedFiles.length > 0) return
    try {
      const stats = await this.deps.apiFor(tabId)
        .diffStats(this.deps.ctxFor(tabId), { scope: { kind: 'session' } })
      const files = stats.map((file) => file.path)
      if (files.length === 0) return
      session.sessionChangedFiles.splice(0, session.sessionChangedFiles.length, ...files)
    } catch {
    }
  }

  refreshTurnSnapshots(sessionId: string): Promise<void> {
    const held = this.turnSnapshotReads.get(sessionId)
    if (held) return held.queued ??= held.running.then(() => this.refreshTurnSnapshots(sessionId))
    const running = this.readTurnSnapshots(sessionId).finally(() => {
      if (this.turnSnapshotReads.get(sessionId)?.running === running) this.turnSnapshotReads.delete(sessionId)
    })
    this.turnSnapshotReads.set(sessionId, { running, queued: null })
    return running
  }

  pendingTurnSnapshots(sessionId: string): Promise<void> | undefined {
    const held = this.turnSnapshotReads.get(sessionId)
    return held?.queued ?? held?.running
  }

  private async readTurnSnapshots(sessionId: string): Promise<void> {
    const session = this.deps.sessions.byId[sessionId]
    if (!session?.agentSessionId) return
    const tabId = this.deps.registry.tabIdsBySession.get(sessionId)?.[0]
    if (!tabId) return
    try {
      const snaps = await this.deps.apiFor(tabId)
        .listTurnSnapshots(this.deps.ctxFor(tabId))
      this.turnSnapshots[sessionId] = snaps
    } catch {
    }
  }

  reconcileQueuedPrompts(tabId: string, queuedPrompts: QueuedPromptSnapshot[]): void {
    const session = this.deps.registry.sessionFor(tabId)
    if (!session) return
    reconcileQueuedPromptsForSession(session, queuedPrompts)
  }

  disposeSession(sessionId: string): void {
    if (sessionId in this.turnSnapshots) delete this.turnSnapshots[sessionId]
  }
}
