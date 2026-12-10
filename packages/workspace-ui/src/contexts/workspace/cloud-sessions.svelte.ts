import { SvelteMap } from 'svelte/reactivity'
import type { SessionRepositoryFacts } from '@solus/contracts/session-repositories'
import type { SessionRecord } from '@solus/contracts/types'
import { serverConnections } from '@solus/client-core/server-connections'
import { isSolusApiId } from '@solus/contracts/uplink'
import { keepEqual } from '@solus/client-core/keep-equal'
import type { SessionCloudHead } from '@solus/client-core/session-heads'
import type { ListedSession, SessionListHosts } from './session-list.store.svelte'

const READ_CHANGED_AFTER_MS = 100

export interface CloudSessionRow {
  sessionId: string
  apiServerId: string
  record: SessionRecord
}

export interface CloudSessionLists {
  isListedByHost(sessionId: string): boolean
  isArchived(sessionId: string): boolean
  rowChanged(sessionId: string): void
  copyGone(serverId: string, sessionId: string): void
}

export class CloudSessions {
  private factsBySession = new SvelteMap<string, SessionRepositoryFacts>()
  private sourceBySession = new Map<string, string>()
  private rowsBySession = new SvelteMap<string, CloudSessionRow>()
  private watchedServerIds = new Set<string>()
  private loads = new Map<string, Promise<void>>()
  private changed = new Map<string, Set<string>>()
  private changedTimer: ReturnType<typeof setTimeout> | null = null
  private asked = new Set<string>()
  private listedByRow = new WeakMap<CloudSessionRow, ListedSession>()

  constructor(
    private readonly hosts: Pick<SessionListHosts, 'connectedRunnerFor' | 'knownRunnerFor'>,
    private readonly lists: CloudSessionLists,
  ) {}

  factsFor(sessionId: string): SessionRepositoryFacts | undefined {
    return this.factsBySession.get(sessionId)
  }

  apiServerFor(sessionId: string): string | null {
    return this.factsBySession.has(sessionId) ? this.sourceBySession.get(sessionId) ?? null : null
  }

  modelOf(sessionId: string): string | undefined {
    return this.rowsBySession.get(sessionId)?.record.model ?? undefined
  }

  rowFor(sessionId: string): CloudSessionRow | undefined {
    return this.rowsBySession.get(sessionId)
  }

  machineHostId(sessionId: string): string | null {
    const row = this.rowsBySession.get(sessionId)
    return (row ? this.lastRunHostOf(row) : this.factsBySession.get(sessionId)?.lastRunHostId) ?? null
  }

  machineFor(sessionId: string): string | null {
    const hostId = this.machineHostId(sessionId)
    return hostId ? this.knownRunnerFor(hostId) : null
  }

  headFor(sessionId: string): SessionCloudHead | null {
    const facts = this.factsBySession.get(sessionId)
    if (!facts) {
      this.askFor(sessionId)
      return null
    }
    return { ...facts, lastRunServerId: facts.lastRunHostId ? this.knownRunnerFor(facts.lastRunHostId) : null }
  }

  runningServerFor(sessionId: string): string | null {
    const runningHostId = this.factsBySession.get(sessionId)?.runningHostId
    return runningHostId ? this.hosts.connectedRunnerFor(runningHostId) : null
  }

  listed(sessionId: string): ListedSession | undefined {
    const row = this.rowsBySession.get(sessionId)
    return (row && this.listedRow(row)) ?? undefined
  }

  listedRows(): ListedSession[] {
    const listed: ListedSession[] = []
    for (const row of this.rowsBySession.values()) {
      const entry = this.listedRow(row)
      if (entry) listed.push(entry)
    }
    return listed
  }

  rowsFor(serverId: string): CloudSessionRow[] {
    const rows: CloudSessionRow[] = []
    for (const row of this.rowsBySession.values()) {
      if (row.apiServerId === serverId) rows.push(row)
    }
    return rows
  }

  restoreRows(serverId: string, rows: readonly CloudSessionRow[]): void {
    for (const row of rows) {
      if (row.apiServerId !== serverId || this.rowsBySession.has(row.sessionId)) continue
      this.rowsBySession.set(row.sessionId, row)
      this.lists.rowChanged(row.sessionId)
    }
  }

  private lastRunHostOf(row: CloudSessionRow): string | null {
    const facts = this.factsBySession.get(row.sessionId)
    return (facts ? facts.lastRunHostId : row.record.lastRunHostId) ?? row.record.runnerHostId ?? null
  }

  private listedRow(row: CloudSessionRow): ListedSession | null {
    if (this.lists.isListedByHost(row.sessionId) || this.lists.isArchived(row.sessionId)) return null
    const lastRunHostId = this.lastRunHostOf(row)
    if (lastRunHostId && this.hosts.connectedRunnerFor(lastRunHostId)) return null
    const serverId = (lastRunHostId ? this.knownRunnerFor(lastRunHostId) : null) ?? row.apiServerId
    const known = this.listedByRow.get(row)
    if (known?.serverId === serverId) return known
    const { record } = row
    const listed: ListedSession = {
      serverId,
      homeServerId: row.apiServerId,
      runnerOffline: true,
      sessionId: row.sessionId,
      organizationId: 'local',
      title: record.customTitle ?? record.title ?? record.slug,
      projectPath: record.projectRoot ?? record.cwd ?? record.projectRemote,
      createdAt: record.createdAt,
      lastActivityAt: record.lastActivityAt,
      status: 'idle',
      branch: record.branch,
      ownerKey: '',
      opensWith: { provider: record.provider, projectPath: '', cwd: '' },
      cloudOnly: true,
      repositoryKey: record.projectRemote,
    }
    this.listedByRow.set(row, listed)
    return listed
  }

