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

/** The targets the dialog lists for one session. */
export type ContinuationTargets =
  | { state: 'loading' }
  /** `stayingChangedFiles`: the changed files that stay on the session's host (decision 10); 0 for none. */
  | { state: 'ready'; targets: SessionContinuationTarget[]; stayingChangedFiles: number }
  | { state: 'failed'; message: string }

/** What the continuations read and call on the workspace. */
export interface ContinuationsWorkspace {
  sessionFor(tabId: string): Session | undefined
  tabIdForSession(sessionId: string): string | undefined
  apiFor(tabId: string): Pick<SolusAPI, 'sessionContinuationTargets' | 'sessionContinue' | 'sessionContinueCancel' | 'sessionContinuationDismiss'>
  runHosts: Pick<RunHostChanges, 'change' | 'follow'>
}

/** The host facts the continuations use. Replaced in tests. */
export interface ContinuationsDeps {
  resolveId(serverId: string): string
  /** This client's id for a host that a continuation names by installation id; null when it knows no such host. */
  serverOfInstallation(installationId: string): string | null
  /** The host is gone, or this client cannot reach it now. */
  isUnreachable(serverId: string): boolean
  /** The hosts this client reaches, as targets, for a source host that cannot answer. */
  clientTargets(sourceServerId: string): SessionContinuationTarget[]
  mayDrive(serverId: string, sessionId: string): boolean
  /** This client knows a host to run work on besides `serverId`. */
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

/** One session's continuation, with the host that reported it. */
interface HeldContinuation {
  serverId: string
  continuation: SessionContinuation
}

/**
 * The continuation of each session as its source host reports it
 * (docs/plans/continue-on-another-host.md §6): from the watch reply when a
 * session opens, then from `session_continuation` events. The source host runs
 * the continuation; this client only asks, shows the state, and moves the tab
 * when the session `continued`.
 */
export class SessionContinuations {
  private readonly held = new SvelteMap<string, HeldContinuation>()
  private readonly targetsBySession = new SvelteMap<string, ContinuationTargets>()
  /** Bumps on each change of a session's state, so an RPC answer never undoes a newer event. */
  private readonly revisions = new Map<string, number>()
  private readonly targetRequests = new Map<string, number>()
  private readonly following = new Set<string>()
  /** The tab whose Continue on another host picker is open: the Run on picker in its continue mode, on that tab's action row. */
  pickerTabId = $state<string | null>(null)

  constructor(
    private readonly workspace: ContinuationsWorkspace,
    private readonly deps: ContinuationsDeps = registryDeps,
  ) {}

  /** The continuation of the tab's session on its run host now; null for none. */
  continuationFor(tabId: string): SessionContinuation | null {
    const session = this.workspace.sessionFor(tabId)
    const held = session ? this.held.get(session.id) : undefined
    if (!session || !held || held.serverId !== this.deps.resolveId(runHost(session.run))) return null
    return held.continuation
  }

  /** Whether the entry points show the action for the tab: a started session
   *  (a pending fork keeps Run on), and another host to continue on. */
  offers(tabId: string): boolean {
    const session = this.workspace.sessionFor(tabId)
    return !!session?.agentSessionId && !session.forked && this.deps.knowsOtherHost(this.deps.resolveId(runHost(session.run)))
  }

  /** This device reaches the host a continuation names, so the tab can follow the session there. */
  reaches(targetHostId: string): boolean {
    return this.deps.serverOfInstallation(targetHostId) !== null
  }

  /** Why the action cannot run for the tab now; null when it can. */
  blockedReason(tabId: string): string | null {
    const session = this.workspace.sessionFor(tabId)
    if (!session) return 'No session'
    return continueOnHostBlockedReason({
      mayDrive: this.deps.mayDrive(this.deps.resolveId(runHost(session.run)), session.id),
      readOnlyReason: session.readOnlyReason,
      continuation: this.continuationFor(tabId),
    })
  }

  /** A watch reply on the session's run host: its continuation now, or none. */
  applyWatchReply(session: Pick<Session, 'id' | 'run'>, continuation: SessionContinuation | undefined): void {
    this.apply(this.deps.resolveId(runHost(session.run)), session.id, continuation ?? null)
  }

  /** A `session_continuation` event from the session's run host. */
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

  /** The target is current: the tab follows the session there, once. */
  private follow(sessionId: string, targetHostId: string): void {
    const tabId = this.workspace.tabIdForSession(sessionId)
    const serverId = this.deps.serverOfInstallation(targetHostId)
    // A device that does not reach the target keeps the tab; the notice says so.
    if (!tabId || !serverId || this.following.has(sessionId)) return
    this.following.add(sessionId)
    void this.workspace.runHosts.follow(tabId, serverId).finally(() => this.following.delete(sessionId))
  }

  /** "Open on {host}": the tab follows a `continued` session to its target, as it does when the state arrives. */
  openOnTarget(tabId: string): void {
    const session = this.workspace.sessionFor(tabId)
    const continuation = this.continuationFor(tabId)
    if (session && continuation?.state === 'continued') this.follow(session.id, continuation.targetHostId)
  }

  targetsFor(tabId: string): ContinuationTargets {
    const session = this.workspace.sessionFor(tabId)
    return (session && this.targetsBySession.get(session.id)) ?? { state: 'loading' }
  }

  /** Open the picker for the tab; an action that cannot run says why instead. */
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

  /** Read the targets the source host reaches; the client's own hosts when the source cannot answer. */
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

  /**
   * Continue the tab's session on `targetHostId`. The source host runs it; mid-turn
   * it is `pending` until the turn ends. A source host that is offline cannot
   * run it, so the tab moves and the target syncs from the cloud copy.
   */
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

  /** "Try again" on a failed continuation: the same target. */
  tryAgain(tabId: string): Promise<boolean> {
    const continuation = this.continuationFor(tabId)
    return continuation?.state === 'failed' ? this.continueOn(tabId, continuation.targetHostId) : Promise.resolve(false)
  }

  /** "Keep here": cancel a `pending` continuation. */
  cancel(tabId: string): Promise<void> {
    return this.clear(tabId, (api, sessionId) => api.sessionContinueCancel({ sessionId }), 'Could not keep the session here')
  }

  /** Clear a `failed` or `continued` notice. */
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
