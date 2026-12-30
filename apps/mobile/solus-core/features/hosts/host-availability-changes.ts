import {
  changeOnHosts,
  hostAccessEntry,
  hostRouteInUse,
  hostsToChange,
  type HostAccessEntry,
  type HostAccessReading,
  type HostAccessValues,
  type HostChangeFailure,
} from '@solus/client-core/host-access-changes'
import type { HostFact, HostFactKey } from '@solus/client-core/host-facts'
import type { KnownHost } from '@solus/client-core/known-host'
import { Listeners } from '../../lib/listeners'
import type { HostConnection, HostConnections } from './host-connections'

export interface AvailabilityHost {
  readonly id: string
  readonly label: string
}

export type SharedHostSetting = 'availability' | 'addressSharing'

export interface SharedSettingView<Setting extends SharedHostSetting> {
  readonly readings: readonly HostAccessReading[]
  readonly entries: readonly HostAccessEntry<HostAccessValues[Setting]>[]
  readonly failures: readonly HostChangeFailure[]
}

interface Deps {
  connections: Pick<HostConnections, 'changes' | 'existing' | 'readiness' | 'dialedUrl' | 'may'>
  hostOf(hostId: string): KnownHost | undefined
  accessTokenFor(host: KnownHost): Promise<string | null>
}

type Writers = { [Setting in SharedHostSetting]: (hostId: string, next: HostAccessValues[Setting]) => Promise<void> }
type Failures = { [Setting in SharedHostSetting]?: { next: HostAccessValues[Setting]; hosts: HostChangeFailure[] } }
type HeldViews = { [Setting in SharedHostSetting]?: { hosts: readonly AvailabilityHost[]; view: SharedSettingView<Setting> } }

const READ_FACTS: readonly HostFactKey[] = ['serverInfo', 'account', 'addressSharing']
const LOADING: HostFact<never> = { state: 'loading' }

export class HostAvailabilityChanges {
  readonly changes = new Listeners()
  private pendingValue: Partial<Pick<HostAccessValues, SharedHostSetting>> | null = null
  private failures: Failures = {}
  private views: HeldViews = {}

  constructor(private readonly deps: Deps) {}

  pending = (): Partial<Pick<HostAccessValues, SharedHostSetting>> | null => this.pendingValue

  async setAvailability(hostId: string, next: HostAccessValues['availability']): Promise<void> {
    const { api, facts } = this.connectionOf(hostId)
    if (next !== 'connected') return facts.set('account', await api.hostAccountDisconnect())
    const host = this.deps.hostOf(hostId)
    const accessToken = host ? await this.deps.accessTokenFor(host) : null
    if (!accessToken) throw new Error('Solus Cloud did not give a sign-in for this host.')
    facts.set('account', await api.hostAccountConnect({ accessToken }))
  }

  async setAddressSharing(hostId: string, shared: boolean): Promise<void> {
    const { api, facts } = this.connectionOf(hostId)
    facts.set('addressSharing', await api.hostAddressSharingSet({ shared }))
  }

  view<Setting extends SharedHostSetting>(hosts: readonly AvailabilityHost[], setting: Setting): SharedSettingView<Setting> {
    const held = this.views[setting]
    if (held && isSameHosts(held.hosts, hosts)) return held.view
    const readings = hosts.map((host) => this.readingOf(host))
    const entries = readings.map((reading) => sharedEntry(reading, setting))
    const failed = this.failures[setting]
    const failures = failed?.hosts.filter(({ hostId }) => entries.some((entry) => entry.hostId === hostId && !(entry.state === 'open' && entry.value === failed.next))) ?? []
    const view: SharedSettingView<Setting> = { readings, entries, failures }
    this.views = { ...this.views, [setting]: { hosts, view } }
    return view
  }

  watch(hostIds: readonly string[]): () => void {
    this.failures = {}
    const watched = new Map<string, { connection: HostConnection; stop: () => void }>()
    const follow = () => {
      for (const hostId of hostIds) {
        const connection = this.deps.connections.existing(hostId)
        const current = watched.get(hostId)
        if (current?.connection === connection) continue
        current?.stop()
        watched.delete(hostId)
        if (!connection) continue
        watched.set(hostId, { connection, stop: connection.facts.subscribe((key) => { if (READ_FACTS.includes(key)) this.changed() }) })
        for (const key of READ_FACTS) void connection.facts.refresh(key)
      }
      this.changed()
    }
    const stopConnections = this.deps.connections.changes.subscribe(follow)
    follow()
    return () => {
      stopConnections()
      for (const { stop } of watched.values()) stop()
    }
  }

  async changeAll<Setting extends SharedHostSetting>(hosts: readonly AvailabilityHost[], setting: Setting, next: HostAccessValues[Setting]): Promise<void> {
    if (this.pendingValue) return
    const changed = hostsToChange(this.view(hosts, setting).entries, next)
    this.pendingValue = { [setting]: next }
    this.failures = { ...this.failures, [setting]: undefined }
    this.changed()
    try {
      const write = this.writerFor(setting)
      this.failures = { ...this.failures, [setting]: { next, hosts: await changeOnHosts(changed, (hostId) => write(hostId, next)) } }
    } finally {
      this.pendingValue = null
      this.changed()
    }
  }

  async retry(hosts: readonly AvailabilityHost[], setting: SharedHostSetting): Promise<void> {
    const failed = this.failures[setting]
    if (!failed) return
    const hostIds = new Set(this.view(hosts, setting).failures.map((failure) => failure.hostId))
    await this.changeAll(hosts.filter((host) => hostIds.has(host.id)), setting, failed.next)
  }

  private writerFor<Setting extends SharedHostSetting>(setting: Setting): Writers[Setting] {
    const writers: Writers = {
      availability: (hostId, next) => this.setAvailability(hostId, next),
      addressSharing: (hostId, next) => this.setAddressSharing(hostId, next),
    }
    return writers[setting]
  }

  private readingOf({ id, label }: AvailabilityHost): HostAccessReading {
    const { connections } = this.deps
    const facts = connections.existing(id)?.facts
    return {
      hostId: id,
      label,
      isConnected: connections.readiness(id).readiness === 'ready',
      info: facts?.get('serverInfo') ?? LOADING,
      account: facts?.get('account') ?? LOADING,
      addressSharing: facts?.get('addressSharing') ?? LOADING,
      policies: facts?.value('policy'),
      route: hostRouteInUse(connections.dialedUrl(id), this.deps.hostOf(id)?.routes ?? []),
      may: (permission) => connections.may(id, permission),
    }
  }

  private connectionOf(hostId: string): HostConnection {
    const connection = this.deps.connections.existing(hostId)
    if (!connection) throw new Error('This host cannot be reached now.')
    return connection
  }

  private changed(): void {
    this.views = {}
    this.changes.notify()
  }
}

function sharedEntry<Setting extends SharedHostSetting>(reading: HostAccessReading, setting: Setting): HostAccessEntry<HostAccessValues[Setting]> {
  const availability = hostAccessEntry(reading, 'availability')
  if (availability.state === 'open' && availability.value === 'local-only') {
    return { hostId: reading.hostId, label: reading.label, state: 'fixed', reason: 'Local only. Use the desktop on that host' }
  }
  return hostAccessEntry(reading, setting)
}

function isSameHosts(held: readonly AvailabilityHost[], hosts: readonly AvailabilityHost[]): boolean {
  return held.length === hosts.length && held.every((host, index) => host.id === hosts[index]!.id && host.label === hosts[index]!.label)
}
