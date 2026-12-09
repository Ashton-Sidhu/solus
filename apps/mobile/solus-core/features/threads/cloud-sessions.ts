import type { ListMySessionsResponse, SessionRepositoryFacts } from '@solus/contracts/session-repositories'
import type { SessionRecord } from '@solus/contracts/types'
import { organizationIdOfSolusApiId } from '@solus/contracts/uplink'
import type { SessionCloudHead } from '@solus/client-core/session-heads'
import { readsSessionsFromSolusApi } from '@solus/client-core/session-home'
import { keepEqual } from '@solus/client-core/keep-equal'
import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'

type CloudEntry = ListMySessionsResponse['items'][number]

const NO_ORGANIZATION_RECORDS: { records: readonly SessionRecord[] } = { records: [] }

export type CloudSessionRecord = SessionRecord & SessionRepositoryFacts

export interface CloudSessionsDeps {
  savedHostFor(accountHostId: string): string | null
  isReady(hostId: string): boolean
  hostIds(): readonly string[]
  savesSessionsToCloud?(organizationId: string): boolean
}

export interface CloudOnlySession {
  hostId: string
  isLastRunHost: boolean
  record: CloudSessionRecord
}

export class CloudSessions {
  readonly changes = new Listeners()
  private readonly records = new Map<string, CloudSessionRecord>()
  private followed: HostConnection | null = null
  private stopFollowing: Array<() => void> = []
  private generation = 0
  private loading: Promise<void> | null = null
  private readsOrganization = true

  constructor(private readonly deps: CloudSessionsDeps) {}

  get connectionId(): string | null {
    return this.followed?.hostId ?? null
  }

  get connection(): HostConnection | null {
    return this.followed
  }

  get recordCount(): number {
    return this.records.size
  }

  recordFor(sessionId: string): CloudSessionRecord | undefined {
    return this.records.get(sessionId)
  }

  isKeptOnHost = (sessionId: string): boolean =>
    this.followed !== null && !this.readsOrganization && !this.records.has(sessionId)

  headFor = (sessionId: string): SessionCloudHead | null => {
    const record = this.records.get(sessionId)
    if (!record) return null
    return {
      head: record.head,
      syncedTurn: record.syncedTurn,
      lastRunHostId: record.lastRunHostId,
      runningHostId: record.runningHostId,
      lastRunServerId: record.lastRunHostId ? this.deps.savedHostFor(record.lastRunHostId) : null,
    }
  }

  runningHostFor(sessionId: string): string | null {
    const runningHostId = this.records.get(sessionId)?.runningHostId
    const hostId = runningHostId ? this.deps.savedHostFor(runningHostId) : null
    return hostId && this.deps.isReady(hostId) ? hostId : null
  }

  onlyInCloud(isListedByHost: (sessionId: string) => boolean): CloudOnlySession[] {
    const sessions: CloudOnlySession[] = []
    if (this.records.size === 0) return sessions
    const hostIds = this.deps.hostIds()
    const fallbackHostId = hostIds.find((hostId) => this.deps.isReady(hostId)) ?? hostIds[0]
    for (const record of this.records.values()) {
      if (record.parentSessionId || isListedByHost(record.sessionId)) continue
      const ranOnHostId = record.lastRunHostId ?? record.runnerHostId
      const lastRunHostId = ranOnHostId ? this.deps.savedHostFor(ranOnHostId) : null
      if (lastRunHostId && this.deps.isReady(lastRunHostId)) continue
      const hostId = lastRunHostId ?? fallbackHostId
      if (hostId) sessions.push({ hostId, isLastRunHost: hostId === lastRunHostId, record })
    }
    return sessions
  }

  follow(connection: HostConnection | null): void {
    if (connection === this.followed) return
    for (const stop of this.stopFollowing) stop()
    this.stopFollowing = []
    this.generation += 1
    this.loading = null
    this.followed = connection
    this.readsOrganization = this.readsOrganizationNow()
    this.records.clear()
    this.changes.notify()
    if (!connection) return
    this.stopFollowing.push(
      connection.events.subscribe('session.headChanged', ({ sessionId, ...facts }) => this.headChanged(sessionId, facts)),
      connection.onAccepted(() => void this.load()),
    )
    if (connection.state.readiness === 'ready') void this.load()
  }

  followSessionSource(): void {
    const readsOrganization = this.readsOrganizationNow()
    if (readsOrganization === this.readsOrganization) return
    this.readsOrganization = readsOrganization
    this.generation += 1
    this.loading = null
    if (!readsOrganization) this.dropPublishedRecords()
    this.changes.notify()
    if (this.followed?.state.readiness === 'ready') void this.load()
  }

