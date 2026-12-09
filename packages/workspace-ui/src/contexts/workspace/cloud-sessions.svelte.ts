import { SvelteMap } from 'svelte/reactivity'
import type { ListMySessionsResponse, SessionRepositoryFacts } from '@solus/contracts/session-repositories'
import type { SessionRecord } from '@solus/contracts/types'
import { serverConnections } from '@solus/client-core/server-connections'
import { isSolusApiId } from '@solus/contracts/uplink'
import { keepEqual } from '@solus/client-core/keep-equal'
import type { SessionCloudHead } from '@solus/client-core/session-heads'
import type { ListedSession, SessionListHosts } from './session-list.store.svelte'

type CloudEntry = ListMySessionsResponse['items'][number]

export interface CloudSessionRow {
  sessionId: string
  apiServerId: string
  title: string | null
  provider: SessionRecord['provider']
  model: string | null
  repositoryKey: string | null
  branch: string | null
  lastActivityAt: number
  parentSessionId: string | null
}

export class CloudSessions {
  private factsBySession = new SvelteMap<string, SessionRepositoryFacts>()
  private sourceBySession = new Map<string, string>()
  private rowsBySession = new SvelteMap<string, CloudSessionRow>()
  private watchedServerIds = new Set<string>()
  private loads = new Map<string, Promise<void>>()
  private listedByRow = new WeakMap<CloudSessionRow, ListedSession>()

  constructor(
    private readonly hosts: Pick<SessionListHosts, 'connectedRunnerFor' | 'knownRunnerFor'>,
    private readonly isListedByHost: (sessionId: string) => boolean,
  ) {}

  factsFor(sessionId: string): SessionRepositoryFacts | undefined {
    return this.factsBySession.get(sessionId)
  }

  apiServerFor(sessionId: string): string | null {
    return this.factsBySession.has(sessionId) ? this.sourceBySession.get(sessionId) ?? null : null
  }

  modelOf(sessionId: string): string | undefined {
    return this.rowsBySession.get(sessionId)?.model ?? undefined
  }

  headFor(sessionId: string): SessionCloudHead | null {
    const facts = this.factsBySession.get(sessionId)
    if (!facts) return null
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
    }
  }

  private listedRow(row: CloudSessionRow): ListedSession | null {
    if (row.parentSessionId || this.isListedByHost(row.sessionId)) return null
    const lastRunHostId = this.factsBySession.get(row.sessionId)?.lastRunHostId
    if (lastRunHostId && this.hosts.connectedRunnerFor(lastRunHostId)) return null
    const serverId = (lastRunHostId ? this.knownRunnerFor(lastRunHostId) : null) ?? row.apiServerId
    const known = this.listedByRow.get(row)
    if (known?.serverId === serverId) return known
    const listed: ListedSession = {
      serverId,
      homeServerId: row.apiServerId,
      runnerOffline: true,
      sessionId: row.sessionId,
      organizationId: 'local',
      title: row.title,
      projectPath: row.repositoryKey,
      createdAt: row.lastActivityAt,
      lastActivityAt: row.lastActivityAt,
      status: 'idle',
      branch: row.branch,
      ownerKey: '',
      opensWith: { provider: row.provider, projectPath: '', cwd: '' },
      cloudOnly: true,
      repositoryKey: row.repositoryKey,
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
    const items = await Promise.resolve().then(() => api.sessionCloudList()).catch(() => null)
    if (serverConnections.apiFor(serverId) !== api || !items) return
    const answered = new Set<string>()
    for (const item of items) {
      answered.add(item.sessionId)
      this.write(serverId, item.sessionId, item)
      this.writeRow(serverId, item)
    }
    for (const [sessionId, row] of this.rowsBySession) {
      if (row.apiServerId === serverId && !answered.has(sessionId)) this.rowsBySession.delete(sessionId)
    }
  }

  private writeRow(serverId: string, item: CloudEntry): void {
    const row: CloudSessionRow = {
      sessionId: item.sessionId,
      apiServerId: serverId,
      title: item.title,
      provider: item.provider,
      model: item.model,
      repositoryKey: item.repositoryKey,
      branch: item.branch,
      lastActivityAt: item.lastActivityAt,
      parentSessionId: item.parentSessionId,
    }
    this.rowsBySession.set(item.sessionId, keepEqual(row, this.rowsBySession.get(item.sessionId) ?? row))
  }

  private watch(serverId: string): void {
    if (this.watchedServerIds.has(serverId)) return
    this.watchedServerIds.add(serverId)
    serverConnections.eventsFor(serverId).subscribe('session.headChanged', ({ sessionId, ...facts }) => {
      const isKnown = this.factsBySession.has(sessionId)
      this.write(serverId, sessionId, facts)
      if (!isKnown && facts.head) void this.load(serverId)
    })
  }

  forget(serverId: string): void {
    if (!isSolusApiId(serverId)) return
    for (const [sessionId, source] of this.sourceBySession) {
      if (source !== serverId) continue
      this.sourceBySession.delete(sessionId)
      this.factsBySession.delete(sessionId)
    }
    for (const [sessionId, row] of this.rowsBySession) {
      if (row.apiServerId === serverId) this.rowsBySession.delete(sessionId)
    }
  }
}
