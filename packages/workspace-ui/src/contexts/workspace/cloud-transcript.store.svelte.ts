import { SvelteMap } from 'svelte/reactivity'
import type { AgentId, Session } from '@solus/contracts/types'
import type { HistoryFindRequest, SessionHistoryPage } from '@solus/contracts/session-history'
import type { SessionTurnDiff } from '@solus/contracts/session-repositories'
import { isSolusApiId, solusApiId } from '@solus/contracts/uplink'
import type { SessionCloudHead, SessionHostTurns } from '@solus/client-core/session-heads'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { serverConnections } from '@solus/client-core/server-connections'
import { sessionHistoryReader } from '@solus/client-core/session-history-page'
import type { SessionLoadTarget } from '@solus/client-core/session-loader'
import {
  readSessionCloudPage,
  sessionCloudReadSource,
  sessionCloudReadFailure,
  sessionCloudReadView,
  type SessionCloudReadFailure,
  type SessionCloudReadProgress,
  type SessionCloudReadView,
  type SessionTurnDiffView,
} from '@solus/client-core/session-cloud-read'
import { readsSessionsFromSolusApi } from '@solus/client-core/session-home'
import { LOCAL_ORGANIZATION_ID } from '../../lib/organization-filter'
import { hasSessionStarted } from '../../lib/sessionUtils'
import { serversStore } from '../connections/servers.store.svelte'
import { CLOUD_COPY_READ_ONLY_REASON, readsOnlyFromCloud, recordHomeOf } from './machine-references'
import { sessionListStore } from './session-list.store.svelte'
import { runDirectoryName, runHost } from './run-location'
import type { SessionLoader } from './session-loader'
import type { WorkspaceContext } from './workspace.context.svelte'

export interface CloudTurn {
  index: number
  timestamp: number
}

class CloudTranscript implements SessionCloudReadProgress {
  status = $state<SessionCloudReadProgress['status']>('loading')
  failure = $state<SessionCloudReadFailure | null>(null)
  hasNewerRows = $state(false)
  readonly turns = $state<CloudTurn[]>([])
  readonly diffs = new SvelteMap<number, SessionTurnDiffView>()
  newestRowAt = 0
  stopWatch: () => void = () => {}
  private readonly indexes = new Set<number>()
  constructor(readonly apiServerId: string) {}

  notePage(page: SessionHistoryPage): void {
    for (const diff of page.turnDiffs ?? []) {
      if (this.indexes.has(diff.turnIndex)) continue
      this.indexes.add(diff.turnIndex)
      this.turns.push({ index: diff.turnIndex, timestamp: diff.endedAt })
    }
  }
}

export function copyApiServerFor(factsServerId: string | null, homeServerId: string | null, readyApiServerId: () => string | null): string | null {
  if (factsServerId) return factsServerId
  return homeServerId && isSolusApiId(homeServerId) ? homeServerId : readyApiServerId()
}

export interface CloudTranscriptDeps {
  sessionFor(tabId: string): Session | undefined
  apiServerFor(session: Pick<Session, 'id' | 'organizationId'>): string | null
  cloudHeadFor(sessionId: string): SessionCloudHead | null
  hostTurnsFor(sessionId: string): SessionHostTurns
  isCloudSyncOn(session: Session): boolean | undefined
  savesSessionsToCloud(session: Pick<Session, 'organizationId'>): boolean
  readPage(apiServerId: string, request: { sessionId: string; provider: AgentId; before?: string; find?: HistoryFindRequest; replyLayout?: boolean; turnLimit?: number }): Promise<SessionHistoryPage>
  readDiff(apiServerId: string, sessionId: string, turnIndex: number): Promise<SessionTurnDiff>
  watchRows(apiServerId: string, sessionId: string, onNewerRows: () => void): () => void
  displayCwdOf(session: Session): string
  isMachineGone(serverId: string): boolean
  sessionLoader: Pick<SessionLoader, 'load'>
}

export interface CloudTranscriptState {
  view: SessionCloudReadView | null
  shouldRead: boolean
}

export class CloudTranscriptStore {
  private readonly copies = new SvelteMap<string, CloudTranscript>()

  constructor(private readonly deps: CloudTranscriptDeps) {}

