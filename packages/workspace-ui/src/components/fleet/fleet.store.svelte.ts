import { SvelteMap } from 'svelte/reactivity'
import type { HostDiskSpace } from '@solus/contracts/host-resources'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostReadinessCopy } from '@solus/client-core/host-readiness'
import { serversStore, type ServerItem } from '../../contexts'
import { hosts } from '../../contexts/hosts/hosts.svelte'
import { hostUpdatesStore } from '../../contexts/updates/host-updates.store.svelte'
import { mayManageUpdates } from '../../contexts/updates/check-all-updates'
import { hostUpdater } from '../../contexts/updates/host-updater.svelte'
import { isCloudHost } from '../servers/lib/managed-host'
import { fleetMachine, type FleetMachine, type FleetZoneId, type Traffic, type ZoneAnswers } from './lib/fleet-model'
import { fleetUpdateRows, type FleetMachineUpdates } from './lib/fleet-updates'

const LOAD_REFRESH_MS = 5_000
const LOAD_CONCURRENCY = 4
const HISTORY_POINTS = 40

export interface HostLoad {
  cpu: number | null
  memory: number | null
  latencyMs: number | null
  cpuCount: number | null
  totalMemoryBytes: number | null
  disk: HostDiskSpace | null
  cpuHistory: number[]
  traffic: Traffic | null
}

class FleetStore {
  readonly loads = new SvelteMap<string, HostLoad>()
  readonly #holders = new Map<string, number>()
  readonly #trafficReads = new Map<string, { at: number; in: number; out: number }>()
  #timer: ReturnType<typeof setInterval> | null = null
  #isReading = false

  machines(busyByHost: ReadonlyMap<string, number>): FleetMachine[] {
    const organizationNames = new Map(serversStore.organizations.map((organization) => [organization.organizationId, organization.name]))
    return serversStore.servers.map((server) => this.machineOf(server, busyByHost.get(server.id) ?? 0, organizationNames))
  }

  machineOf(server: ServerItem, sessions: number, organizationNames: ReadonlyMap<string, string> = new Map()): FleetMachine {
    const load = this.loads.get(server.id)
    const organizationId = server.uplink?.organizationIds?.[0]
    return fleetMachine({
      serverId: server.id,
      hostId: server.hostId,
      label: server.label,
      os: server.os,
      isThisDevice: server.local,
      isCloud: isCloudHost(server.uplink),
      hasManagedCompute: server.uplink?.hasManagedCompute === true,
      principal: hosts.get(server.id).me.principal,
      ownerName: server.uplink?.ownerName,
      organizationName: organizationId ? organizationNames.get(organizationId) : undefined,
      readiness: server.readiness,
      readinessCopy: hostReadinessCopy(serversStore.readinessFor(server.id), server.label),
      managedState: server.uplink?.managedState,
      routeKind: server.local ? null : routeKindInUse(server),
      dialedRouteKind: server.local ? undefined : dialedRouteKind(server),
      address: server.local ? undefined : server.url,
      sessions,
      load: load ? { cpu: load.cpu, memory: load.memory, latencyMs: load.latencyMs, traffic: load.traffic } : null,
      hasUpdate: hostUpdatesStore.pendingCountFor(server.id) > 0,
      update: hostUpdatesStore.progressFor(server.id),
    })
  }

