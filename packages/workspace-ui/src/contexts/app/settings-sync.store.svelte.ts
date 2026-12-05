import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { SettingsSyncHosts } from '@solus/client-core/settings-sync-hosts'
import type { HostConfigPatch } from '@solus/contracts/host-config'
import type { PersonalSettingsPatch } from '@solus/contracts/settings'


export interface SettingsSyncStorePorts {
  isSignedIn(): boolean
  homeHostId(): string | null
  mayWriteHostConfig(hostId: string): boolean
}

class SettingsSyncStore {
  readonly switches = new SvelteMap<string, boolean>()
  readonly saving = new SvelteMap<string, boolean>()
  private readonly flags = new SvelteMap<'copyOnAdd' | 'isSignedIn', boolean>([['copyOnAdd', true], ['isSignedIn', false]])
  private engine: SettingsSyncHosts | null = null
  private ports: SettingsSyncStorePorts | null = null

  get copyOnAdd(): boolean {
    return this.flags.get('copyOnAdd') === true
  }

  set copyOnAdd(value: boolean) {
    this.flags.set('copyOnAdd', value)
  }

  get isSignedIn(): boolean {
    return this.flags.get('isSignedIn') === true
  }

  start(ports: SettingsSyncStorePorts): () => void {
    const engine = new SettingsSyncHosts({
      knownHostIds: () => serverConnections.serverIds(),
      readyHost: (hostId) => serverConnections.readinessFor(hostId).readiness === 'ready'
        ? { api: serverConnections.apiFor(hostId), mayWriteHostConfig: () => ports.mayWriteHostConfig(hostId) }
        : null,
      isSignedIn: ports.isSignedIn,
      copySourceId: ports.homeHostId,
      storage: localStorage,
      onSwitchesChange: () => this.readSwitches(),
    })
    this.engine = engine
    this.ports = ports
    const stops = [
      serverConnections.onReadinessChange(() => this.refresh()),
      hostCatalog.onForgotten((host) => engine.forget(host.id)),
      subscribeAllHosts('personalDocument.changed', (serverId, payload) => {
        if (payload.kind === 'settings-sync') engine.hostChanged(serverId)
      }),
    ]
    this.refresh()
    return () => {
      for (const stop of stops) stop()
      this.engine = null
      this.ports = null
    }
  }

  refresh(): void {
    this.flags.set('isSignedIn', this.ports?.isSignedIn() ?? false)
    this.engine?.refresh()
  }

  switchOf(hostId: string): boolean | null {
    return this.switches.get(hostId) ?? null
  }

  async setSwitch(hostId: string, syncSettings: boolean): Promise<void> {
    if (!this.engine || this.saving.get(hostId)) return
    this.saving.set(hostId, true)
    try {
      await this.engine.setSwitch(hostId, syncSettings)
    } finally {
      this.saving.delete(hostId)
    }
  }

  startAdd(): void {
    this.copyOnAdd = true
  }

  hostAdded(hostId: string, fromHostId: string | null = null): void {
    this.engine?.hostAdded(hostId, { syncSettings: this.copyOnAdd, fromHostId })
  }

  personalChanged(fromHostId: string | null, change: PersonalSettingsPatch): void {
    if (fromHostId) this.engine?.personalChanged(fromHostId, change)
  }

  hostConfigChanged(fromHostId: string, patch: HostConfigPatch): void {
    this.engine?.hostConfigChanged(fromHostId, patch)
  }

  private readSwitches(): void {
    const engine = this.engine
    if (!engine) return
    for (const hostId of serverConnections.serverIds()) {
      const value = engine.switchOf(hostId)
      if (value === null) this.switches.delete(hostId)
      else if (this.switches.get(hostId) !== value) this.switches.set(hostId, value)
    }
  }
}

export const settingsSyncStore = new SettingsSyncStore()
