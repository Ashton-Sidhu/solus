import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { unencryptedPasswordMessage } from '@solus/client-core/ssh-password'
import type { ForwardedHost } from '@solus/contracts/remote-machines'
import { hosts, serversStore } from '../../contexts'
import { forwardsNewlyWaiting } from '../servers/lib/add-over-ssh'
import { messageFor } from '../servers/lib/setup-rpc'

interface Watcher {
  count: number
  stop: () => void
}

class ForwardedHostsStore {
  readonly hostsByServer = new SvelteMap<string, ForwardedHost[]>()
  busyInstallationId = $state<string | null>(null)
  readonly errorByInstallation = new SvelteMap<string, string>()
  onNeedsAuth: ((serverId: string, host: ForwardedHost) => void) | null = null
  private waitingForAuth = new Set<string>()
  private readonly watchers = new Map<string, Watcher>()
  private readonly readGenerations = new Map<string, number>()

  hostsFor(serverId: string): ForwardedHost[] | undefined {
    return this.hostsByServer.get(serverId)
  }

  watch(serverId: string): () => void {
    const existing = this.watchers.get(serverId)
    if (existing) {
      existing.count++
    } else {
      const stopChanges = serverConnections.eventsFor(serverId).subscribe('host.forwardedHostsChanged', (event) => {
        this.readGenerations.set(serverId, (this.readGenerations.get(serverId) ?? 0) + 1)
        this.apply(serverId, event.hosts)
      })
      const stopReadiness = serverConnections.onReadinessChange((changedId, readiness) => {
        if (changedId === serverId && readiness === 'ready') void this.load(serverId)
      })
      this.watchers.set(serverId, { count: 1, stop: () => { stopChanges(); stopReadiness() } })
    }
    void this.load(serverId)
    return () => {
      const watcher = this.watchers.get(serverId)
      if (!watcher || --watcher.count > 0) return
      watcher.stop()
      this.watchers.delete(serverId)
    }
  }

  async load(serverId: string): Promise<void> {
    const generation = (this.readGenerations.get(serverId) ?? 0) + 1
    this.readGenerations.set(serverId, generation)
    try {
      const forwarded = await serverConnections.apiFor(serverId).hostsListForwarded()
      if (this.readGenerations.get(serverId) === generation) this.apply(serverId, forwarded)
    } catch {
    }
  }

  async remove(serverId: string, installationId: string, stopRemote: boolean): Promise<boolean> {
    return this.run(installationId, async () => {
      await serverConnections.apiFor(serverId).hostsRemoveForwarded({ installationId, stopRemote })
      await this.load(serverId)
    })
  }

  async unlock(serverId: string, installationId: string, authSecret: string, holderName: string): Promise<boolean> {
    return this.run(installationId, async () => {
      if (!serverConnections.hasEncryptedConnection(serverId)) throw new Error(unencryptedPasswordMessage(holderName))
      await serverConnections.apiFor(serverId).hostsUnlockForwarded({ installationId, authSecret })
      await this.load(serverId)
    })
  }

  private async run(installationId: string, action: () => Promise<void>): Promise<boolean> {
    if (this.busyInstallationId) return false
    this.busyInstallationId = installationId
    this.errorByInstallation.delete(installationId)
    try {
      await action()
      return true
    } catch (err) {
      this.errorByInstallation.set(installationId, messageFor(err))
      return false
    } finally {
      this.busyInstallationId = null
    }
  }

  private apply(serverId: string, forwarded: ForwardedHost[]): void {
    this.hostsByServer.set(serverId, forwarded)
    if (serverId !== hosts.device?.id) return
    for (const host of forwardsNewlyWaiting(forwarded, this.waitingForAuth)) this.onNeedsAuth?.(serverId, host)
    this.waitingForAuth = new Set(forwarded.filter((host) => host.state === 'needs-auth').map((host) => host.installationId))
    hostCatalog.applyForwarded(forwarded)
  }
}

export const forwardedHostsStore = new ForwardedHostsStore()
