import type { SessionPrepareResult } from '@solus/contracts/rpc'
import type { PromptOptions, SessionMeta } from '@solus/contracts/types'
import { SessionHostTurns, SessionHostTurnsBook, type SessionCloudHead, type SessionSyncOrigin } from '@solus/client-core/session-heads'
import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'


export type SessionSyncFields = Pick<PromptOptions, 'knownHead' | 'sourceHostId'>

export interface SessionRunHostsDeps {
  readyConnection(hostId: string): HostConnection | null
  cloudHeadFor?(sessionId: string): SessionCloudHead | null
}

export class SessionRunHosts {
  readonly changes = new Listeners()
  private readonly turnsBySession = new Map<string, SessionHostTurns>()
  private readonly turnsBook = new SessionHostTurnsBook(this.turnsBySession)
  private readonly asked = new Map<string, { connection: HostConnection; generation: number; ids: Set<string> }>()

  constructor(private readonly deps: SessionRunHostsDeps) {}

  turnsFor = (sessionId: string): SessionHostTurns => this.turnsBook.forSession(sessionId)

  newestHostOf(sessionId: string, preferHostId?: string | null): string | null {
    return this.turnsFor(sessionId).newestServer(preferHostId, this.cloudHeadFor(sessionId))
  }

  noteMeta(hostId: string, meta: Pick<SessionMeta, 'sessionId' | 'head' | 'syncedTurn' | 'pushRefused'> | null | undefined): void {
    if (this.turnsBook.noteMeta(hostId, meta)) this.changes.notify()
  }

  noteTurnSettled(hostId: string, sessionId: string): void {
    if (this.turnsBook.noteTurnSettled(hostId, sessionId, this.cloudHeadFor(sessionId)?.syncedTurn)) this.changes.notify()
  }

  promptFields(sessionId: string, runHostId: string): SessionSyncFields {
    const origin = this.originFor(sessionId, runHostId)
    return origin ? this.syncFields(origin) : {}
  }

  readOnce(hostId: string, sessionIds: readonly string[]): void {
    const connection = this.deps.readyConnection(hostId)
    if (!connection) return
    const generation = connection.state.sessionGeneration
    let asked = this.asked.get(hostId)
    if (asked?.connection !== connection || asked.generation !== generation) {
      asked = { connection, generation, ids: new Set() }
      this.asked.set(hostId, asked)
    }
    const missing = sessionIds.filter(id => !asked.ids.has(id) && !this.turnsFor(id).of(hostId))
    if (!missing.length) return
    for (const id of missing) asked.ids.add(id)
    void connection.api.getSessionInfos(missing).then(
      (metas) => {
        if (this.asked.get(hostId) !== asked || this.deps.readyConnection(hostId) !== connection || connection.state.sessionGeneration !== generation) return
        let changed = false
        for (const meta of metas) {
          if (!meta || meta.syncedTurn === undefined) continue
          const live = this.turnsFor(meta.sessionId).of(hostId)
          if (live && live.syncedTurn >= meta.syncedTurn) continue
          if (this.turnsBook.noteMeta(hostId, meta)) changed = true
        }
        if (changed) this.changes.notify()
      },
      () => undefined,
    )
  }

  opened(sessionId: string, runHostId: string, previousHostId: string | null): Promise<SessionPrepareResult | null> {
    if (!previousHostId && !this.originFor(sessionId, runHostId)) return Promise.resolve(null)
    return this.prepare(sessionId, runHostId, previousHostId)
  }

  async prepare(sessionId: string, runHostId: string, previousHostId: string | null = null): Promise<SessionPrepareResult | null> {
    const newest = this.newestHostOf(sessionId, runHostId) ?? previousHostId
    if (newest && newest !== runHostId) {
      const answer = await this.deps.readyConnection(newest)?.api.getSessionInfos([sessionId]).catch(() => null)
      this.noteMeta(newest, answer?.[0])
    }
    const origin = this.originFor(sessionId, runHostId)
    if (!origin) {
      const run = this.turnsFor(sessionId).of(runHostId)
      return run && this.newestHostOf(sessionId, runHostId) === runHostId ? { state: 'current', head: run.head } : null
    }
    return this.requestPrepare(sessionId, runHostId, origin)
  }

  prepareNewerCopy(sessionId: string, runHostId: string): Promise<SessionPrepareResult | null> {
    const cloud = this.cloudHeadFor(sessionId)
    if (!cloud?.head) return Promise.resolve(null)
    return this.requestPrepare(sessionId, runHostId, { knownHead: cloud.head, sourceServerId: cloud.lastRunServerId, sourceHostId: cloud.lastRunHostId })
  }

  private requestPrepare(sessionId: string, runHostId: string, origin: SessionSyncOrigin): Promise<SessionPrepareResult | null> {
    const connection = this.deps.readyConnection(runHostId)
    if (!connection) return Promise.resolve(null)
    return connection.api.sessionPrepare({ sessionId, ...this.syncFields(origin) }).catch(() => null)
  }

  private cloudHeadFor(sessionId: string): SessionCloudHead | null {
    return this.deps.cloudHeadFor?.(sessionId) ?? null
  }

  private originFor(sessionId: string, runHostId: string): SessionSyncOrigin | null {
    return this.turnsFor(sessionId).syncOrigin(runHostId, this.cloudHeadFor(sessionId))
  }

  private syncFields(origin: SessionSyncOrigin): { knownHead: string; sourceHostId?: string } {
    const sourceHostId = origin.sourceHostId ?? (origin.sourceServerId ? this.hostRef(origin.sourceServerId) : null)
    return sourceHostId ? { knownHead: origin.knownHead, sourceHostId } : { knownHead: origin.knownHead }
  }

  forgetHost(hostId: string): void {
    this.turnsBook.forgetHost(hostId)
    this.asked.delete(hostId)
    this.changes.notify()
  }

  private hostRef(hostId: string): string {
    return this.deps.readyConnection(hostId)?.facts.value('serverInfo')?.hostId ?? hostId
  }

}