  shows(sessionId: string): boolean {
    return this.copies.has(sessionId)
  }

  turnsFor(sessionId: string): readonly CloudTurn[] {
    return this.copies.get(sessionId)?.turns ?? []
  }

  diffFor(sessionId: string, turnIndex: number): SessionTurnDiffView | undefined {
    return this.copies.get(sessionId)?.diffs.get(turnIndex)
  }

  stateFor(session: Session, runServerId: string, isRunHostAway: boolean): CloudTranscriptState {
    const copy = this.copies.get(session.id)
    const hasStarted = hasSessionStarted(session)
    const hasHostRows = !copy && (session.messages.length > 0 || session.loadingHistory)
    const source = sessionCloudReadSource({
      hasStarted,
      hasHostRows,
      isSignedIn: !hasStarted || hasHostRows || this.deps.apiServerFor(session) !== null,
      runServerId,
      isRunHostAway,
      isHostReadUnavailable: readsOnlyFromCloud(session),
      runTurn: this.deps.hostTurnsFor(session.id).of(runServerId),
      cloud: this.deps.cloudHeadFor(session.id),
    })
    if (source !== null && !copy && !this.deps.savesSessionsToCloud(session)) return { view: { kind: 'sync-off' }, shouldRead: false }
    const isLive = session.status !== 'idle' && session.status !== 'completed'
    const hasLiveRows = isLive || (!!copy && (session.messages.at(-1)?.timestamp ?? 0) > copy.newestRowAt)
    return {
      view: sessionCloudReadView({
        source, read: copy ?? null, messageCount: session.messages.length, isTurnLive: hasLiveRows,
        isCloudSyncOn: isRunHostAway ? this.deps.isCloudSyncOn(session) : undefined,
      }),
      shouldRead: source === 'cloud' && !copy,
    }
  }

  hasNoMachine(session: Session): boolean {
    return hasSessionStarted(session)
      && (session.readOnlyReason === CLOUD_COPY_READ_ONLY_REASON || this.deps.isMachineGone(runHost(session.run)))
  }

  showsAwayHostCard(session: Session, runServerId: string): boolean {
    return !this.hasNoMachine(session) && session.messages.length === 0 && this.stateFor(session, runServerId, true).view !== null
  }

  async open(tabId: string): Promise<void> {
    const session = this.deps.sessionFor(tabId)
    if (!session || this.copies.has(session.id) || session.messages.length > 0) return
    if (!this.deps.savesSessionsToCloud(session)) return
    const apiServerId = this.deps.apiServerFor(session)
    if (!apiServerId) return
    const target: SessionLoadTarget = {
      sessionId: session.id,
      serverId: apiServerId,
      source: 'cloud',
      provider: session.run.provider ?? 'claude-code',
    }
    const copy = new CloudTranscript(apiServerId)
    this.copies.set(session.id, copy)
    copy.stopWatch = this.deps.watchRows(apiServerId, session.id, () => { copy.hasNewerRows = true })
    const isCurrent = () => this.copies.get(session.id) === copy && this.deps.sessionFor(tabId) === session
    let paintedCache = false
    const markReady = (active: Session, page: SessionHistoryPage) => {
      copy.notePage(page)
      copy.newestRowAt = active.messages.at(-1)?.timestamp ?? 0
      copy.status = 'ready'
    }
    try {
      await this.deps.sessionLoader.load({
        tabId,
        target,
        displayCwd: this.deps.displayCwdOf(session),
        allowCold: true,
        isCurrent,
        onSeeded: (active, cached) => {
          paintedCache = true
          markReady(active, cached)
        },
        onPageLoaded: (page) => {
          if (isCurrent()) copy.notePage(page)
        },
        onApplied: (active, page) => {
          if (!paintedCache && active.messages.length > 0 && copy.status === 'loading') {
            markReady(active, page)
            return
          }
          markReady(active, page)
        },
      })
    } catch (error) {
      if (!isCurrent() || paintedCache) return
      console.warn('[Solus] The cloud copy of the session did not load.', error)
      copy.failure = error instanceof Error ? sessionCloudReadFailure(error) : { cause: 'unknown', code: null }
      copy.status = 'error'
    }
  }