  private knownRunnerFor(hostId: string): string | null {
    return (this.hosts.knownRunnerFor ?? this.hosts.connectedRunnerFor)(hostId)
  }

  write(serverId: string, sessionId: string, facts: SessionRepositoryFacts): void {
    this.sourceBySession.set(sessionId, serverId)
    const known = this.factsBySession.get(sessionId)
    if (!known) {
      const created = $state({ head: facts.head, syncedTurn: facts.syncedTurn, lastRunHostId: facts.lastRunHostId, runningHostId: facts.runningHostId })
      this.factsBySession.set(sessionId, created)
      return
    }
    if (known.head !== facts.head) known.head = facts.head
    if (known.syncedTurn !== facts.syncedTurn) known.syncedTurn = facts.syncedTurn
    if (known.lastRunHostId !== facts.lastRunHostId) known.lastRunHostId = facts.lastRunHostId
    if (known.runningHostId !== facts.runningHostId) known.runningHostId = facts.runningHostId
  }

  writeRecord(serverId: string, record: SessionRecord): void {
    if (record.syncedTurn === undefined) return
    this.write(serverId, record.sessionId, {
      head: record.head ?? null,
      syncedTurn: record.syncedTurn,
      lastRunHostId: record.lastRunHostId ?? null,
      runningHostId: record.runningHostId ?? null,
    })
  }

  load(serverId: string): Promise<void> {
    if (!isSolusApiId(serverId)) return Promise.resolve()
    this.watch(serverId)
    const running = this.loads.get(serverId)
    if (running) return running
    const load = this.read(serverId).finally(() => this.loads.delete(serverId))
    this.loads.set(serverId, load)
    return load
  }

  private async read(serverId: string): Promise<void> {
    const api = serverConnections.apiFor(serverId)
    const records = await Promise.resolve().then(() => api.sessionCloudList()).catch(() => null)
    if (serverConnections.apiFor(serverId) !== api || !records) return
    const answered = new Set<string>()
    for (const record of records) {
      answered.add(record.sessionId)
      this.writeRow(serverId, record)
    }
    for (const [sessionId, row] of this.rowsBySession) {
      if (row.apiServerId === serverId && !answered.has(sessionId)) this.dropRow(sessionId)
    }
  }

  private writeRow(serverId: string, record: SessionRecord): void {
    this.writeRecord(serverId, record)
    const { sessionId } = record
    if (record.listed === false || record.parentSessionId) {
      this.dropRow(sessionId)
      return
    }
    const known = this.rowsBySession.get(sessionId)
    const row: CloudSessionRow = { sessionId, apiServerId: serverId, record }
    const kept = keepEqual(row, known ?? row)
    if (kept !== known) this.rowsBySession.set(sessionId, kept)
    this.lists.rowChanged(sessionId)
  }

  private dropRow(sessionId: string): boolean {
    if (!this.rowsBySession.delete(sessionId)) return false
    this.lists.rowChanged(sessionId)
    return true
  }

  private askFor(sessionId: string): void {
    if (this.asked.has(sessionId)) return
    const serverId = [...this.watchedServerIds].find((id) => serverConnections.readinessFor(id).readiness === 'ready')
    if (!serverId) return
    this.asked.add(sessionId)
    this.readLater(serverId, sessionId)
  }

  private readLater(serverId: string, sessionId: string): void {
    let sessionIds = this.changed.get(serverId)
    if (!sessionIds) {
      sessionIds = new Set()
      this.changed.set(serverId, sessionIds)
    }
    sessionIds.add(sessionId)
    this.changedTimer ??= setTimeout(() => {
      this.changedTimer = null
      const changed = [...this.changed]
      this.changed.clear()
      for (const [id, ids] of changed) void this.readChanged(id, [...ids])
    }, READ_CHANGED_AFTER_MS)
  }

  private async readChanged(serverId: string, sessionIds: string[]): Promise<void> {
    await this.loads.get(serverId)
    const api = serverConnections.apiFor(serverId)
    const records = await Promise.resolve().then(() => api.sessionCloudList(sessionIds)).catch(() => null)
    if (serverConnections.apiFor(serverId) !== api || !records) return
    const bySession = new Map(records.map((record) => [record.sessionId, record]))
    for (const sessionId of sessionIds) {
      const record = bySession.get(sessionId)
      if (record) this.writeRow(serverId, record)
      else if (this.dropRow(sessionId)) this.lists.copyGone(serverId, sessionId)
    }
  }

  private watch(serverId: string): void {
    if (this.watchedServerIds.has(serverId)) return
    this.watchedServerIds.add(serverId)
    const events = serverConnections.eventsFor(serverId)
    events.subscribe('session.headChanged', ({ sessionId, ...facts }) => this.write(serverId, sessionId, facts))
    events.subscribe('session.cloudCopyChanged', ({ sessionId }) => this.readLater(serverId, sessionId))
  }

  forget(serverId: string): void {
    if (!isSolusApiId(serverId)) return
    this.changed.delete(serverId)
    this.asked.clear()
    for (const [sessionId, source] of this.sourceBySession) {
      if (source !== serverId) continue
      this.sourceBySession.delete(sessionId)
      this.factsBySession.delete(sessionId)
    }
    for (const [sessionId, row] of this.rowsBySession) {
      if (row.apiServerId === serverId) this.dropRow(sessionId)
    }
  }
}