  load(): Promise<void> {
    if (this.loading) return this.loading
    const loading: Promise<void> = this.read().finally(() => { if (this.loading === loading) this.loading = null })
    this.loading = loading
    return loading
  }

  private readsOrganizationNow(): boolean {
    const organizationId = this.followed ? organizationIdOfSolusApiId(this.followed.hostId) : null
    return !organizationId || readsSessionsFromSolusApi(organizationId, this.deps)
  }

  private dropPublishedRecords(): void {
    for (const record of this.records.values()) {
      if (record.publication === 'published') this.records.delete(record.sessionId)
    }
  }

  private async read(): Promise<void> {
    const connection = this.followed
    if (!connection) return
    const readsOrganization = this.readsOrganizationNow()
    this.readsOrganization = readsOrganization
    const generation = this.generation
    const [items, organization] = await Promise.all([
      Promise.resolve().then(() => connection.api.sessionCloudList()).catch(() => null),
      readsOrganization ? Promise.resolve().then(() => connection.api.sessionRecordList()).catch(() => null) : NO_ORGANIZATION_RECORDS,
    ])
    if (generation !== this.generation || (!items && !organization)) return
    const answered = new Set<string>()
    for (const item of items ?? []) {
      answered.add(item.sessionId)
      this.writeEntry(item)
    }
    for (const record of organization?.records ?? []) {
      if (answered.has(record.sessionId) || record.publication !== 'published') continue
      answered.add(record.sessionId)
      this.writeOrganizationRecord(record)
    }
    for (const record of this.records.values()) {
      const wasListRead = record.publication === 'published' ? organization !== null : items !== null
      if (wasListRead && !answered.has(record.sessionId)) this.records.delete(record.sessionId)
    }
    this.changes.notify()
  }

  private writeOrganizationRecord(record: SessionRecord): void {
    const answered: CloudSessionRecord = {
      ...record,
      head: record.head ?? null,
      syncedTurn: record.syncedTurn ?? 0,
      lastRunHostId: record.lastRunHostId ?? null,
      runningHostId: record.runningHostId ?? null,
    }
    const kept = this.records.get(record.sessionId)
    this.records.set(record.sessionId, kept ? keepEqual(answered, kept) : answered)
  }

  private headChanged(sessionId: string, facts: SessionRepositoryFacts): void {
    const record = this.records.get(sessionId)
    if (!record) {
      if (facts.head) void this.load()
      return
    }
    if (writeFacts(record, facts)) this.changes.notify()
  }

  private writeEntry(item: CloudEntry): void {
    const record = this.records.get(item.sessionId)
    const isSameCard = record !== undefined && record.title === item.title && record.provider === item.provider
      && record.model === item.model && record.projectRemote === item.repositoryKey
      && record.branch === item.branch && record.lastActivityAt === item.lastActivityAt
      && record.parentSessionId === item.parentSessionId
    if (isSameCard) writeFacts(record, item)
    else this.records.set(item.sessionId, cloudRecord(item))
  }
}

function writeFacts(record: CloudSessionRecord, facts: SessionRepositoryFacts): boolean {
  let isChanged = false
  if (record.head !== facts.head) { record.head = facts.head; isChanged = true }
  if (record.syncedTurn !== facts.syncedTurn) { record.syncedTurn = facts.syncedTurn; isChanged = true }
  if (record.lastRunHostId !== facts.lastRunHostId) { record.lastRunHostId = facts.lastRunHostId; isChanged = true }
  if (record.runningHostId !== facts.runningHostId) { record.runningHostId = facts.runningHostId; isChanged = true }
  return isChanged
}

function cloudRecord(item: CloudEntry): CloudSessionRecord {
  return {
    sessionId: item.sessionId,
    organizationId: 'local',
    publication: 'local',
    ownerKey: '',
    provider: item.provider,
    projectPath: '',
    projectRemote: item.repositoryKey,
    runnerHostId: item.lastRunHostId,
    head: item.head,
    syncedTurn: item.syncedTurn,
    lastRunHostId: item.lastRunHostId,
    runningHostId: item.runningHostId,
    title: item.title,
    customTitle: null,
    status: 'idle',
    model: item.model,
    reasoningEffort: null,
    parentSessionId: item.parentSessionId,
    rootSessionId: null,
    createdAt: item.lastActivityAt,
    lastActivityAt: item.lastActivityAt,
    size: 0,
    cwd: null,
    slug: null,
    isWorktree: false,
    branch: item.branch,
    projectRoot: null,
    delegation: null,
    place: null,
    startedBy: null,
    codebaseId: null,
    attachedFolders: [],
  }
}
