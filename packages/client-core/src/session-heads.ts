import type { SessionMeta } from '@solus/contracts/types'
import type { SessionRepositoryFacts } from '@solus/contracts/session-repositories'

export interface SessionHostTurn {
  serverId: string
  head: string | null
  syncedTurn: number
  pushRefused?: boolean
}

export function sessionHostTurnOf(
  serverId: string,
  meta: Pick<SessionMeta, 'head' | 'syncedTurn' | 'pushRefused'> | null | undefined,
): SessionHostTurn | null {
  if (!meta || meta.syncedTurn === undefined) return null
  const turn: SessionHostTurn = { serverId, head: meta.head ?? null, syncedTurn: meta.syncedTurn }
  if (meta.pushRefused) turn.pushRefused = true
  return turn
}

export interface SessionCloudHead extends SessionRepositoryFacts {
  lastRunServerId: string | null
}

export interface SessionSyncSource {
  knownHead: string
  sourceServerId: string
}

export interface SessionSyncOrigin {
  knownHead: string
  sourceServerId: string | null
  sourceHostId: string | null
}

export class SessionHostTurns {
  static readonly none = new SessionHostTurns([])

  constructor(readonly entries: readonly SessionHostTurn[]) {}

  of(serverId: string): SessionHostTurn | undefined {
    return this.entries.find((entry) => entry.serverId === serverId)
  }

  get newestTurn(): number {
    return Math.max(0, ...this.entries.map((entry) => entry.syncedTurn))
  }

  with(turn: SessionHostTurn): SessionHostTurns {
    const index = this.entries.findIndex((entry) => entry.serverId === turn.serverId)
    const known = index === -1 ? undefined : this.entries[index]
    if (known && known.head === turn.head && known.syncedTurn === turn.syncedTurn && !!known.pushRefused === !!turn.pushRefused) return this
    if (index === -1) return new SessionHostTurns([...this.entries, turn])
    return new SessionHostTurns(this.entries.map((entry, position) => (position === index ? turn : entry)))
  }

  without(serverId: string): SessionHostTurns {
    const kept = this.entries.filter((entry) => entry.serverId !== serverId)
    return kept.length === this.entries.length ? this : new SessionHostTurns(kept)
  }

  afterTurnSettled(serverId: string, cloudTurn = 0): SessionHostTurns {
    const known = this.of(serverId)
    const settled: SessionHostTurn = { serverId, head: known?.head ?? null, syncedTurn: Math.max(cloudTurn, this.newestTurn) + 1 }
    if (known?.pushRefused) settled.pushRefused = true
    return this.with(settled)
  }

  newestHost(preferServerId?: string | null): SessionHostTurn | null {
    let newest: SessionHostTurn | null = null
    for (const entry of this.entries) {
      if (entry.syncedTurn <= 0) continue
      if (!newest || entry.syncedTurn > newest.syncedTurn) newest = entry
      else if (entry.syncedTurn === newest.syncedTurn && entry.serverId === preferServerId) newest = entry
    }
    return newest
  }

  syncSource(runServerId: string): SessionSyncSource | null {
    const newest = this.newestHost(runServerId)
    if (!newest || newest.serverId === runServerId || !newest.head) return null
    if (this.of(runServerId)?.head === newest.head) return null
    return { knownHead: newest.head, sourceServerId: newest.serverId }
  }

  listedHost(candidateServerIds: readonly string[], currentServerId: string | null): string | null {
    if (candidateServerIds.length === 0) return null
    const countOf = (serverId: string) => this.of(serverId)?.syncedTurn ?? -1
    let chosen = currentServerId && candidateServerIds.includes(currentServerId) ? currentServerId : candidateServerIds[0]!
    for (const serverId of candidateServerIds) {
      if (countOf(serverId) > countOf(chosen)) chosen = serverId
    }
    return chosen
  }

  private isBehind(cloud: SessionCloudHead | null | undefined): cloud is SessionCloudHead & { head: string } {
    return !!cloud?.head && cloud.syncedTurn > 0 && cloud.syncedTurn > this.newestTurn
  }

  syncOrigin(runServerId: string, cloud: SessionCloudHead | null | undefined): SessionSyncOrigin | null {
    if (this.isBehind(cloud)) {
      if (this.of(runServerId)?.head === cloud.head || cloud.lastRunServerId === runServerId) return null
      return { knownHead: cloud.head, sourceServerId: cloud.lastRunServerId, sourceHostId: cloud.lastRunHostId }
    }
    const source = this.syncSource(runServerId)
    return source ? { knownHead: source.knownHead, sourceServerId: source.sourceServerId, sourceHostId: null } : null
  }

  newestServer(preferServerId: string | null | undefined, cloud: SessionCloudHead | null | undefined): string | null {
    if (this.isBehind(cloud)) return cloud.lastRunServerId
    return this.newestHost(preferServerId)?.serverId ?? null
  }
}

export class SessionHostTurnsBook {
  constructor(private readonly turnsBySession: Map<string, SessionHostTurns>) {}

  forSession(sessionId: string): SessionHostTurns {
    return this.turnsBySession.get(sessionId) ?? SessionHostTurns.none
  }

  noteMeta(serverId: string, meta: Pick<SessionMeta, 'sessionId' | 'head' | 'syncedTurn' | 'pushRefused'> | null | undefined): boolean {
    const turn = sessionHostTurnOf(serverId, meta)
    return turn && meta ? this.write(meta.sessionId, this.forSession(meta.sessionId).with(turn)) : false
  }

  noteTurnSettled(serverId: string, sessionId: string, cloudTurn = 0): boolean {
    return this.write(sessionId, this.forSession(sessionId).afterTurnSettled(serverId, cloudTurn))
  }

  notePushRefused(serverId: string, sessionId: string, isRefused: boolean): boolean {
    const turns = this.forSession(sessionId)
    const known = turns.of(serverId)
    if (!!known?.pushRefused === isRefused) return false
    const turn: SessionHostTurn = { serverId, head: known?.head ?? null, syncedTurn: known?.syncedTurn ?? 0 }
    if (isRefused) turn.pushRefused = true
    return this.write(sessionId, turns.with(turn))
  }

  forgetHost(serverId: string): boolean {
    let changed = false
    for (const [sessionId, turns] of this.turnsBySession) {
      changed = this.write(sessionId, turns.without(serverId)) || changed
    }
    return changed
  }

  private write(sessionId: string, turns: SessionHostTurns): boolean {
    if (turns === this.forSession(sessionId)) return false
    this.turnsBySession.set(sessionId, turns)
    return true
  }
}
