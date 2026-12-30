import {
  changeOnHosts,
  hostAccessEntry,
  hostRouteInUse,
  hostsToChange,
  type HostAccessEntry,
  type HostAccessReading,
  type HostAccessSetting,
  type HostAccessValues,
  type HostChangeFailure,
} from '@solus/client-core/host-access-changes'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../hosts/hosts.svelte'
import { policiesOn } from '../policy/work-policy.svelte'
import { connectionsStore } from './connections.store.svelte'
import { hostAvailabilityStore } from './host-availability.store.svelte'
import { serversStore } from './servers.store.svelte'

export interface BulkHost {
  serverId: string
  label: string
}

type Writers = { [Setting in HostAccessSetting]: (serverId: string, next: HostAccessValues[Setting]) => Promise<void> }

const WRITE: Writers = {
  availability: (serverId, next) => hostAvailabilityStore.changeAvailability(serverId, next),
  addressSharing: (serverId, next) => hostAvailabilityStore.changeAddressSharing(serverId, next),
  remoteAccess: (serverId, next) => connectionsStore.changeRemoteAccess(serverId, next),
  tailscaleHttps: (serverId, next) => connectionsStore.changeTailscaleServe(serverId, next, hosts.get(serverId).serverInfoRecord?.tailscaleServe?.port ?? 443),
  trustLocalNetwork: (serverId, next) => connectionsStore.changeTrustLocalNetwork(serverId, next),
}

type Failures = { [Setting in HostAccessSetting]?: { next: HostAccessValues[Setting]; hosts: HostChangeFailure[] } }

class BulkHostAccessStore {
  pending = $state<Partial<HostAccessValues>>({})
  private failures = $state<Failures>({})

  readonly isChanging = $derived(Object.keys(this.pending).length > 0)

  readingOf({ serverId, label }: BulkHost): HostAccessReading {
    const host = hosts.get(serverId)
    return {
      hostId: serverId,
      label,
      isConnected: serversStore.readinessFor(serverId).readiness === 'ready',
      info: host.serverInfo,
      account: host.account,
      addressSharing: host.addressSharing,
      policies: policiesOn(serverId),
      route: hostRouteInUse(serverConnections.dialedUrl(serverId), hostCatalog.find(serverId)?.routes ?? []),
      may: (permission) => host.me.may(permission),
    }
  }

  entriesFor<Setting extends HostAccessSetting>(targets: readonly BulkHost[], setting: Setting): HostAccessEntry<HostAccessValues[Setting]>[] {
    return targets.map((target) => hostAccessEntry(this.readingOf(target), setting))
  }

  failuresFor(targets: readonly BulkHost[], setting: HostAccessSetting): HostChangeFailure[] {
    const failed = this.failures[setting]
    if (!failed) return []
    return failed.hosts.filter(({ hostId }) => {
      const target = targets.find((candidate) => candidate.serverId === hostId)
      if (!target) return false
      const entry = hostAccessEntry(this.readingOf(target), setting)
      return entry.state !== 'open' || entry.value !== failed.next
    })
  }

  refresh(targets: readonly BulkHost[]): void {
    this.failures = {}
    for (const { serverId } of targets) {
      const host = hosts.get(serverId)
      void host.refresh('serverInfo')
      void host.refresh('account')
      void host.refresh('addressSharing')
    }
  }

  async change<Setting extends HostAccessSetting>(targets: readonly BulkHost[], setting: Setting, next: HostAccessValues[Setting]): Promise<void> {
    if (this.isChanging) return
    const changed = hostsToChange(this.entriesFor(targets, setting), next)
    this.pending = { [setting]: next }
    this.failures = { ...this.failures, [setting]: undefined }
    try {
      const failed = await changeOnHosts(changed, (serverId) => WRITE[setting](serverId, next))
      for (const { hostId } of failed) void hosts.get(hostId).refresh('serverInfo')
      this.failures = { ...this.failures, [setting]: { next, hosts: failed } }
    } finally {
      this.pending = {}
    }
  }

  async retry(targets: readonly BulkHost[], setting: HostAccessSetting): Promise<void> {
    const failed = this.failures[setting]
    if (!failed) return
    const hostIds = new Set(this.failuresFor(targets, setting).map((failure) => failure.hostId))
    await this.change(targets.filter((target) => hostIds.has(target.serverId)), setting, failed.next)
  }
}

export const bulkHostAccessStore = new BulkHostAccessStore()
