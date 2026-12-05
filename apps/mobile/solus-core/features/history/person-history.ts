import { PersonHistory, personHistoryHomeId, type PersonHistoryHome } from '@solus/client-core/person-history'
import { isSolusApiId } from '@solus/contracts/uplink'
import type { PersonHistoryEntry } from '@solus/contracts/person-history'
import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'


export type PersonHistoryConnection = Pick<HostConnection, 'api' | 'events' | 'state'>

export interface MobilePersonHistoryDeps {
  account(): { signedIn: boolean; solusApiId: string | null }
  defaultHostId(): string | null
  connection(serverId: string): PersonHistoryConnection | null
  onChange(listener: () => void): () => void
  batchDelayMs?: number
  now?(): number
}

export class MobilePersonHistory {
  readonly changes = new Listeners()
  private readonly history: PersonHistory
  private readonly stopFollowing: () => void
  private changeCount = 0
  private homeReady = false
  private homeConnection: PersonHistoryConnection | null = null
  private choiceQueued = false

  constructor(private readonly deps: MobilePersonHistoryDeps) {
    this.history = new PersonHistory({
      onChange: () => {
        this.changeCount += 1
        this.changes.notify()
      },
      batchDelayMs: deps.batchDelayMs,
      now: deps.now,
    })
    this.stopFollowing = deps.onChange(() => {
      if (this.choiceQueued) return
      this.choiceQueued = true
      queueMicrotask(() => {
        this.choiceQueued = false
        this.chooseHome()
      })
    })
    this.chooseHome()
  }

  get version(): number {
    return this.changeCount
  }

  get homeServerId(): string | null {
    return this.history.homeServerId
  }

  openedAt(key: string): number | null {
    return this.history.openedAt(key)
  }

  entries(): PersonHistoryEntry[] {
    return this.history.entries()
  }

  record(key: string): void {
    this.history.record(key)
  }

  flush(): Promise<void> {
    return this.history.flush()
  }

  dispose(): void {
    this.stopFollowing()
  }

  chooseHome(): void {
    const { signedIn, solusApiId } = this.deps.account()
    const defaultHostId = this.deps.defaultHostId()
    const homeId = personHistoryHomeId({ signedIn, solusApiId, deviceHostId: null, defaultServerId: defaultHostId })
    const previousId = this.history.homeServerId
    const connection = homeId ? this.deps.connection(homeId) : null
    const ready = connection?.state.readiness === 'ready'
    if (homeId === previousId) {
      if (connection && connection !== this.homeConnection) {
        void this.history.useHome(null)
        this.useHome(homeId, connection, null)
        return
      }
      if (ready && !this.homeReady) void this.history.reload()
      this.homeReady = ready
      return
    }
    const signingIn = !!homeId && isSolusApiId(homeId) && !!previousId && !isSolusApiId(previousId)
    if (!connection && (signingIn || !previousId)) return
    const carryHostId = previousId && !isSolusApiId(previousId) ? previousId : defaultHostId
    const carryFrom = homeId && isSolusApiId(homeId) && carryHostId ? this.deps.connection(carryHostId)?.api ?? null : null
    this.useHome(homeId, connection, carryFrom)
  }

  private useHome(homeId: string | null, connection: PersonHistoryConnection | null, carryFrom: PersonHistoryConnection['api'] | null): void {
    this.homeConnection = connection
    this.homeReady = connection?.state.readiness === 'ready'
    const home: PersonHistoryHome | null = homeId && connection ? { serverId: homeId, api: connection.api, events: connection.events } : null
    void this.history.useHome(home, carryFrom)
  }
}
