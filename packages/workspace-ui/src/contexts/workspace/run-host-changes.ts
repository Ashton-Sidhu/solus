import { SvelteSet } from 'svelte/reactivity'
import { solusApiId } from '@solus/contracts/uplink'
import type { DispatchRepository, PromptOptions, RunLocation, Session, SessionMeta, SessionRecord, StatusCardState } from '@solus/contracts/types'
import type { SessionPrepareRequest, SessionPrepareResult } from '@solus/contracts/rpc'
import { serverConnections } from '@solus/client-core/server-connections'
import { readSessionMeta } from '@solus/client-core/session-meta'
import type { SessionCloudHead, SessionHostTurns, SessionSyncOrigin } from '@solus/client-core/session-heads'
import { sessionSyncEnd } from '@solus/client-core/session-sync-card'
import { moveTabToHost, repoKeyForPath, syncRepository, type RunOnWorkspace } from '../../components/servers/run-on'
import { isHostOffline } from '../../components/input/lib/run-host-row'
import { serversStore } from '../connections/servers.store.svelte'
import { hosts } from '../hosts/hosts.svelte'
import { sessionListStore } from './session-list.store.svelte'
import { CLOUD_COPY_READ_ONLY_REASON, readsOnlyFromCloud } from './machine-references'
import { checkoutGit, checkoutPlace, newChatLocation, openFolder, pendingClone, runHost, workingPlace } from './run-location'

export interface RunHostWorkspace extends RunOnWorkspace {
  tabIdForSession(sessionId: string): string | undefined
  bootstrap?: { isRestorePending(tabId: string): boolean }
  opening?: { resumeSession(meta: SessionMeta, opts: { intoTabId: string }): Promise<string> }
  cloudTranscripts?: { shows(sessionId: string): boolean; release(sessionId: string): void }
}

export interface RunHostDeps {
  resolveId(serverId: string): string
  hasExecution(serverId: string): boolean
  machineFor(sessionId: string): string | null
  isUnreachable(serverId: string): boolean
  hostTurnsFor(sessionId: string): SessionHostTurns
  cloudHeadFor(sessionId: string): SessionCloudHead | null
  runningServerFor(sessionId: string): string | null
  cloudRepositoryKeyOf(sessionId: string): string | null
  notePushRefused(serverId: string, sessionId: string, isRefused: boolean): void
  readMeta(serverId: string, sessionId: string): Promise<SessionMeta | null>
  moveSession(organizationId: string, sessionId: string): Promise<SessionRecord>
  startMachine(serverId: string): Promise<boolean>
  prepare(serverId: string, request: SessionPrepareRequest): Promise<SessionPrepareResult>
  hostRef(serverId: string): string
  repoKeyOf(location: RunLocation): string | null
  repository(run: Pick<Session['run'], 'location'>, repoKey: string | null): Promise<DispatchRepository | undefined>
}

const registryDeps: RunHostDeps = {
  resolveId: (serverId) => serverConnections.resolveId(serverId),
  hasExecution: (serverId) => hosts.hasExecution(serverId),
  machineFor: (sessionId) => sessionListStore.cloud.machineFor(sessionId),
  isUnreachable: (serverId) => serverConnections.presenceOf(serverId) === 'gone' || isHostOffline(serversStore.readinessFor(serverId)),
  hostTurnsFor: (sessionId) => sessionListStore.hostTurnsFor(sessionId),
  cloudHeadFor: (sessionId) => sessionListStore.cloud.headFor(sessionId),
  runningServerFor: (sessionId) => sessionListStore.cloud.runningServerFor(sessionId),
  cloudRepositoryKeyOf: (sessionId) => sessionListStore.listed(sessionId)?.repositoryKey ?? null,
  notePushRefused: (serverId, sessionId, isRefused) => sessionListStore.notePushRefused(serverId, sessionId, isRefused),
  readMeta: (serverId, sessionId) => readSessionMeta(serverId, sessionId),
  moveSession: (organizationId, sessionId) => serverConnections.apiFor(solusApiId(organizationId)).sessionMove(sessionId, organizationId),
  startMachine: (serverId) => serversStore.startManagedHost(serverId),
  prepare: (serverId, request) => serverConnections.apiFor(serverId).sessionPrepare(request),
  hostRef: (serverId) => {
    const host = serversStore.hostFor(serverId)
    return serverConnections.factsFor(serverId).value('serverInfo')?.hostId
      ?? (host && 'hostId' in host ? host.hostId : undefined)
      ?? serverId
  },
  repoKeyOf: (location) => {
    const clone = pendingClone({ location })
    if (clone) return clone.repoKey
    const folder = checkoutPlace({ location })
    if (!folder) return null
    return repoKeyForPath(serversStore.projectIdentitiesFor(folder.serverId), checkoutGit({ location })?.repoRoot ?? folder.path)
  },
  repository: syncRepository,
}

function showsNoConversation(session: Session): boolean {
  return !!session.agentSessionId && !session.forked && session.messages.length === 0 && !session.loadingHistory
    && (session.status === 'idle' || session.status === 'completed')
}

