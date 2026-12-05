import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { serverConnections } from '@solus/client-core/server-connections'
import type { SshTargetCandidate } from '@solus/contracts/remote-machines'
import { serversStore } from '../../contexts'
import { hosts } from '../../contexts/hosts/hosts.svelte'
import { forwardedHostsStore } from '../connections/forwarded-hosts.store.svelte'
import { addWslDistroStore } from '../servers/add-wsl-distro.store.svelte'
import { foundMachines, type FoundMachine } from './lib/discover'

class DiscoverStore {
  sshConfig = $state<SshTargetCandidate[]>([])
  lastScanAt = $state<number | null>(null)
  #isReadingSshConfig = $state(false)

  get scanningServerId(): string | null {
    return serversStore.local ? LOCAL_SERVER_ID : serverConnections.defaultServerId()
  }

  get isScanning(): boolean {
    return serversStore.discoveryBusy || this.#isReadingSshConfig
  }

  get found(): FoundMachine[] {
    const windowsHostId = addWslDistroStore.defaultWindowsHostId
    const scanningServerId = this.scanningServerId
    const forwardedTargets = scanningServerId ? (forwardedHostsStore.hostsFor(scanningServerId) ?? []).map((host) => host.sshTarget) : []
    return foundMachines({
      nearby: serversStore.nearbyHosts.map((host) => host.server),
      wsl: windowsHostId
        ? { windowsHostId, windowsHostName: serversStore.servers.find((server) => server.id === windowsHostId)?.label ?? 'this computer', distros: addWslDistroStore.addableDistros(windowsHostId) }
        : null,
      sshConfig: this.sshConfig,
      knownNames: new Set([...serversStore.servers.map((server) => server.label), ...forwardedTargets]),
    })
  }

  async scan(): Promise<void> {
    await Promise.all([serversStore.scanForServers(), this.readSshConfig()])
    this.lastScanAt = Date.now()
  }

  watch(): () => void {
    const stops: Array<() => void> = [serversStore.showNearby()]
    const windowsHostId = addWslDistroStore.defaultWindowsHostId
    if (windowsHostId) stops.push(addWslDistroStore.watch(windowsHostId))
    const scanningServerId = this.scanningServerId
    if (scanningServerId) stops.push(forwardedHostsStore.watch(scanningServerId))
    if (this.lastScanAt === null) void this.scan()
    return () => stops.forEach((stop) => stop())
  }

  private async readSshConfig(): Promise<void> {
    const scanningServerId = this.scanningServerId
    const principal = scanningServerId ? hosts.get(scanningServerId).me.principal : undefined
    if (!scanningServerId || (principal !== undefined && principal !== 'local-owner' && principal !== 'remote-owner')) {
      this.sshConfig = []
      return
    }
    this.#isReadingSshConfig = true
    try {
      this.sshConfig = await serverConnections.apiFor(scanningServerId).hostsListSshConfigHosts()
    } catch {
      this.sshConfig = []
    } finally {
      this.#isReadingSshConfig = false
    }
  }
}

export const discoverStore = new DiscoverStore()
