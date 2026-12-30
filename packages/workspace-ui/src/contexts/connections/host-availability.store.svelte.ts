import { hostAvailabilityOf, isWaitingForSignIn, type HostAvailability } from '@solus/client-core/host-availability'
import { hostCatalog } from '@solus/client-core/host-catalog'
import type { FoundHost } from '@solus/client-core/host-join'
import { serverConnections } from '@solus/client-core/server-connections'
import { uplinkAccountSource } from '@solus/client-core/uplink-account'
import { createSubscriber } from 'svelte/reactivity'
import { hosts } from '../hosts/hosts.svelte'
import { connectionsStore } from './connections.store.svelte'

class HostAvailabilityStore {
  changing = $state<{ serverId: string; availability: HostAvailability } | null>(null)
  error = $state<{ serverId: string; message: string } | null>(null)
  sharingServerId = $state<string | null>(null)
  sharingError = $state<{ serverId: string; message: string } | null>(null)
  readonly #subscribeCatalog = createSubscriber((update) => hostCatalog.onChange(update))

  get foundHosts(): readonly FoundHost[] {
    this.#subscribeCatalog()
    return hostCatalog.foundHosts()
  }

  foundHost(hostId: string): FoundHost | null {
    return this.foundHosts.find((found) => found.hostId === hostId) ?? null
  }

  checkFoundHosts(): Promise<void> {
    return hostCatalog.refreshDirectory()
  }

  availabilityOf(serverId: string): HostAvailability | null {
    const host = hosts.get(serverId)
    const account = host.account
    const info = host.serverInfoRecord
    if (account.state !== 'ready' || !info) return null
    return hostAvailabilityOf(account.value, info.remoteAccess)
  }

  isWaitingForSignIn(serverId: string): boolean {
    const account = hosts.get(serverId).account
    return account.state === 'ready' && isWaitingForSignIn(account.value)
  }

  errorFor(serverId: string): string | null {
    return this.error?.serverId === serverId ? this.error.message : null
  }

  sharingErrorFor(serverId: string): string | null {
    return this.sharingError?.serverId === serverId ? this.sharingError.message : null
  }

  async changeAddressSharing(serverId: string, shared: boolean): Promise<void> {
    const sharing = await serverConnections.apiFor(serverId).hostAddressSharingSet({ shared })
    serverConnections.connectionFor(serverId)?.facts.set('addressSharing', sharing)
  }

  async shareAddress(serverId: string, shared: boolean): Promise<boolean> {
    if (this.sharingServerId) return false
    this.sharingServerId = serverId
    this.sharingError = null
    try {
      await this.changeAddressSharing(serverId, shared)
      return true
    } catch (error) {
      this.sharingError = { serverId, message: error instanceof Error ? error.message : String(error) }
      return false
    } finally {
      this.sharingServerId = null
    }
  }

  async change(serverId: string, next: HostAvailability): Promise<void> {
    const current = this.availabilityOf(serverId)
    if (!current || current === next || this.changing) return
    this.changing = { serverId, availability: next }
    this.error = null
    try {
      await this.changeAvailability(serverId, next)
    } catch (error) {
      this.error = { serverId, message: error instanceof Error ? error.message : String(error) }
    } finally {
      this.changing = null
    }
  }

  async changeAvailability(serverId: string, next: HostAvailability): Promise<void> {
    if (next === 'connected') return this.connect(serverId)
    if (this.availabilityOf(serverId) === 'connected') await this.disconnect(serverId)
    const remoteAccess = hosts.get(serverId).serverInfoRecord?.remoteAccess
    if (next === 'local-only') await connectionsStore.changeRemoteAccess(serverId, 'off')
    else if (remoteAccess === 'off') await connectionsStore.changeRemoteAccess(serverId, 'private')
  }

  async connect(serverId: string): Promise<void> {
    const accessToken = await this.accessTokenFor(serverId)
    const account = await serverConnections.apiFor(serverId).hostAccountConnect({ accessToken })
    serverConnections.connectionFor(serverId)?.facts.set('account', account)
  }

  async disconnect(serverId: string): Promise<void> {
    const account = await serverConnections.apiFor(serverId).hostAccountDisconnect()
    serverConnections.connectionFor(serverId)?.facts.set('account', account)
  }

  isUnasked(serverId: string): boolean {
    const account = hosts.get(serverId).account
    return account.state === 'ready' && account.value.connection === 'unasked'
  }

  private async accessTokenFor(serverId: string): Promise<string | undefined> {
    if (serverId === serverConnections.deviceHostId()) return undefined
    const hostId = hostCatalog.find(serverId)?.uplink?.hostId
    const source = uplinkAccountSource()
    if (!hostId || !source) return undefined
    if (source.isSignedOut()) throw new Error('Sign in to Solus on this device to connect this host to your account.')
    return (await source.accessToken({ kind: 'host', hostId })) ?? undefined
  }
}

export const hostAvailabilityStore = new HostAvailabilityStore()