function syncedSessionId(session: Session): string {
  return session.forked && session.forkSourceSessionId ? session.forkSourceSessionId : session.id
}

export class RunHostChanges {
  private readonly unconfirmed = new Map<string, RunLocation>()
  private readonly reloadsConversation = new Set<string>()
  private readonly startingSessions = new SvelteSet<string>()

  constructor(
    private readonly workspace: RunHostWorkspace,
    private readonly refreshRunEnvironment: (tabId: string) => void,
    private readonly deps: RunHostDeps = registryDeps,
  ) {}

  change(tabId: string, location: RunLocation): boolean {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return false
    const previous = session.run.location
    const repoKey = this.deps.repoKeyOf(previous)
    const previousServerId = runHost({ location: previous })
    const asksSync = session.forked || this.deps.isUnreachable(this.deps.resolveId(previousServerId))
    if (!moveTabToHost({ workspace: this.workspace, tabId, location }).ok) return false
    const known = this.unconfirmed.get(session.id)
    if (known && runHost({ location: known }) === runHost(session.run)) this.unconfirmed.delete(session.id)
    else if (!known && !session.forked) this.unconfirmed.set(session.id, previous)
    if (asksSync) void this.prepare(tabId, { repoKey, previousServerId })
    return true
  }

  async follow(tabId: string, serverId: string): Promise<boolean> {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return false
    const sourceServerId = this.deps.resolveId(runHost(session.run))
    if (sourceServerId === serverId) return false
    const meta = await this.deps.readMeta(serverId, session.id).catch(() => null)
    if (this.workspace.sessionFor(tabId) !== session || this.deps.resolveId(runHost(session.run)) !== sourceServerId) return false
    const location = openFolder(session.run.location, { serverId, path: meta?.cwd ?? '~' }, { keepProject: true })
    if (!moveTabToHost({ workspace: this.workspace, tabId, location }).ok) return false
    this.confirm(session.id)
    return true
  }

  opened(tabId: string): void {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    if (this.originFor(session)) void this.prepare(tabId)
  }

  hostReady(serverId: string): void {
    for (const tabId of this.workspace.tabOrder) {
      const session = this.workspace.sessionFor(tabId)
      if (session?.readOnlyReason === CLOUD_COPY_READ_ONLY_REASON) {
        if (this.deps.machineFor(session.id) === serverId) this.continueCloudCopy(tabId, serverId)
      } else if (session && this.deps.resolveId(runHost(session.run)) === serverId && this.awaitsRunHost(session)) {
        // A restored tab nobody has opened loads when it is opened, unless its newest turn must sync from another host.
        if (showsNoConversation(session) && this.workspace.bootstrap?.isRestorePending(tabId) && !this.originFor(session)) continue
        void this.prepare(tabId)
      }
    }
  }

  continueCloudCopy(tabId: string, serverId: string): void {
    const session = this.workspace.sessionFor(tabId)
    if (!session || !this.deps.hasExecution(serverId)) return
    if (!moveTabToHost({ workspace: this.workspace, tabId, location: newChatLocation(serverId) }).ok) return
    session.readOnlyReason = null
    void this.prepare(tabId)
  }

  isStarting(sessionId: string): boolean {
    return this.startingSessions.has(sessionId)
  }