  async reload(tabId: string): Promise<void> {
    const session = this.deps.sessionFor(tabId)
    if (!session || !this.copies.has(session.id)) return
    this.release(session.id)
    session.messages.splice(0, session.messages.length)
    session.historyCursor = null
    session.historyPendingMessages = undefined
    session.historyTruncated = false
    await this.open(tabId)
  }

  release(sessionId: string): void {
    this.copies.get(sessionId)?.stopWatch()
    this.copies.delete(sessionId)
  }

  reader(session: Session) {
    const copy = this.copies.get(session.id)
    if (!copy) return null
    return {
      serverId: copy.apiServerId,
      read: (before: string, turnLimit: number) => this.readPage(session, copy, before, turnLimit),
      find: async (before: string, find: HistoryFindRequest) => {
        const page = await this.deps.readPage(copy.apiServerId, {
          sessionId: session.id, provider: session.run.provider ?? 'claude-code', before, find, replyLayout: true,
        })
        if (this.copies.get(session.id) === copy && page.findWindow) copy.notePage(page)
        return page
      },
    }
  }

  async loadDiff(sessionId: string, turnIndex: number): Promise<void> {
    const copy = this.copies.get(sessionId)
    const known = copy?.diffs.get(turnIndex)
    if (!copy || (known && known.status !== 'error')) return
    copy.diffs.set(turnIndex, { status: 'loading' })
    try {
      const diff = await this.deps.readDiff(copy.apiServerId, sessionId, turnIndex)
      copy.diffs.set(turnIndex, diff.status === 'available' && diff.patch.trim() === '' ? { status: 'no-change' } : diff)
    } catch {
      copy.diffs.set(turnIndex, { status: 'error' })
    }
  }

  private async readPage(session: Session, copy: CloudTranscript, before: string | undefined, turnLimit?: number): Promise<SessionHistoryPage> {
    const page = await this.deps.readPage(copy.apiServerId, { sessionId: session.id, provider: session.run.provider ?? 'claude-code', before, turnLimit })
    if (this.copies.get(session.id) === copy) copy.notePage(page)
    return page
  }
}

export function workspaceCloudTranscriptDeps(workspace: WorkspaceContext): CloudTranscriptDeps {
  return {
    sessionFor: (tabId) => workspace.sessionFor(tabId),
    apiServerFor: (session) => copyApiServerFor(
      sessionListStore.cloud.apiServerFor(session.id),
      sessionListStore.listed(session.id)?.homeServerId ?? (session.organizationId ? solusApiId(session.organizationId) : null),
      readySolusApiId,
    ),
    cloudHeadFor: (sessionId) => sessionListStore.cloud.headFor(sessionId),
    hostTurnsFor: (sessionId) => sessionListStore.hostTurnsFor(sessionId),
    isCloudSyncOn: (session) => recordHomeOf(session) ? undefined : hostCatalog.cloudKeepsSessions(),
    savesSessionsToCloud: (session) => {
      const { organizationId } = session
      return !organizationId || organizationId === LOCAL_ORGANIZATION_ID || readsSessionsFromSolusApi(organizationId, serversStore)
    },
    readPage: (apiServerId, request) => readSessionCloudPage(
      serverConnections.apiFor(apiServerId), request, { reader: sessionHistoryReader, serverId: apiServerId },
    ),
    readDiff: (apiServerId, sessionId, turnIndex) => serverConnections.apiFor(apiServerId).sessionTurnDiff(sessionId, turnIndex),
    watchRows: (apiServerId, sessionId, onNewerRows) => serverConnections.eventsFor(apiServerId).subscribe('session.transcriptChanged', (event) => {
      if (event.sessionId === sessionId) onNewerRows()
    }),
    displayCwdOf: (session) => runDirectoryName(session.run),
    isMachineGone: (serverId) => serversStore.readinessFor(serverId).readiness === 'gone' && !serverConnections.isLocalHostOff(serverId),
    sessionLoader: workspace.sessionLoader,
  }
}

function readySolusApiId(): string | null {
  const isReady = (serverId: string) => serversStore.readinessFor(serverId).readiness === 'ready'
  const active = serversStore.activeCloudServerId
  if (active && isReady(active)) return active
  return serversStore.workspaces.map((workspace) => solusApiId(workspace.organizationId)).find(isReady) ?? null
}