  hold(serverIds: readonly string[]): () => void {
    for (const serverId of serverIds) this.#holders.set(serverId, (this.#holders.get(serverId) ?? 0) + 1)
    if (!this.#timer && this.#holders.size > 0) {
      this.#timer = setInterval(() => void this.readLoads(), LOAD_REFRESH_MS)
      void this.readLoads()
    }
    return () => {
      for (const serverId of serverIds) {
        const count = (this.#holders.get(serverId) ?? 0) - 1
        if (count > 0) this.#holders.set(serverId, count)
        else this.#holders.delete(serverId)
      }
      if (this.#holders.size === 0 && this.#timer) {
        clearInterval(this.#timer)
        this.#timer = null
      }
    }
  }

  updateHosts(serverIds: readonly string[]): void {
    const updates = serverIds.flatMap((serverId) => hostUpdatesStore.installableUpdatesFor(serverId))
    if (updates.length && !hostUpdater.isRunning) void hostUpdater.update(updates)
  }

  /** The machines the user may update that have an update or a failed check. */
  updatesOf(machines: readonly FleetMachine[]): FleetMachineUpdates[] {
    return machines.flatMap(({ serverId, label }) => {
      const status = mayManageUpdates(serverId) ? hostUpdatesStore.hostUpdateFor(serverId) : undefined
      const rows = status ? fleetUpdateRows(status) : []
      return rows.length ? [{ serverId, host: label, rows }] : []
    })
  }

  get answers(): ZoneAnswers {
    return { own: serversStore.listState, cloud: serversStore.directoryState, shared: serversStore.directoryState }
  }

  retryZone(zone: FleetZoneId): void {
    serversStore.retryHosts(zone === 'own' ? 'list' : 'directory')
  }

  retryHosts(serverIds: readonly string[]): void {
    for (const serverId of serverIds) serversStore.retry(serverId)
  }

  startHosts(serverIds: readonly string[]): void {
    for (const serverId of serverIds) void serversStore.startManagedHost(serverId)
  }

  private async readLoads(): Promise<void> {
    if (this.#isReading) return
    this.#isReading = true
    try {
      const ready = new Set(serversStore.servers.filter((server) => server.readiness === 'ready').map((server) => server.id))
      const serverIds = [...this.#holders.keys()].filter((serverId) => ready.has(serverId))
      let next = 0
      const reader = async () => {
        while (next < serverIds.length) await this.readLoad(serverIds[next++]!)
      }
      await Promise.all(Array.from({ length: Math.min(LOAD_CONCURRENCY, serverIds.length) }, reader))
    } finally {
      this.#isReading = false
    }
  }

  private readTraffic(serverId: string): Traffic | null {
    const counted = serverConnections.connectionFor(serverId)?.transport.traffic
    if (!counted) return null
    const at = performance.now()
    const last = this.#trafficReads.get(serverId)
    this.#trafficReads.set(serverId, { at, ...counted })
    if (!last || counted.in < last.in || counted.out < last.out || at <= last.at) return null
    const seconds = (at - last.at) / 1000
    const rate = (bytes: number) => Math.round((bytes / 1024 / seconds) * 10) / 10
    return { down: rate(counted.in - last.in), up: rate(counted.out - last.out) }
  }

  private async readLoad(serverId: string): Promise<void> {
    const startedAt = performance.now()
    try {
      const resources = await serverConnections.apiFor(serverId).hostResources()
      if (!this.#holders.has(serverId)) return
      const cpu = resources.cpuUtilization === null ? null : Math.round(resources.cpuUtilization * 100)
      const memory = resources.totalMemoryBytes > 0
        ? Math.round((1 - resources.availableMemoryBytes / resources.totalMemoryBytes) * 100)
        : null
      const history = this.loads.get(serverId)?.cpuHistory ?? []
      this.loads.set(serverId, {
        cpu,
        memory,
        latencyMs: Math.round(performance.now() - startedAt),
        cpuCount: resources.cpuCount,
        totalMemoryBytes: resources.totalMemoryBytes,
        disk: resources.disk,
        cpuHistory: cpu === null ? history : [...history, cpu].slice(-HISTORY_POINTS),
        traffic: this.readTraffic(serverId),
      })
    } catch {
    }
  }
}

function routeKindInUse(server: ServerItem) {
  return dialedRouteKind(server) ?? server.routes[0]?.kind ?? null
}

function dialedRouteKind(server: ServerItem) {
  const dialed = serverConnections.dialedUrl(server.id)
  return dialed ? server.routes.find((route) => route.url === dialed)?.kind : undefined
}

export const fleetStore = new FleetStore()
