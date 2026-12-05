import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostCatalog } from '@solus/client-core/host-catalog'
import {
  PersonHistory,
  appHistoryKey,
  personHistoryHomeId,
  type PersonHistoryChange,
  type PersonHistoryHomeChoice,
} from '@solus/client-core/person-history'
import { isSolusApiId } from '@solus/contracts/uplink'
import type { PersonHistoryEntry } from '@solus/contracts/person-history'

class PersonHistoryStore {
  private readonly times = new SvelteMap<string, number>()
  private readonly history = new PersonHistory({ onChange: (change) => this.apply(change) })

  constructor() {
    serverConnections.onReadinessChange((serverId, readiness) => {
      if (readiness === 'ready' && serverId === this.history.homeServerId) void this.history.reload()
    })
  }

  openedAt(key: string): number | null {
    return this.times.get(key) ?? null
  }

  entries(): PersonHistoryEntry[] {
    return [...this.times].map(([key, openedAt]) => ({ key, openedAt })).sort((a, b) => b.openedAt - a.openedAt || a.key.localeCompare(b.key))
  }

  record(key: string): void {
    this.history.record(key)
  }

  machineIdOf(serverId: string): string {
    return hostCatalog.find(serverId)?.installationId ?? serverId
  }

  appKey(serverId: string, appId: string): string {
    return appHistoryKey(this.machineIdOf(serverId), appId)
  }

  follow(choice: Pick<PersonHistoryHomeChoice, 'signedIn' | 'solusApiId'>): void {
    const deviceHostId = serverConnections.deviceHostId()
    const homeId = personHistoryHomeId({ ...choice, deviceHostId, defaultServerId: serverConnections.defaultServerId() })
    if (homeId === this.history.homeServerId) return
    const carryFrom = homeId && isSolusApiId(homeId) && deviceHostId ? serverConnections.apiFor(deviceHostId) : null
    void this.history.useHome(
      homeId ? { serverId: homeId, api: serverConnections.apiFor(homeId), events: serverConnections.eventsFor(homeId) } : null,
      carryFrom,
    )
  }

  private apply(change: PersonHistoryChange): void {
    if (change === 'reset') {
      this.times.clear()
      return
    }
    for (const key of change) {
      const openedAt = this.history.openedAt(key)
      if (openedAt === null) this.times.delete(key)
      else this.times.set(key, openedAt)
    }
  }
}

export const personHistoryStore = new PersonHistoryStore()
