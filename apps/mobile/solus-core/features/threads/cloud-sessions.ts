import type { SessionRepositoryFacts } from '@solus/contracts/session-repositories'
import type { SessionRecord } from '@solus/contracts/types'
import { organizationIdOfSolusApiId } from '@solus/contracts/uplink'
import type { SessionCloudHead } from '@solus/client-core/session-heads'
import { readsSessionsFromSolusApi } from '@solus/client-core/session-home'
import { keepEqual } from '@solus/client-core/keep-equal'
import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'

const READ_CHANGED_AFTER_MS = 100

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
  private readonly asked = new Set<string>()
  private readonly missing = new Set<string>()
  private readonly changed = new Set<string>()
  private changedTimer: ReturnType<typeof setTimeout> | null = null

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
    const record = this.records.get(sessionId)
    if (!record) this.askFor(sessionId)
    return record
  }

  isKeptOnHost = (sessionId: string): boolean =>
    this.followed !== null && !this.readsOrganization && !this.recordFor(sessionId) && this.missing.has(sessionId)

  headFor = (sessionId: string): SessionCloudHead | null => {
    const record = this.recordFor(sessionId)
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
      if (record.parentSessionId || record.listed === false || isListedByHost(record.sessionId)) continue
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
    this.asked.clear()
    this.missing.clear()
    this.changed.clear()
    this.changes.notify()
    if (!connection) return
    this.stopFollowing.push(
      connection.events.subscribe('session.headChanged', ({ sessionId, ...facts }) => this.headChanged(sessionId, facts)),
      connection.events.subscribe('session.cloudCopyChanged', ({ sessionId }) => this.readLater(sessionId)),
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
      this.writeRecord(personalRecord(item))
    }
    for (const record of organization?.records ?? []) {
      if (answered.has(record.sessionId) || record.publication !== 'published') continue
      answered.add(record.sessionId)
      this.writeRecord(record)
    }
    for (const record of this.records.values()) {
      const wasListRead = record.publication === 'published' ? organization !== null : items !== null
      if (wasListRead && !answered.has(record.sessionId) && record.listed !== false && !record.parentSessionId) this.records.delete(record.sessionId)
    }
    this.changes.notify()
  }

  private askFor(sessionId: string): void {
    if (this.followed?.state.readiness !== 'ready' || this.asked.has(sessionId)) return
    this.asked.add(sessionId)
    this.readLater(sessionId)
  }

  private readLater(sessionId: string): void {
    this.changed.add(sessionId)
    this.changedTimer ??= setTimeout(() => {
      this.changedTimer = null
      const sessionIds = [...this.changed]
      this.changed.clear()
      if (sessionIds.length) void this.readChanged(sessionIds)
    }, READ_CHANGED_AFTER_MS)
  }

  private async readChanged(sessionIds: readonly string[]): Promise<void> {
    await this.loading
    const connection = this.followed
    if (!connection) return
    const generation = this.generation
    const items = await Promise.resolve().then(() => connection.api.sessionCloudList(sessionIds)).catch(() => null)
    if (generation !== this.generation || !items) return
    const bySession = new Map(items.map((item) => [item.sessionId, item]))
    const left: string[] = []
    for (const sessionId of sessionIds) {
      const item = bySession.get(sessionId)
      if (item) {
        this.missing.delete(sessionId)
        this.writeRecord(personalRecord(item))
      } else {
        this.missing.add(sessionId)
        if (this.records.get(sessionId)?.publication === 'local') {
          this.records.delete(sessionId)
          left.push(sessionId)
        }
      }
    }
    this.changes.notify()
    if (this.readsOrganization && left.length) await this.readMoved(connection, generation, left)
  }

  private async readMoved(connection: HostConnection, generation: number, sessionIds: readonly string[]): Promise<void> {
    const records = await Promise.all(sessionIds.map((sessionId) =>
      Promise.resolve().then(() => connection.api.sessionRecordGet(sessionId)).catch(() => null)))
    if (generation !== this.generation) return
    for (const record of records) {
      if (record?.publication === 'published') this.writeRecord(record)
    }
    this.changes.notify()
  }

  private writeRecord(record: SessionRecord): void {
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
      if (facts.head) this.readLater(sessionId)
      return
    }
    if (writeFacts(record, facts)) this.changes.notify()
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

function personalRecord(record: SessionRecord): SessionRecord {
  return {
    ...record,
    organizationId: 'local',
    publication: 'local',
    ownerKey: '',
    status: 'idle',
    projectPath: '',
    projectRoot: null,
    cwd: null,
    projectId: null,
    attachedFolders: [],
  }
}
