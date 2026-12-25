import { SvelteMap } from 'svelte/reactivity'
import { z } from 'zod'
import { EMPTY_SESSION_VIEW, settleFor, withLatestSessionRead, type SessionChange, type SessionReadAction, type SessionState, type SessionView } from '@solus/contracts/session-state'
import type { SessionMeta, SessionRecord, SessionRecordList, SessionRecordListFilter, SessionRecordStatus } from '@solus/contracts/types'
import type { ResourceRole } from '@solus/contracts/sharing'
import { serverConnections } from '@solus/client-core/server-connections'
import { connectedRunnerFor, knownRunnerFor } from '@solus/client-core/session-runner'
import { readsSessionsFromSolusApi, sessionHomeId } from '@solus/client-core/session-home'
import { onSessionMetaRead, readSessionMeta } from '@solus/client-core/session-meta'
import { SessionHostTurns, SessionHostTurnsBook } from '@solus/client-core/session-heads'
import { sessionCloudState, type SessionCloudState } from '@solus/client-core/session-cloud-state'
import { isSolusApiId, organizationIdOfSolusApiId } from '@solus/contracts/uplink'
import { WORKSPACE_SESSION_IDS_MAX } from '@solus/contracts/solus-api/queries'
import { keepEqual } from '@solus/client-core/keep-equal'
import { savesSessionsToCloud } from '../../lib/organization-filter'
import { sessionPullRequestsStore } from '../prs/session-pull-requests.store.svelte'
import { rememberRoles } from '../sharing/resource-roles'
import { usesWindowFilter, visibleInWindow } from '@solus/client-core/organization-filter'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { newGrants, sessionShareOf, type SessionShare } from './shared-sessions'
import { CloudSessions } from './cloud-sessions.svelte'
import { completeSessionTree } from '@solus/client-core/session-completion'
import { queuedChangeFor, sessionListOutbox, waitsForHost, type SessionListOutbox } from '@solus/client-core/session-list-outbox'
import { clearCachedSessionList, loadCachedSessionList, saveCachedSessionList, type CachedHostSessions } from './session-list-cache'

export interface ListedSession {
  serverId: string
  homeServerId: string
  runnerOffline: boolean
  awayRunnerServerId?: string
  sessionId: string
  organizationId?: string
  automationId?: string
  serviceName?: string
  title: string | null
  projectPath: string | null
  projectId?: string
  createdAt: number
  lastActivityAt: number
  status: SessionRecordStatus
  branch: string | null
  ownerKey: string
  role?: ResourceRole
  opensWith: Pick<SessionMeta, 'provider' | 'projectPath' | 'cwd'>
  earlierProviders?: SessionRecord['earlierProviders']
  share?: SessionShare
  cloudOnly?: true
  repositoryKey?: string | null
}

export interface FormerShare {
  title: string | null
  share: SessionShare
}

const OPENED_SHARES_KEY = 'solus:opened-shared-sessions'
const OPENED_SHARES_LIMIT = 500
const openedSharesSchema = z.array(z.tuple([z.string(), z.number()]))

