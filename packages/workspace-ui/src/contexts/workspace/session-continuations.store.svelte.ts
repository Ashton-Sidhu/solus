import { SvelteMap } from 'svelte/reactivity'
import type { Session } from '@solus/contracts/types'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { SessionContinuation, SessionContinuationTarget, SessionContinueRequest } from '@solus/contracts/session-continuation'
import { serverConnections } from '@solus/client-core/server-connections'
import { isHostAvailable } from '@solus/client-core/host-readiness'
import { serversStore } from '../connections/servers.store.svelte'
import { canDriveSession } from '../sharing/resource-roles'
import { isHostOffline } from '../../components/input/lib/run-host-row'
import { continueOnHostBlockedReason } from '../../components/servers/lib/continue-on-host'
import { toasts } from '../../lib/toasts'
import { openFolder, runHost } from './run-location'
import type { RunHostChanges } from './run-host-changes'

export type ContinuationTargets =
  | { state: 'loading' }
  | { state: 'ready'; targets: SessionContinuationTarget[]; stayingChangedFiles: number }
  | { state: 'failed'; message: string }

export interface ContinuationsWorkspace {
  sessionFor(tabId: string): Session | undefined
  tabIdForSession(sessionId: string): string | undefined
  apiFor(tabId: string): Pick<SolusAPI, 'sessionContinuationTargets' | 'sessionContinue' | 'sessionContinueCancel' | 'sessionContinuationDismiss'>
  runHosts: Pick<RunHostChanges, 'change' | 'follow'>
}

export interface ContinuationsDeps {
  resolveId(serverId: string): string
  serverOfInstallation(installationId: string): string | null
  isUnreachable(serverId: string): boolean
  clientTargets(sourceServerId: string): SessionContinuationTarget[]
  mayDrive(serverId: string, sessionId: string): boolean
  knowsOtherHost(serverId: string): boolean
}

const registryDeps: ContinuationsDeps = {
  resolveId: (serverId) => serverConnections.resolveId(serverId),
  serverOfInstallation: (installationId) => {
    const serverId = serverConnections.resolveId(installationId)
    return serversStore.hostFor(serverId) ? serverId : null
  },
  isUnreachable: (serverId) => serverConnections.presenceOf(serverId) === 'gone' || isHostOffline(serversStore.readinessFor(serverId)),
  clientTargets: (sourceServerId) => serversStore.executionServers
    .filter((server) => server.id !== sourceServerId)
    .map((server) => ({
      hostId: server.installationId ?? server.id,
      label: server.label,
      os: server.os ?? null,
      reason: isHostAvailable(serversStore.readinessFor(server.id)) ? null : 'Offline',
    })),
  mayDrive: (serverId, sessionId) => canDriveSession(serverId, sessionId, 'drive.prompt'),
  knowsOtherHost: (serverId) => serversStore.executionServers.some((server) => server.id !== serverId),
}

interface HeldContinuation {
  serverId: string
  continuation: SessionContinuation
}

export class SessionContinuations {
  private readonly held = new SvelteMap<string, HeldContinuation>()
  private readonly targetsBySession = new SvelteMap<string, ContinuationTargets>()
  private readonly revisions = new Map<string, number>()
  private readonly targetRequests = new Map<string, number>()
  private readonly following = new Set<string>()
  pickerTabId = $state<string | null>(null)

  constructor(
    private readonly workspace: ContinuationsWorkspace,
    private readonly deps: ContinuationsDeps = registryDeps,
  ) {}

  continuationFor(tabId: string): SessionContinuation | null {
    const session = this.workspace.sessionFor(tabId)
    const held = session ? this.held.get(session.id) : undefined
    if (!session || !held || held.serverId !== this.deps.resolveId(runHost(session.run))) return null
    return held.continuation
  }

  offers(tabId: string): boolean {
    const session = this.workspace.sessionFor(tabId)
    return !!session?.agentSessionId && !session.forked && this.deps.knowsOtherHost(this.deps.resolveId(runHost(session.run)))
  }

  reaches(targetHostId: string): boolean {
    return this.deps.serverOfInstallation(targetHostId) !== null
  }

  blockedReason(tabId: string): string | null {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return 'No session'
    return continueOnHostBlockedReason({
      mayDrive: this.deps.mayDrive(this.deps.resolveId(runHost(session.run)), session.id),
      readOnlyReason: session.readOnlyReason,
      continuation: this.continuationFor(tabId),
    })
  }

  applyWatchReply(session: Pick<Session, 'id' | 'run'>, continuation: SessionContinuation | undefined): void {
    this.apply(this.deps.resolveId(runHost(session.run)), session.id, continuation ?? null)
  }

  applyEvent(serverId: string, sessionId: string, continuation: SessionContinuation | null): void {
    this.apply(this.deps.resolveId(serverId), sessionId, continuation)
  }

