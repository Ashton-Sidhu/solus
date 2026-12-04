import type { UplinkStatus } from '@solus/contracts/uplink'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { serverConnections } from '@solus/client-core/server-connections'
import { SvelteMap } from 'svelte/reactivity'

class UplinkStore {
  private readonly statusByServer = new SvelteMap<string, UplinkStatus>()

  statusFor(serverId: string): UplinkStatus | undefined {
    return this.statusByServer.get(serverId)
  }

  listen(): () => void {
    return subscribeAllHosts('host.uplinkStatusChanged', (serverId, status) => {
      this.statusByServer.set(serverId, status)
    })
  }

  async refresh(serverId: string): Promise<void> {
    const before = this.statusByServer.get(serverId)
    try {
      const status = await serverConnections.apiFor(serverId).uplinkStatus()
      if (this.statusByServer.get(serverId) === before) this.statusByServer.set(serverId, status)
    } catch {
      // The host can be offline while the share dialog is open.
    }
  }
}

export const uplinkStore = new UplinkStore()
