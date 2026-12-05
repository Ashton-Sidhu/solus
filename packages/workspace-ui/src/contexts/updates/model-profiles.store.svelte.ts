import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { replaceModelProfiles, type ModelProfilesStatus } from '@solus/contracts/types'
import type { SolusAPI } from '@solus/contracts/host-api'

type ModelProfilesConnections = Pick<typeof serverConnections, 'readinessFor' | 'capabilitiesFor' | 'serverIds' | 'onConnectionCreated' | 'onReadinessChange'> & {
  apiFor(serverId: string): Pick<SolusAPI, 'modelProfilesStatus' | 'modelProfilesRefresh' | 'modelProfilesCheck'>
}

export class ModelProfilesStore {
  constructor(private readonly connections: ModelProfilesConnections = serverConnections) {}
  readonly statuses = new SvelteMap<string, ModelProfilesStatus>()
  readonly errors = new SvelteMap<string, string>()
  readonly refreshing = new SvelteSet<string>()
  revision = $state(0)
  private inEffect: number | null = null
  private started = false

  start(): void {
    if (this.started) return
    this.started = true
    subscribeAllHosts('host.modelProfilesChanged', (serverId, status) => this.apply(serverId, status))
    this.connections.onConnectionCreated((connection) => { if (connection.link.readiness === 'ready') void this.load(connection.serverId) })
    this.connections.onReadinessChange((serverId, status) => { if (status === 'ready') void this.load(serverId) })
    hostCatalog.onForgotten((server) => {
      this.statuses.delete(server.id)
      this.errors.delete(server.id)
    })
    for (const serverId of this.connections.serverIds()) void this.load(serverId)
  }

  async load(serverId: string): Promise<void> {
    try {
      if (!(await this.connections.capabilitiesFor(serverId)).modelProfiles) return
      const status = await this.connections.apiFor(serverId).modelProfilesStatus()
      if (this.connections.readinessFor(serverId).readiness === 'ready') this.apply(serverId, status)
    } catch {
    }
  }

  apply(serverId: string, status: ModelProfilesStatus): void {
    this.statuses.set(serverId, status)
    this.putNewestInEffect()
  }

  statusFor(serverId: string): ModelProfilesStatus | undefined {
    return this.statuses.get(serverId)
  }

  async refresh(serverId: string): Promise<void> {
    if (this.refreshing.has(serverId)) return
    this.refreshing.add(serverId)
    this.errors.delete(serverId)
    try {
      this.apply(serverId, await this.connections.apiFor(serverId).modelProfilesRefresh())
    } catch (error) {
      this.errors.set(serverId, error instanceof Error ? error.message : String(error))
    } finally {
      this.refreshing.delete(serverId)
    }
  }

  async checkForNewModels(serverId: string): Promise<void> {
    try {
      if (!(await this.connections.capabilitiesFor(serverId)).modelProfiles) return
      const status = await this.connections.apiFor(serverId).modelProfilesCheck()
      if (this.connections.readinessFor(serverId).readiness === 'ready') this.apply(serverId, status)
    } catch {
    }
  }

  private putNewestInEffect(): void {
    let newest: ModelProfilesStatus | null = null
    for (const status of this.statuses.values()) {
      if (!newest || (status.fetchedAt ?? 0) > (newest.fetchedAt ?? 0)) newest = status
    }
    if (!newest || (newest.fetchedAt ?? 0) === this.inEffect) return
    this.inEffect = newest.fetchedAt ?? 0
    replaceModelProfiles(newest.profiles)
    this.revision += 1
  }
}

export const modelProfilesStore = new ModelProfilesStore()