  private apply(serverId: string, sessionId: string, continuation: SessionContinuation | null): void {
    this.revisions.set(sessionId, (this.revisions.get(sessionId) ?? 0) + 1)
    if (!continuation) {
      if (this.held.get(sessionId)?.serverId === serverId) this.held.delete(sessionId)
      return
    }
    this.held.set(sessionId, { serverId, continuation })
    if (continuation.state === 'continued') this.follow(sessionId, continuation.targetHostId)
  }

  private follow(sessionId: string, targetHostId: string): void {
    const tabId = this.workspace.tabIdForSession(sessionId)
    const serverId = this.deps.serverOfInstallation(targetHostId)
    if (!tabId || !serverId || this.following.has(sessionId)) return
    this.following.add(sessionId)
    void this.workspace.runHosts.follow(tabId, serverId).finally(() => this.following.delete(sessionId))
  }

  openOnTarget(tabId: string): void {
    const session = this.workspace.sessionFor(tabId)
    const continuation = this.continuationFor(tabId)
    if (session && continuation?.state === 'continued') this.follow(session.id, continuation.targetHostId)
  }

  targetsFor(tabId: string): ContinuationTargets {
    const session = this.workspace.sessionFor(tabId)
    return (session && this.targetsBySession.get(session.id)) ?? { state: 'loading' }
  }

  openPicker(tabId: string): void {
    const reason = this.blockedReason(tabId)
    if (reason) {
      toasts.info(reason)
      return
    }
    this.pickerTabId = tabId
  }

  closePicker(): void {
    this.pickerTabId = null
  }

  async loadTargets(tabId: string): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    const sourceServerId = this.deps.resolveId(runHost(session.run))
    if (this.deps.isUnreachable(sourceServerId)) {
      this.targetsBySession.set(session.id, { state: 'ready', targets: this.deps.clientTargets(sourceServerId), stayingChangedFiles: 0 })
      return
    }
    const request = (this.targetRequests.get(session.id) ?? 0) + 1
    this.targetRequests.set(session.id, request)
    if (!this.targetsBySession.has(session.id)) this.targetsBySession.set(session.id, { state: 'loading' })
    try {
      const { targets, stayingChangedFiles } = await this.workspace.apiFor(tabId).sessionContinuationTargets({ sessionId: session.id })
      if (this.targetRequests.get(session.id) === request) {
        this.targetsBySession.set(session.id, { state: 'ready', targets, stayingChangedFiles: stayingChangedFiles ?? 0 })
      }
    } catch (error) {
      if (this.targetRequests.get(session.id) === request) {
        this.targetsBySession.set(session.id, { state: 'failed', message: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  async continueOn(tabId: string, targetHostId: string, opts: Pick<SessionContinueRequest, 'questionId' | 'nextPrompt'> = {}): Promise<boolean> {
    const session = this.workspace.sessionFor(tabId)
    if (!session || this.blockedReason(tabId)) return false
    const sourceServerId = this.deps.resolveId(runHost(session.run))
    if (this.deps.isUnreachable(sourceServerId)) {
      const serverId = this.deps.serverOfInstallation(targetHostId)
      return !!serverId && this.workspace.runHosts.change(tabId, openFolder(session.run.location, { serverId, path: '~' }, { keepProject: true }))
    }
    const revision = this.revisions.get(session.id) ?? 0
    try {
      const continuation = await this.workspace.apiFor(tabId).sessionContinue({ sessionId: session.id, targetHostId, ...opts })
      if ((this.revisions.get(session.id) ?? 0) === revision) this.apply(sourceServerId, session.id, continuation)
      return true
    } catch (error) {
      toasts.error('Could not continue on that host', { description: error instanceof Error ? error.message : String(error) })
      return false
    }
  }

  tryAgain(tabId: string): Promise<boolean> {
    const continuation = this.continuationFor(tabId)
    return continuation?.state === 'failed' ? this.continueOn(tabId, continuation.targetHostId) : Promise.resolve(false)
  }

  cancel(tabId: string): Promise<void> {
    return this.clear(tabId, (api, sessionId) => api.sessionContinueCancel({ sessionId }), 'Could not keep the session here')
  }

  dismiss(tabId: string): Promise<void> {
    return this.clear(tabId, (api, sessionId) => api.sessionContinuationDismiss({ sessionId }), 'Could not dismiss the notice')
  }

  private async clear(
    tabId: string,
    call: (api: ReturnType<ContinuationsWorkspace['apiFor']>, sessionId: string) => Promise<void>,
    failureTitle: string,
  ): Promise<void> {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return
    const serverId = this.deps.resolveId(runHost(session.run))
    const revision = this.revisions.get(session.id) ?? 0
    try {
      await call(this.workspace.apiFor(tabId), session.id)
      if ((this.revisions.get(session.id) ?? 0) === revision) this.apply(serverId, session.id, null)
    } catch (error) {
      toasts.error(failureTitle, { description: error instanceof Error ? error.message : String(error) })
    }
  }
}
