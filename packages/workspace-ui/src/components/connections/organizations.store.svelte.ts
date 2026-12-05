import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { HostOrganizationsStatus } from '@solus/contracts/organization-scope'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { toasts } from '../../lib/toasts'

class OrganizationsStore {
  readonly statusByServer = new SvelteMap<string, HostOrganizationsStatus>()
  readonly errorByServer = new SvelteMap<string, string>()
  private readonly loadingServerIds = new SvelteSet<string>()
  private readonly busyKeys = new SvelteSet<string>()
  private stopListening: (() => void) | null = null

  statusFor(serverId: string): HostOrganizationsStatus | undefined {
    return this.statusByServer.get(serverId)
  }

  isLoading(serverId: string): boolean {
    return this.loadingServerIds.has(serverId)
  }

  isBusy(serverId: string, organizationId: string): boolean {
    return this.busyKeys.has(`${serverId}|${organizationId}`)
  }

  listen(): () => void {
    if (this.stopListening) return this.stopListening
    this.stopListening = subscribeAllHosts('host.organizationsChanged', (serverId, status) => {
      this.statusByServer.set(serverId, status)
    })
    return () => {
      this.stopListening?.()
      this.stopListening = null
    }
  }

  async refresh(serverId: string): Promise<void> {
    if (this.loadingServerIds.has(serverId)) return
    this.loadingServerIds.add(serverId)
    try {
      this.statusByServer.set(serverId, await serverConnections.apiFor(serverId).hostOrganizations())
      this.errorByServer.delete(serverId)
    } catch (error) {
      this.errorByServer.set(serverId, error instanceof Error ? error.message : String(error))
    } finally {
      this.loadingServerIds.delete(serverId)
    }
  }

  async setInsightsOptIn(serverId: string, organizationId: string, enabled: boolean): Promise<void> {
    const key = `${serverId}|${organizationId}`
    if (this.busyKeys.has(key)) return
    this.busyKeys.add(key)
    try {
      this.statusByServer.set(serverId, await serverConnections.apiFor(serverId).hostSetInsightsOptIn(organizationId, enabled))
    } catch (error) {
      toasts.error('Could not change the Insights setting', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      this.busyKeys.delete(key)
    }
  }
}

export const organizationsStore = new OrganizationsStore()
