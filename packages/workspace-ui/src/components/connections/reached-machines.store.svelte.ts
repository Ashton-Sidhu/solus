import { SvelteMap } from 'svelte/reactivity'
import { introducePair, type ChosenIntroducerHost } from '@solus/client-core/host-introducer'
import { serverConnections } from '@solus/client-core/server-connections'
import type { IntroducedHostsSummary } from '@solus/contracts/host-api'
import type { HostPairingsSnapshot } from '@solus/contracts/host-pairing'

interface Watcher {
  count: number
  stop: () => void
}

class ReachedMachinesStore {
  readonly pairingsByServer = new SvelteMap<string, HostPairingsSnapshot | null>()
  readonly introductionsByServer = new SvelteMap<string, IntroducedHostsSummary>()
  readonly errorByServer = new SvelteMap<string, string>()
  private readonly watchers = new Map<string, Watcher>()
  private readonly generations = new Map<string, number>()

  watch(serverId: string): () => void {
    const existing = this.watchers.get(serverId)
    if (existing) existing.count++
    else {
      const readPairings = () => this.pairingsByServer.set(serverId, serverConnections.connectionFor(serverId)?.pairings?.snapshot() ?? null)
      const stopPairings = serverConnections.connectionFor(serverId)?.pairings?.subscribe(readPairings) ?? (() => {})
      readPairings()
      const stopChanges = serverConnections.eventsFor(serverId).subscribe('host.listChanged', () => void this.loadIntroductions(serverId))
      const stopReadiness = serverConnections.onReadinessChange((changedId, readiness) => {
        if (changedId !== serverId || readiness !== 'ready') return
        readPairings()
        void this.loadIntroductions(serverId)
      })
      this.watchers.set(serverId, { count: 1, stop: () => { stopPairings(); stopChanges(); stopReadiness() } })
      void this.loadIntroductions(serverId)
    }
    return () => {
      const watcher = this.watchers.get(serverId)
      if (!watcher || --watcher.count > 0) return
      watcher.stop()
      this.watchers.delete(serverId)
    }
  }

  async introduce(a: ReachHost, b: ReachHost): Promise<void> {
    try {
      await introducePair(chosenHost(a), chosenHost(b))
    } finally {
      await Promise.all([this.loadIntroductions(a.serverId), this.loadIntroductions(b.serverId)])
    }
  }

  async forget(a: ReachHost, b: ReachHost, isOwner: (serverId: string) => boolean): Promise<void> {
    const sides = [[a, b], [b, a]].filter(([here]) => isOwner(here!.serverId))
    try {
      await Promise.all(sides.map(([here, there]) => serverConnections.apiFor(here!.serverId).hostIntroductionForget({ installationId: there!.installationId })))
    } finally {
      await Promise.all([this.loadIntroductions(a.serverId), this.loadIntroductions(b.serverId)])
    }
  }

  private async loadIntroductions(serverId: string): Promise<void> {
    const generation = (this.generations.get(serverId) ?? 0) + 1
    this.generations.set(serverId, generation)
    try {
      const summary = await serverConnections.apiFor(serverId).hostIntroductionsList()
      if (this.generations.get(serverId) !== generation) return
      this.introductionsByServer.set(serverId, summary)
      this.errorByServer.delete(serverId)
    } catch {
      if (this.generations.get(serverId) !== generation) return
      this.errorByServer.set(serverId, 'Could not read the machines this host reaches.')
    }
  }
}

export interface ReachHost {
  serverId: string
  installationId: string
  label: string
}

function chosenHost(host: ReachHost): ChosenIntroducerHost {
  return { installationId: host.installationId, label: host.label, api: serverConnections.apiFor(host.serverId) }
}

export const reachedMachinesStore = new ReachedMachinesStore()