  async moveCloudCopy(tabId: string, machine: { serverId: string; organizationId: string }): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    const location = session.run.location
    if (session.organizationId !== machine.organizationId) await this.deps.moveSession(machine.organizationId, session.id)
    if (this.workspace.sessionFor(tabId) !== session || session.run.location !== location) return
    session.organizationId = machine.organizationId
    this.startingSessions.add(session.id)
    this.continueCloudCopy(tabId, machine.serverId)
    void this.deps.startMachine(machine.serverId)
      .catch((error) => console.warn('[Solus] The machine did not start.', error))
      .finally(() => this.startingSessions.delete(session.id))
  }

  private awaitsRunHost(session: Session): boolean {
    if (readsOnlyFromCloud(session)) return false
    return showsNoConversation(session) || !!this.workspace.cloudTranscripts?.shows(session.id)
  }

  showRunHostConversation(tabId: string): void {
    const session = this.workspace.sessionFor(tabId)
    if (session) void this.adoptRunHost(tabId, this.deps.resolveId(runHost(session.run)))
  }

  private originFor(session: Session): SessionSyncOrigin | null {
    const sessionId = syncedSessionId(session)
    return this.deps.hostTurnsFor(sessionId).syncOrigin(this.deps.resolveId(runHost(session.run)), this.deps.cloudHeadFor(sessionId))
  }

  private sourceRef(origin: SessionSyncOrigin): string | undefined {
    return origin.sourceHostId ?? (origin.sourceServerId ? this.deps.hostRef(origin.sourceServerId) : undefined)
  }

  async prepare(tabId: string, opts: { repoKey?: string | null; previousServerId?: string } = {}): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    const sessionId = syncedSessionId(session)
    const location = session.run.location
    const runServerId = this.deps.resolveId(runHost(session.run))
    const newest = this.deps.hostTurnsFor(sessionId).newestHost(runServerId)?.serverId
      ?? (opts.previousServerId ? this.deps.resolveId(opts.previousServerId) : null)
    if (newest && newest !== runServerId) await this.deps.readMeta(newest, sessionId).catch(() => null)
    const source = this.originFor(session)
    const isStale = () => this.workspace.sessionFor(tabId) !== session || session.run.location !== location
    if (isStale()) return
    if (!source) {
      if (session.id === sessionId) void this.adoptRunHost(tabId, runServerId)
      return
    }
    await this.requestPrepare(tabId, session, source, opts.repoKey, isStale)
  }

  private async requestPrepare(tabId: string, session: Session, origin: SessionSyncOrigin, repoKey: string | null | undefined, isStale: () => boolean): Promise<void> {
    const sessionId = syncedSessionId(session)
    const runServerId = this.deps.resolveId(runHost(session.run))
    const repository = await this.deps.repository(session.run, repoKey ?? this.deps.repoKeyOf(session.run.location) ?? this.deps.cloudRepositoryKeyOf(sessionId))
    if (isStale()) return
    const request: SessionPrepareRequest = { sessionId, knownHead: origin.knownHead }
    const sourceHostId = this.sourceRef(origin)
    if (sourceHostId) request.sourceHostId = sourceHostId
    if (repository) request.repository = repository
    try {
      const result = await this.deps.prepare(runServerId, request)
      if (isStale()) return
      if (result.state === 'current' && session.id === sessionId) void this.adoptRunHost(tabId, runServerId)
    } catch (error) {
      console.warn('[Solus] Session prepare failed; the next prompt syncs instead.', error)
    }
  }

  async useNewerCopy(tabId: string): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    const cloud = session ? this.deps.cloudHeadFor(session.id) : null
    if (!session || !cloud?.head) return
    const location = session.run.location
    const origin: SessionSyncOrigin = { knownHead: cloud.head, sourceServerId: cloud.lastRunServerId, sourceHostId: cloud.lastRunHostId }
    this.reloadsConversation.add(session.id)
    await this.requestPrepare(tabId, session, origin, null, () => this.workspace.sessionFor(tabId) !== session || session.run.location !== location)
  }

  followRunningHost(tabId: string): void {
    const session = this.workspace.sessionFor(tabId)
    const runningServerId = session ? this.deps.runningServerFor(session.id) : null
    if (!session || !runningServerId || runningServerId === this.deps.resolveId(runHost(session.run))) return
    const working = workingPlace(session.run)
    this.change(tabId, working ? openFolder(session.run.location, { serverId: runningServerId, path: working.path }, { keepProject: true }) : newChatLocation(runningServerId))
  }

  syncCardChanged(serverId: string, sessionId: string, card: StatusCardState): void {
    if (sessionSyncEnd(card, sessionId) !== 'done') return
    const tabId = this.workspace.tabIdForSession(sessionId)
    const session = tabId ? this.workspace.sessionFor(tabId) : undefined
    if (!tabId || !session || this.deps.resolveId(runHost(session.run)) !== serverId) return
    void this.adoptRunHost(tabId, serverId)
  }

  private async adoptRunHost(tabId: string, serverId: string): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    this.confirm(session.id)
    if (session.status !== 'idle' && session.status !== 'completed') return
    const meta = await this.deps.readMeta(serverId, session.id).catch(() => null)
    if (!meta || this.workspace.sessionFor(tabId) !== session) return
    if (this.deps.resolveId(runHost(session.run)) !== serverId || session.status !== 'idle' && session.status !== 'completed') return
    const reload = this.reloadsConversation.delete(session.id)
    if (reload) this.deps.notePushRefused(serverId, session.id, false)
    if (this.workspace.opening && (reload || this.awaitsRunHost(session))) {
      this.workspace.cloudTranscripts?.release(session.id)
      session.messages.splice(0, session.messages.length)
      await this.workspace.opening.resumeSession(meta, { intoTabId: tabId })
        .catch((error) => console.warn('[Solus] The conversation did not load from the run host.', error))
      return
    }
    if (!meta.cwd) return
    if (workingPlace(session.run)?.path === meta.cwd) return
    session.run.location = openFolder(session.run.location, { serverId: runHost(session.run), path: meta.cwd }, { keepProject: true })
    this.refreshRunEnvironment(tabId)
  }

  confirm(sessionId: string): void {
    this.unconfirmed.delete(sessionId)
  }

  persistedLocation(session: Pick<Session, 'id' | 'run'>): RunLocation {
    return this.unconfirmed.get(session.id) ?? session.run.location
  }

  promptFields(session: Session): Pick<PromptOptions, 'knownHead' | 'sourceHostId' | 'forkSourceSessionId'> {
    const sessionId = syncedSessionId(session)
    const source = this.originFor(session)
    if (!source) return {}
    const fields: Pick<PromptOptions, 'knownHead' | 'sourceHostId' | 'forkSourceSessionId'> = { knownHead: source.knownHead }
    const sourceHostId = this.sourceRef(source)
    if (sourceHostId) fields.sourceHostId = sourceHostId
    if (sessionId !== session.id) fields.forkSourceSessionId = sessionId
    return fields
  }
}