function loadOpenedShares(): [string, number][] {
  try {
    const raw = globalThis.localStorage?.getItem(OPENED_SHARES_KEY)
    return raw ? openedSharesSchema.catch([]).parse(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

function saveOpenedShares(opened: Map<string, number>): void {
  try {
    globalThis.localStorage?.setItem(OPENED_SHARES_KEY, JSON.stringify([...opened].slice(-OPENED_SHARES_LIMIT)))
  } catch {
  }
}

export type SessionListState = SessionState & SessionView

export interface SessionListTarget {
  serverId: string
  sessionId: string
  organizationId?: string | null
  publication?: SessionRecord['publication']
}

export type ListChangeDelivery = 'sent' | 'queued'

export interface SessionListHosts {
  connectedRunnerFor(runnerHostId: string): string | null
  knownRunnerFor?(hostId: string): string | null
  serverIds(): string[]
  isCloudHost?(serverId: string): boolean
  savesSessionsToCloud?(organizationId: string): boolean
}

const registryHosts: SessionListHosts = {
  connectedRunnerFor: (runnerHostId) => connectedRunnerFor(runnerHostId),
  knownRunnerFor: (hostId) => knownRunnerFor(hostId),
  serverIds: () => serverConnections.serverIds(),
  isCloudHost: (serverId) => hostCatalog.cloudHostIds().has(serverId),
  savesSessionsToCloud,
}

const NO_RECORDS: SessionRecordList = { records: [], indexing: false }

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

function listFilter(knownRevision: string | undefined, settledAfter: number | undefined): SessionRecordListFilter | undefined {
  if (!knownRevision && settledAfter === undefined) return undefined
  return { ...(knownRevision && { knownRevision }), ...(settledAfter !== undefined && { settledAfter }) }
}

export function completedWindowStart(days: number, now: number): number {
  return Math.floor((now - days * DAY_MS) / HOUR_MS) * HOUR_MS
}

interface CompletedWindowSource {
  values: { sidebarCompletedRetentionDays: number }
  onChange(listener: () => void): () => void
}

const NO_STATE: SessionListState = { settledAt: null, settledBy: null, archivedAt: null, snoozedUntil: null, snoozeNote: null }

export class SessionListStore {
  private listedBySession = new SvelteMap<string, ListedSession>()
  private statesBySession = new SvelteMap<string, SessionState>()
  private viewsBySession = new SvelteMap<string, SessionView>()
  private archivedHomes = new Map<string, string>()
  private watchedServerIds = new Set<string>()
  private sessionSources = new Map<string, boolean>()
  private grantsSeenUntil = new Map<string, number>()
  private shareListeners = new Set<(granted: ListedSession[]) => void>()
  private recordListeners = new Set<(serverId: string, records: readonly SessionRecord[]) => void>()
  private formerShares = new SvelteMap<string, FormerShare>()
  private openedShares = new SvelteMap<string, number>(loadOpenedShares())
  private listedRecords = new Map<string, Map<string, SessionRecord>>()
  private hostRecords = new Map<string, SessionRecord[]>()
  private hostRevisions = new Map<string, string>()
  private hostLoads = new Map<string, { api: ReturnType<typeof serverConnections.apiFor>; generation: number | undefined; promise: Promise<void> }>()
  private cacheSaveTimer: ReturnType<typeof setTimeout> | null = null
  private coldHydrateTimer: ReturnType<typeof setTimeout> | null = null
  private hasCompletedInitialLoad = $state(false)
  private initialLoadRunning = $state(false)
  private coldHydrating = $state(false)
  private hostTurnsBySession = new SvelteMap<string, SessionHostTurns>()
  private readonly hostTurnsBook = new SessionHostTurnsBook(this.hostTurnsBySession)
  private askedHostTurns = new Set<string>()
  private completedWindowDays: number | null = null
  private openSessionIds: (serverId: string) => readonly string[] = () => []
  readonly cloud: CloudSessions

  constructor(
    private readonly hosts: SessionListHosts = registryHosts,
    private readonly startedAt = Date.now(),
    private readonly readMeta: (serverId: string, sessionId: string) => Promise<SessionMeta | null> = readSessionMeta,
    private readonly outbox: SessionListOutbox = sessionListOutbox,
  ) {
    this.cloud = new CloudSessions(hosts, {
      isListedByHost: (sessionId) => this.listedBySession.has(sessionId),
      isArchived: (sessionId) => this.viewsBySession.get(sessionId)?.archivedAt != null,
      rowChanged: (sessionId) => this.showCloudState(sessionId),
      copyGone: (serverId, sessionId) => void this.loadSession(serverId, sessionId),
    })
    onSessionMetaRead((serverId, meta) => this.noteSessionMeta(serverId, meta))
  }

  get isInitialLoading(): boolean {
    return this.initialLoadRunning && this.listedBySession.size === 0
  }

  get isColdHydrating(): boolean {
    return this.coldHydrating
  }

  restoreCached(): void {
    const cachedHosts = loadCachedSessionList()
    if (!cachedHosts.length) return
    const knownServerIds = new Set(this.hosts.serverIds())
    for (const cached of cachedHosts) {
      if (knownServerIds.size > 0 && !knownServerIds.has(cached.serverId)) continue
      if (this.hostRecords.has(cached.serverId)) continue
      this.hostRecords.set(cached.serverId, cached.records)
      if (cached.revision) this.hostRevisions.set(cached.serverId, cached.revision)
      if (cached.cloudRows?.length && isSolusApiId(cached.serverId)) {
        this.cloud.restoreRows(cached.serverId, cached.cloudRows)
      }
      this.applyHostRecords(cached.serverId, cached.records, false)
    }
  }

  recordsForHost(serverId: string): SessionRecord[] {
    return this.hostRecords.get(serverId) ?? []
  }

  cachedHosts(): Array<{ serverId: string; records: SessionRecord[] }> {
    const hosts: Array<{ serverId: string; records: SessionRecord[] }> = []
    for (const [serverId, records] of this.hostRecords) {
      if (records.length > 0) hosts.push({ serverId, records })
    }
    return hosts
  }

  useCompletedWindow(source: CompletedWindowSource): () => void {
    const follow = () => {
      const days = source.values.sidebarCompletedRetentionDays
      const previous = this.completedWindowDays
      this.completedWindowDays = days
      if (previous === null || days <= previous) return
      this.hostRevisions.clear()
      if (this.hasCompletedInitialLoad) void this.load()
    }
    follow()
    const stop = source.onChange(follow)
    return () => {
      stop()
      this.completedWindowDays = null
    }
  }

  followOpenSessions(openSessionIds: (serverId: string) => readonly string[]): () => void {
    this.openSessionIds = openSessionIds
    return () => { this.openSessionIds = () => [] }
  }

  private async settledAfterFor(serverId: string): Promise<number | undefined> {
    const days = this.completedWindowDays
    if (days === null || isSolusApiId(serverId)) return undefined
    const capabilities = await serverConnections.capabilitiesFor(serverId).catch(() => null)
    return capabilities?.sessionListSettledAfter ? completedWindowStart(days, Date.now()) : undefined
  }

  private async readOpenOutOfList(api: ReturnType<typeof serverConnections.apiFor>, serverId: string, records: readonly SessionRecord[], settledAfter: number | undefined): Promise<SessionRecord[]> {
    if (settledAfter === undefined) return []
    const answered = new Set(records.map((record) => record.sessionId))
    const missing = [...new Set(this.openSessionIds(serverId))].filter((sessionId) => !answered.has(sessionId))
    const found: SessionRecord[] = []
    for (let at = 0; at < missing.length; at += WORKSPACE_SESSION_IDS_MAX) {
      const sessionIds = missing.slice(at, at + WORKSPACE_SESSION_IDS_MAX)
      const answer = await api.sessionRecordList({ scope: 'all', sessionIds, limit: sessionIds.length }).catch(() => null)
      if (answer) found.push(...answer.records)
    }
    return found
  }

  private adoptOutOfList(serverId: string, records: readonly SessionRecord[]): void {
    for (const record of records) {
      if (this.listedBySession.has(record.sessionId)) continue
      this.writeState(record.sessionId, record.state)
      this.writeView(record.sessionId, record.view, serverId)
    }
  }

  clearCache(): void {
    if (this.cacheSaveTimer) {
      clearTimeout(this.cacheSaveTimer)
      this.cacheSaveTimer = null
    }
    this.hostRevisions.clear()
    this.hostRecords.clear()
    this.viewsBySession.clear()
    clearCachedSessionList()
  }

  private scheduleCacheSave(): void {
    if (this.cacheSaveTimer) return
    this.cacheSaveTimer = setTimeout(() => {
      this.cacheSaveTimer = null
      const hosts: CachedHostSessions[] = []
      for (const [serverId, records] of this.hostRecords) {
        const cloudRows = isSolusApiId(serverId) ? this.cloud.rowsFor(serverId) : undefined
        const entry: CachedHostSessions = {
          serverId,
          records,
        }
        const revision = this.hostRevisions.get(serverId)
        if (revision) entry.revision = revision
        if (cloudRows?.length) entry.cloudRows = cloudRows
        hosts.push(entry)
      }
      saveCachedSessionList(hosts)
    }, 250)
  }

  private beginColdHydration(): void {
    if (this.hasCompletedInitialLoad) return
    this.coldHydrating = true
    if (this.coldHydrateTimer) clearTimeout(this.coldHydrateTimer)
    this.coldHydrateTimer = setTimeout(() => {
      this.coldHydrateTimer = null
      this.coldHydrating = false
    }, 1500)
  }

  private endColdHydration(): void {
    if (this.coldHydrateTimer) {
      clearTimeout(this.coldHydrateTimer)
      this.coldHydrateTimer = null
    }
    this.hasCompletedInitialLoad = true
    this.coldHydrating = false
  }

  async load(): Promise<void> {
    const serverIds = this.hosts.serverIds()
    if (!this.hasCompletedInitialLoad) {
      this.initialLoadRunning = true
      this.beginColdHydration()
    }
    try {
      await Promise.all(serverIds.map((serverId) => this.loadHost(serverId)))
    } finally {
      this.initialLoadRunning = false
      if (serverIds.length > 0) this.endColdHydration()
    }
  }

  private applyHostRecords(serverId: string, sourceRecords: readonly SessionRecord[], announce: boolean): SessionRecord[] {
    if (isSolusApiId(serverId)) {
      for (const record of sourceRecords) this.cloud.writeRecord(serverId, record)
    }
    const records = isSolusApiId(serverId)
      ? sourceRecords.filter((record) => !this.runsOnConnectedPersonalHost(record))
      : sourceRecords.filter((record) => this.homeOf(serverId, record) === serverId)
    const answered = new Set(records.map((record) => record.sessionId))
    for (const [sessionId, homes] of this.listedRecords) {
      if (!homes.has(serverId) || answered.has(sessionId)) continue
      this.dropListedRecord(serverId, sessionId)
    }
    for (const record of records) this.writeListed(serverId, record)
    sessionPullRequestsStore.adopt(serverId, records)
    if (announce) {
      this.announceRecords(serverId, records)
      this.announceNewGrants(serverId, records)
    }
    return records
  }

  private loadHost(serverId: string): Promise<void> {
    this.watchHost(serverId)
    const api = serverConnections.apiFor(serverId)
    const generation = serverConnections.connectionFor(serverId)?.link.sessionGeneration
    const existing = this.hostLoads.get(serverId)
    if (existing?.api === api && existing.generation === generation) return existing.promise
    const promise = this.readHost(serverId, api, generation).finally(() => {
      if (this.hostLoads.get(serverId)?.promise === promise) this.hostLoads.delete(serverId)
    })
    this.hostLoads.set(serverId, { api, generation, promise })
    return promise
  }

  private async readHost(serverId: string, api: ReturnType<typeof serverConnections.apiFor>, generation: number | undefined): Promise<void> {
    const isSource = this.isSessionSource(serverId)
    const isCurrent = () => serverConnections.apiFor(serverId) === api && this.isSessionSource(serverId) === isSource
      && serverConnections.connectionFor(serverId)?.link.sessionGeneration === generation
    if (isSolusApiId(serverId)) {
      this.sessionSources.set(serverId, isSource)
      if (isSource) {
        void this.cloud.load(serverId).then(() => {
          if (serverConnections.apiFor(serverId) === api) this.scheduleCacheSave()
        })
      }
    }
    const knownRevision = isSource ? this.hostRevisions.get(serverId) : undefined
    const hasExistingForHost = this.hostRecords.has(serverId)
    const onFirstPage = isSource && !hasExistingForHost && !knownRevision
      ? (firstPage: { records: SessionRecord[]; indexing: boolean }) => {
          if (!isCurrent()) return
          if (!firstPage.records.length) return
          const records = isSolusApiId(serverId)
            ? firstPage.records.filter((record) => !this.runsOnConnectedPersonalHost(record))
            : firstPage.records.filter((record) => this.homeOf(serverId, record) === serverId)
          for (const record of records) this.writeListed(serverId, record)
          sessionPullRequestsStore.adopt(serverId, records)
        }
      : undefined
    const settledAfter = isSource ? await this.settledAfterFor(serverId) : undefined
    if (!isCurrent()) return
    const answer = isSource
      ? await api.sessionRecordList(listFilter(knownRevision, settledAfter), onFirstPage).catch(() => null)
      : NO_RECORDS
    if (!answer || !isCurrent()) return
    if (answer.unchanged) {
      const existingRecords = this.hostRecords.get(serverId)
      if (existingRecords) {
        const filtered = isSolusApiId(serverId)
          ? existingRecords.filter((record) => !this.runsOnConnectedPersonalHost(record))
          : existingRecords.filter((record) => this.homeOf(serverId, record) === serverId)
        this.announceRecords(serverId, filtered)
      }
      return
    }
    const outOfList = await this.readOpenOutOfList(api, serverId, answer.records, settledAfter)
    if (!isCurrent()) return
    this.hostRecords.set(serverId, answer.records)
    if (answer.revision) this.hostRevisions.set(serverId, answer.revision)
    else this.hostRevisions.delete(serverId)
    this.applyHostRecords(serverId, answer.records, true)
    this.adoptOutOfList(serverId, outOfList)
    if (outOfList.length) this.announceRecords(serverId, outOfList)
    this.scheduleCacheSave()
  }

  async loadConnected(serverId: string, reset = false): Promise<void> {
    if (reset) this.hostRevisions.delete(serverId)
    if (isSolusApiId(serverId)) return this.load()
    const homes = this.hosts.serverIds().filter((id) => id === serverId || isSolusApiId(id))
    await Promise.all(homes.map((id) => this.loadHost(id)))
  }

  private isSessionSource(serverId: string): boolean {
    const organizationId = organizationIdOfSolusApiId(serverId)
    return organizationId === null || readsSessionsFromSolusApi(organizationId, this.hosts)
  }

  readChangedSources(): void {
    let hasChanged = false
    for (const [serverId, wasSource] of this.sessionSources) {
      const isSource = this.isSessionSource(serverId)
      if (isSource === wasSource) continue
      this.sessionSources.set(serverId, isSource)
      hasChanged = true
    }
    if (hasChanged) void this.load()
  }

  private async loadSession(serverId: string, sessionId: string): Promise<void> {
    if (!this.isSessionSource(serverId)) return
    const api = serverConnections.apiFor(serverId)
    const previousView = this.viewsBySession.get(sessionId)
    const record = await api.sessionRecordGet(sessionId).catch(() => undefined)
    if (record === undefined || serverConnections.apiFor(serverId) !== api) return
    const current = this.listedRecords.get(sessionId)?.get(serverId)
    if (record && current && current.lastActivityAt > record.lastActivityAt) return
    if (record && isSolusApiId(serverId)) this.cloud.writeRecord(serverId, record)
    const isListed = !!record && record.listed !== false && !record.parentSessionId
      && (isSolusApiId(serverId) || this.homeOf(serverId, record) === serverId)
    if (record) {
      this.hostRevisions.delete(serverId)
      this.announceRecords(serverId, [record])
    }
    if (isListed) {
      this.writeListed(serverId, record)
      this.announceNewGrants(serverId, [record])
    } else {
      this.loadUnlistedRecord(serverId, sessionId, record, this.viewsBySession.get(sessionId) === previousView)
    }
    const isHome = record && (isSolusApiId(serverId) || this.homeOf(serverId, record) === serverId)
    sessionPullRequestsStore.adoptSession(serverId, sessionId, isHome ? record : null)
  }

  private loadUnlistedRecord(serverId: string, sessionId: string, record: SessionRecord | null, viewIsCurrent: boolean): void {
    this.dropListedRecord(serverId, sessionId)
    if (!record) return
    if (record.view?.archivedAt != null && viewIsCurrent && !this.listedBySession.has(sessionId)
      && this.homeOf(serverId, record) === serverId) {
      this.writeView(sessionId, record.view, serverId)
    }
    const share = sessionShareOf(record)
    if (share) this.formerShares.set(sessionId, { title: record.customTitle ?? record.title ?? record.slug, share })
  }

  private removeListed(listed: ListedSession): void {
    this.rememberFormerShare(listed)
    this.listedBySession.delete(listed.sessionId)
    this.statesBySession.delete(listed.sessionId)
    this.writeView(listed.sessionId, null)
    this.showCloudState(listed.sessionId)
  }

  private showCloudState(sessionId: string): void {
    if (this.listedBySession.has(sessionId)) return
    const row = this.cloud.rowFor(sessionId)
    if (!row) {
      if (this.archivedHomes.has(sessionId)) return
      this.statesBySession.delete(sessionId)
      this.viewsBySession.delete(sessionId)
      return
    }
    const home = this.cloud.machineFor(sessionId) ?? row.apiServerId
    this.writeState(sessionId, this.stateWithQueued(home, sessionId, row.record.state))
    this.writeView(sessionId, row.record.view, home)
  }

  private writeListed(serverId: string, record: SessionRecord): void {
    if (this.outbox.pending(serverId, record.sessionId)?.archived) {
      this.dropListedRecord(serverId, record.sessionId)
      this.writeView(record.sessionId, record.view, serverId)
      return
    }
    let homes = this.listedRecords.get(record.sessionId)
    if (!homes) {
      homes = new Map()
      this.listedRecords.set(record.sessionId, homes)
    }
    homes.set(serverId, record)
    this.showListed(record.sessionId)
  }

  private dropListedRecord(serverId: string, sessionId: string): void {
    const homes = this.listedRecords.get(sessionId)
    homes?.delete(serverId)
    if (homes && homes.size === 0) this.listedRecords.delete(sessionId)
    const listed = this.listedBySession.get(sessionId)
    if (listed?.homeServerId !== serverId) return
    if (homes?.size) this.showListed(sessionId)
    else this.removeListed(listed)
  }

  private showListed(sessionId: string): void {
    const homes = this.listedRecords.get(sessionId)
    if (!homes?.size) return
    const homeIds = [...homes.keys()]
    if (homeIds.length > 1) this.readHostTurns(sessionId, homeIds)
    const chosen = this.hostTurnsFor(sessionId).listedHost(homeIds, this.listedBySession.get(sessionId)?.homeServerId ?? null)
    const record = chosen ? homes.get(chosen) : undefined
    if (chosen && record) this.writeRow(chosen, record)
  }

  private readHostTurns(sessionId: string, serverIds: readonly string[]): void {
    const known = this.hostTurnsFor(sessionId)
    for (const serverId of serverIds) {
      if (isSolusApiId(serverId) || known.of(serverId)) continue
      const key = `${serverId} ${sessionId}`
      if (this.askedHostTurns.has(key)) continue
      this.askedHostTurns.add(key)
      void this.readMeta(serverId, sessionId).catch(() => null)
    }
  }

  private writeRow(serverId: string, record: SessionRecord): void {
    const isCloud = isSolusApiId(serverId)
    const runner = isCloud && record.runnerHostId ? this.hosts.connectedRunnerFor(record.runnerHostId) : null
    rememberRoles(runner ?? serverId, [{ kind: 'session', id: record.sessionId, role: record.role }])
    const listed: ListedSession = {
      serverId: runner ?? serverId,
      homeServerId: serverId,
      runnerOffline: isCloud && !runner,
      sessionId: record.sessionId,
      organizationId: record.organizationId,
      automationId: record.startedBy?.kind === 'automation' ? record.startedBy.automationId : undefined,
      serviceName: record.startedBy?.kind === 'service' ? record.startedBy.serviceName : undefined,
      title: record.customTitle ?? record.title ?? record.slug,
      projectPath: record.projectRoot ?? record.cwd ?? null,
      repositoryKey: record.projectRemote,
      createdAt: record.createdAt,
      lastActivityAt: record.lastActivityAt,
      status: record.status,
      branch: record.branch,
      ownerKey: record.ownerKey,
      opensWith: { provider: record.provider, projectPath: record.projectPath, cwd: record.cwd ?? '' },
      earlierProviders: record.earlierProviders,
      share: sessionShareOf(record),
    }
    const awayRunner = listed.runnerOffline && record.runnerHostId ? this.hosts.knownRunnerFor?.(record.runnerHostId) : null
    if (awayRunner) listed.awayRunnerServerId = awayRunner
    if (record.role) listed.role = record.role
    if (record.projectId) listed.projectId = record.projectId
    this.listedBySession.set(record.sessionId, keepEqual(listed, this.listedBySession.get(record.sessionId) ?? listed))
    this.writeState(record.sessionId, this.stateWithQueued(serverId, record.sessionId, record.state))
    this.writeView(record.sessionId, record.view, serverId)
  }

  private announceNewGrants(serverId: string, records: readonly SessionRecord[]): void {
    const { granted, seenUntil } = newGrants(
      records.flatMap((record) => this.listedBySession.get(record.sessionId) ?? []),
      this.grantsSeenUntil.get(serverId) ?? this.startedAt,
    )
    this.grantsSeenUntil.set(serverId, seenUntil)
    if (granted.length) for (const listener of this.shareListeners) listener(granted)
  }

  private rememberFormerShare(listed: ListedSession): void {
    if (listed.share) this.formerShares.set(listed.sessionId, { title: listed.title, share: listed.share })
  }

  onRecordsRead(listener: (serverId: string, records: readonly SessionRecord[]) => void): () => void {
    this.recordListeners.add(listener)
    return () => this.recordListeners.delete(listener)
  }

  private announceRecords(serverId: string, records: readonly SessionRecord[]): void {
    for (const listener of this.recordListeners) listener(serverId, records)
  }

  onNewShares(listener: (granted: ListedSession[]) => void): () => void {
    this.shareListeners.add(listener)
    return () => this.shareListeners.delete(listener)
  }

  forgetHost(serverId: string): void {
    this.cloud.forget(serverId)
    this.sessionSources.delete(serverId)
    this.hostRecords.delete(serverId)
    this.hostRevisions.delete(serverId)
    this.hostLoads.delete(serverId)
    this.scheduleCacheSave()
    const homes = new Set<string>()
    for (const [sessionId, listed] of this.listedBySession) {
      if (listed.homeServerId === serverId) {
        const others = this.listedRecords.get(sessionId)
        others?.delete(serverId)
        if (others?.size) {
          this.showListed(sessionId)
          continue
        }
        this.listedRecords.delete(sessionId)
        this.listedBySession.delete(sessionId)
        this.statesBySession.delete(sessionId)
        this.writeView(sessionId, null)
        this.showCloudState(sessionId)
      } else if (listed.serverId === serverId) {
        homes.add(listed.homeServerId)
      }
    }
    for (const [sessionId, others] of this.listedRecords) {
      if (others.delete(serverId) && others.size === 0) this.listedRecords.delete(sessionId)
    }
    for (const [sessionId, home] of this.archivedHomes) {
      if (home === serverId) this.writeView(sessionId, null)
    }
    this.hostTurnsBook.forgetHost(serverId)
    for (const home of homes) void this.loadHost(home)
  }

  private homeOf(serverId: string, record: Pick<SessionRecord, 'organizationId' | 'publication'>): string {
    return sessionHomeId(serverId, record, this.hosts)
  }

  private runsOnConnectedPersonalHost(record: Pick<SessionRecord, 'runnerHostId'>): boolean {
    const runner = record.runnerHostId ? this.hosts.connectedRunnerFor(record.runnerHostId) : null
    return !!runner && !this.hosts.isCloudHost?.(runner)
  }

  private watchHost(serverId: string): void {
    if (this.watchedServerIds.has(serverId)) return
    this.watchedServerIds.add(serverId)
    const events = serverConnections.eventsFor(serverId)
    events.subscribe('session.forkCreated', ({ sessionId }) => void this.loadSession(serverId, sessionId))
    events.subscribe('session.providerChanged', ({ sessionId }) => void this.loadSession(serverId, sessionId))
    events.subscribe('session.stateChanged', ({ sessionId, state }) => this.applyState(serverId, sessionId, state))
    events.subscribe('session.readStateChanged', ({ sessionId, view }) => this.adoptReadState(serverId, sessionId, view))
    events.subscribe('session.viewChanged', ({ sessionId, view, isChild }) => this.applyView(serverId, sessionId, view, isChild))
    events.subscribe('session.titleChanged', ({ sessionId, title }) => {
      const listed = this.listedBySession.get(sessionId)
      if (listed && listed.title !== title) this.listedBySession.set(sessionId, { ...listed, title })
    })
    events.subscribe('share.changed', ({ resource }) => {
      if (resource.kind === 'session') void this.loadSession(serverId, resource.id)
    })
  }

  private isHomeOf(serverId: string, sessionId: string): boolean {
    const listed = this.listedBySession.get(sessionId)
    const home = listed?.homeServerId ?? this.archivedHomes.get(sessionId)
    return !home || home === serverId
  }

  reportReadAction(serverId: string, sessionId: string, action: SessionReadAction): Promise<void> {
    const home = this.homeFor({ serverId, sessionId })
    return serverConnections.apiFor(home).reportSessionReadAction(sessionId, action)
  }

  adoptReadState(serverId: string, sessionId: string, view: SessionView): void {
    if (!view?.readState || !this.isHomeOf(serverId, sessionId)) return
    const current = this.viewsBySession.get(sessionId)
    if (current?.readState && current.readState.revision >= view.readState.revision) return
    this.hostRevisions.delete(serverId)
    const record = this.listedRecords.get(sessionId)?.get(serverId)
    if (record) {
      record.view = withLatestSessionRead(record.view ?? view, view)
      this.scheduleCacheSave()
    }
    this.writeView(sessionId, { ...(current ?? view), viewedAt: view.viewedAt, readState: view.readState }, serverId)
  }

  private applyState(serverId: string, sessionId: string, state: SessionState | null): void {
    if (!this.isHomeOf(serverId, sessionId)) return
    this.hostRevisions.delete(serverId)
    this.writeState(sessionId, state)
  }

  private applyView(serverId: string, sessionId: string, view: SessionView | null, isChild = false): void {
    if (!this.isHomeOf(serverId, sessionId)) return
    this.hostRevisions.delete(serverId)
    this.writeView(sessionId, view, serverId)
    const listed = this.listedBySession.get(sessionId)
    if (view?.archivedAt != null) {
      if (listed) this.rememberFormerShare(listed)
      this.listedRecords.delete(sessionId)
      this.listedBySession.delete(sessionId)
    } else if (!isChild && !this.listedBySession.has(sessionId)) void this.loadSession(serverId, sessionId)
  }

  private writeState(sessionId: string, state: SessionState | null | undefined): void {
    if (state?.settledAt != null) this.statesBySession.set(sessionId, keepEqual(state, this.statesBySession.get(sessionId) ?? state))
    else this.statesBySession.delete(sessionId)
  }

  private withQueued(serverId: string, sessionId: string, view: SessionView | null | undefined): SessionView | null | undefined {
    const queued = this.outbox.pending(serverId, sessionId)
    if (!queued) return view
    const shown = { ...(view ?? EMPTY_SESSION_VIEW) }
    if (queued.settled !== undefined) shown.settledAt = queued.settled ? shown.settledAt ?? queued.queuedAt : null
    if (queued.archived !== undefined) shown.archivedAt = queued.archived ? shown.archivedAt ?? queued.queuedAt : null
    if (queued.snooze) {
      shown.snoozedUntil = queued.snooze.until
      shown.snoozeNote = queued.snooze.until === null ? null : queued.snooze.note || null
    }
    return shown
  }

  private stateWithQueued(serverId: string, sessionId: string, state: SessionState | null | undefined): SessionState | null | undefined {
    return this.outbox.pending(serverId, sessionId)?.settled === false ? null : state
  }

  private writeView(sessionId: string, homeView: SessionView | null | undefined, serverId?: string): void {
    let view = serverId ? this.withQueued(serverId, sessionId, homeView) : homeView
    if (view) view = withLatestSessionRead(view, this.viewsBySession.get(sessionId))
    if (view?.archivedAt == null) this.archivedHomes.delete(sessionId)
    else if (serverId) this.archivedHomes.set(sessionId, serverId)
    if (view && (view.readState || view.settledAt != null || view.archivedAt !== null || view.snoozedUntil !== null || view.pinOrderKey || view.activeOrderKey)) this.viewsBySession.set(sessionId, keepEqual(view, this.viewsBySession.get(sessionId) ?? view))
    else this.viewsBySession.delete(sessionId)
  }

  listed(sessionId: string): ListedSession | undefined {
    return this.listedBySession.get(sessionId) ?? this.cloud.listed(sessionId)
  }


  shareFacts(sessionId: string): FormerShare | undefined {
    const listed = this.listedBySession.get(sessionId)
    return listed?.share ? { title: listed.title, share: listed.share } : this.formerShares.get(sessionId)
  }

  openedGrantAt(sessionId: string): number | undefined {
    return this.openedShares.get(sessionId)
  }

  markOpened(target: SessionListTarget): void {
    const { sessionId } = target
    if (!this.listedBySession.has(sessionId) && !this.formerShares.has(sessionId)) void this.loadSession(this.homeFor(target), sessionId)
    const grantedAt = this.listedBySession.get(sessionId)?.share?.grantedAt
    if (grantedAt == null || this.openedShares.get(sessionId) === grantedAt) return
    this.openedShares.delete(sessionId)
    this.openedShares.set(sessionId, grantedAt)
    saveOpenedShares(this.openedShares)
  }

  hostTurnsFor(sessionId: string): SessionHostTurns {
    return this.hostTurnsBook.forSession(sessionId)
  }

  newestHostFor(sessionId: string, preferServerId?: string | null): string | null {
    return this.hostTurnsFor(sessionId).newestServer(preferServerId, this.cloud.headFor(sessionId))
  }


  cloudStateFor(sessionId: string, runServerId: string, wasPromptRefused = false): SessionCloudState | null {
    return sessionCloudState({
      wasPromptRefused,
      runServerId,
      turns: this.hostTurnsFor(sessionId),
      cloud: this.cloud.headFor(sessionId),
      runningServerId: this.cloud.runningServerFor(sessionId),
    })
  }

  notePushRefused(serverId: string, sessionId: string, isRefused: boolean): void {
    if (this.hostTurnsBook.notePushRefused(serverId, sessionId, isRefused)) this.refreshListed(sessionId)
  }

  noteSessionMeta(serverId: string, meta: Pick<SessionMeta, 'sessionId' | 'head' | 'syncedTurn'>): void {
    if (this.hostTurnsBook.noteMeta(serverId, meta)) this.refreshListed(meta.sessionId)
  }

  noteTurnSettled(serverId: string, sessionId: string): void {
    if (this.hostTurnsBook.noteTurnSettled(serverId, sessionId, this.cloud.factsFor(sessionId)?.syncedTurn)) this.refreshListed(sessionId)
  }

  private refreshListed(sessionId: string): void {
    if ((this.listedRecords.get(sessionId)?.size ?? 0) > 1) this.showListed(sessionId)
  }

  readonly sessions: ListedSession[] = $derived.by(() => [...this.listedBySession.values(), ...this.cloud.listedRows()])

  sessionsInOrganization(organizationId: string | null): ListedSession[] {
    const cloudHostIds = hostCatalog.cloudHostIds()
    return this.sessions.filter((session) => visibleInWindow(session.organizationId, organizationId, usesWindowFilter(session.homeServerId, cloudHostIds)))
  }

  nextSnoozeWake(now: number): number {
    let earliest = 0
    for (const { snoozedUntil } of this.viewsBySession.values()) {
      if (snoozedUntil && snoozedUntil > now && (!earliest || snoozedUntil < earliest)) earliest = snoozedUntil
    }
    return earliest
  }

  isCompletedShare(sessionId: string): boolean {
    return !!this.listedBySession.get(sessionId)?.share && this.viewsBySession.get(sessionId)?.settledAt != null
  }

  stateFor(sessionId: string): SessionListState | null {
    const state = this.statesBySession.get(sessionId)
    const view = this.viewsBySession.get(sessionId)
    return state || view ? { ...NO_STATE, ...state, ...view, ...settleFor(state, view) } : null
  }

  homeFor(target: SessionListTarget): string {
    return this.listedBySession.get(target.sessionId)?.homeServerId
      ?? this.archivedHomes.get(target.sessionId)
      ?? this.cloud.machineFor(target.sessionId)
      ?? sessionHomeId(target.serverId, target, this.hosts)
  }

  hasHome(sessionId: string): boolean {
    return this.listedBySession.has(sessionId) || !this.cloud.rowFor(sessionId) || this.cloud.machineFor(sessionId) !== null
  }

  async setSettled(target: SessionListTarget, isSettled: boolean): Promise<ListChangeDelivery> {
    const serverId = this.homeFor(target)
    this.watchHost(serverId)
    const previousState = this.statesBySession.get(target.sessionId)
    const previousView = this.viewsBySession.get(target.sessionId)
    this.writeView(target.sessionId, { ...(previousView ?? EMPTY_SESSION_VIEW), settledAt: isSettled ? Date.now() : null })
    if (!isSettled) this.writeState(target.sessionId, null)
    try {
      const { state, view } = await serverConnections.apiFor(serverId).sessionUpdate(target.sessionId, { settled: isSettled })
      this.writeState(target.sessionId, state ?? this.statesBySession.get(target.sessionId) ?? previousState)
      if (view) this.applyView(serverId, target.sessionId, view)
      return 'sent'
    } catch (error) {
      if (waitsForHost(error) && this.outbox.queue(serverId, target.sessionId, { settled: isSettled })) return 'queued'
      this.writeState(target.sessionId, previousState)
      this.writeView(target.sessionId, previousView)
      throw error
    }
  }

  async snooze(target: SessionListTarget, until: number | null, note = ''): Promise<ListChangeDelivery> {
    const serverId = this.homeFor(target)
    this.watchHost(serverId)
    const previousView = this.viewsBySession.get(target.sessionId)
    this.writeView(target.sessionId, {
      ...(previousView ?? EMPTY_SESSION_VIEW),
      snoozedUntil: until,
      snoozeNote: until === null ? null : note || null,
    }, serverId)
    try {
      const { view } = await serverConnections.apiFor(serverId).sessionUpdate(target.sessionId, { snoozedUntil: until, snoozeNote: note })
      if (view) this.applyView(serverId, target.sessionId, view)
      return 'sent'
    } catch (error) {
      if (waitsForHost(error) && this.outbox.queue(serverId, target.sessionId, { snooze: { until, note } })) {
        this.writeView(target.sessionId, previousView ?? EMPTY_SESSION_VIEW, serverId)
        return 'queued'
      }
      this.writeView(target.sessionId, previousView, serverId)
      throw error
    }
  }

  async setListOrder(target: SessionListTarget, change: Pick<SessionChange, 'pinOrderKey' | 'activeOrderKey'>): Promise<void> {
    const serverId = this.homeFor(target)
    this.watchHost(serverId)
    const previousView = this.viewsBySession.get(target.sessionId)
    this.writeView(target.sessionId, { ...(previousView ?? EMPTY_SESSION_VIEW), ...change }, serverId)
    try {
      const { view } = await serverConnections.apiFor(serverId).sessionUpdate(target.sessionId, change)
      if (view) this.applyView(serverId, target.sessionId, view)
    } catch (error) {
      this.writeView(target.sessionId, previousView, serverId)
      throw error
    }
  }

  async setArchived(target: SessionListTarget, isArchived: boolean): Promise<ListChangeDelivery> {
    const serverId = this.homeFor(target)
    this.watchHost(serverId)
    const previousView = this.viewsBySession.get(target.sessionId)
    this.writeView(target.sessionId, { ...(previousView ?? EMPTY_SESSION_VIEW), archivedAt: isArchived ? Date.now() : null }, serverId)
    const listed = isArchived ? this.listedBySession.get(target.sessionId) : undefined
    const homes = this.listedRecords.get(target.sessionId)
    if (listed) {
      this.rememberFormerShare(listed)
      this.listedRecords.delete(target.sessionId)
      this.listedBySession.delete(target.sessionId)
    }
    try {
      const { view } = await serverConnections.apiFor(serverId).sessionUpdate(target.sessionId, { archived: isArchived })
      this.writeView(target.sessionId, view, serverId)
      if (!isArchived && !this.listedBySession.has(target.sessionId)) void this.loadSession(serverId, target.sessionId)
      return 'sent'
    } catch (error) {
      if (waitsForHost(error) && this.outbox.queue(serverId, target.sessionId, { archived: isArchived })) return 'queued'
      this.writeView(target.sessionId, previousView, serverId)
      if (listed && !this.listedBySession.has(target.sessionId)) {
        this.listedBySession.set(target.sessionId, listed)
        if (homes) this.listedRecords.set(target.sessionId, homes)
      }
      throw error
    }
  }

  async complete(target: SessionListTarget, checkScope?: () => void): Promise<{ targets: SessionListTarget[]; delivery: ListChangeDelivery }> {
    const serverId = this.homeFor(target)
    const root = { ...target, serverId }
    const previousView = this.viewsBySession.get(target.sessionId)
    this.writeView(target.sessionId, { ...(previousView ?? EMPTY_SESSION_VIEW), settledAt: Date.now() })
    try {
      const targets = await completeSessionTree(root, {
        checkScope,
        apiFor: (id) => serverConnections.apiFor(id),
        childHome: (parentServerId, child) => {
          if (isSolusApiId(parentServerId)) return parentServerId
          const runner = knownRunnerFor(child.runnerHostId) ?? serverConnections.resolveId(child.runnerHostId)
          return this.homeFor({ ...child, serverId: runner })
        },
        apply: (home, completed) => {
          this.watchHost(home)
          for (const { sessionId, view } of completed) this.applyView(home, sessionId, view, sessionId !== target.sessionId)
        },
      })
      return { targets, delivery: this.outbox.pending(serverId, target.sessionId)?.settled ? 'queued' : 'sent' }
    } catch (error) {
      if (!waitsForHost(error) || serverConnections.readinessFor(serverId).readiness === 'ready') {
        this.writeView(target.sessionId, previousView)
        throw error
      }
      try {
        return { targets: [root], delivery: await this.setSettled(root, true) }
      } catch (failure) {
        this.writeView(target.sessionId, previousView)
        throw failure
      }
    }
  }

  private sendingTo = new Set<string>()

  async sendQueued(serverId: string): Promise<void> {
    if (this.sendingTo.has(serverId)) return
    this.sendingTo.add(serverId)
    try {
      for (const { sessionId } of this.outbox.entriesFor(serverId)) {
        const entry = this.outbox.take(serverId, sessionId)
        if (!entry) continue
        const target = { serverId, sessionId }
        try {
          const change = queuedChangeFor(entry, await serverConnections.apiFor(serverId).sessionRecordGet(sessionId))
          const deliveries: ListChangeDelivery[] = []
          if (change.snooze) deliveries.push(await this.snooze(target, change.snooze.until, change.snooze.note))
          if (change.settled !== undefined) deliveries.push(change.settled ? (await this.complete(target)).delivery : await this.setSettled(target, false))
          if (change.archived !== undefined) deliveries.push(await this.setArchived(target, change.archived))
          if (deliveries.includes('queued')) {
            this.outbox.queue(serverId, sessionId, entry, entry.queuedAt)
            return
          }
          if (!deliveries.length) void this.loadSession(serverId, sessionId)
        } catch (error) {
          if (waitsForHost(error)) {
            this.outbox.queue(serverId, sessionId, entry, entry.queuedAt)
            continue
          }
          void this.loadSession(serverId, sessionId)
          const { toasts } = await import('../../lib/toasts')
          toasts.error("Couldn't apply a change made while the host was offline", {
            description: error instanceof Error ? error.message : String(error),
          })
        }
      }
    } finally {
      this.sendingTo.delete(serverId)
    }
  }
}

export const sessionListStore = new SessionListStore()
