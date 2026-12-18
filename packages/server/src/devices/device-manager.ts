import { randomUUID } from 'node:crypto'
import {
  LOCAL_DEVICE_HOST_ID,
  type DeviceConfigureRequest,
  type CloudDeviceHostConfig,
  type DeviceHostConfig,
  DEVICE_SECRET_SAVED,
  type DeviceControlHolder,
  type DeviceControlResult,
  type DeviceHostStatusEntry,
  type DeviceHostSummary,
  type DeviceOpenRequest,
  type DevicePlatform,
  type DevicePreview,
  type DeviceScreenshotResult,
  type DeviceSettingsState,
  type DeviceState,
  type DeviceSummary,
  type SshDeviceHostConfig,
  type DeviceBooting,
  type DeviceAction,
  type DeviceDetail,
  type DeviceBuild,
  type DeviceRun,
  deviceBuildFits,
} from '@solus/contracts/device-types'
import { createLogger } from '../logger'
import { DeviceControl, type DeviceControlTarget } from './device-control'
import { DeviceDomainError, deviceErrorDetail } from './device-errors'
import type { AgentDeviceEndpoint, DeviceHost, DeviceHostAgentReady, DeviceHostReady } from './device-host'
import { DeviceHubClient, parseSimctlDevices, pngDimensions } from './device-hub-client'
import { discoverPhysicalDevices, pairPhysicalDevice } from './device-physical'
import { installBuild, type DeviceBuildStore, type StoredDeviceBuild } from './device-builds'
import type { DeviceSettingsStore } from './device-settings-store'
import type { DeviceToolName } from './device-toolchain'
import { readDeviceDetail, runDeviceAction } from './device-actions'

const log = createLogger('devices', 'device-manager.ts')

export interface DeviceReadiness extends DeviceHostReady {
  deviceHostId: string
}

export interface DeviceManagerDeps {
  settings: DeviceSettingsStore
  localHost: DeviceHost
  makeSshHost?: ((config: SshDeviceHostConfig) => DeviceHost) | undefined
  isLocalSshTarget?: ((config: SshDeviceHostConfig) => Promise<boolean>) | undefined
  makeCloudHost?: (config: CloudDeviceHostConfig) => DeviceHost
  hub?: DeviceHubClient
  publish: (state: DeviceState) => void
  surfaceRequested: (payload: { sessionId: string; devicePreviewId: string; openedBy: 'user' | 'agent' }) => void
  storeImage: (bytes: Buffer) => Promise<{ assetId: string }>
  builds?: DeviceBuildStore
  runs?: () => DeviceRun[]
  revokeAgentBindings?: (predicate: (binding: { sessionId: string; deviceHostId: string; deviceId: string }) => boolean) => void
  now?: () => number
}

interface HostEntry {
  host: DeviceHost
  listing?: Promise<void>
  config?: DeviceHostConfig
}

function statusEntry(deviceHostId: string, status: DeviceHostStatusEntry['status'], detail: string | undefined): DeviceHostStatusEntry {
  const entry: DeviceHostStatusEntry = { deviceHostId, status }
  if (detail) entry.detail = detail
  return entry
}

export class DeviceManager {
  readonly control: DeviceControl
  private readonly hosts = new Map<string, HostEntry>()
  private readonly hub: DeviceHubClient
  private readonly now: () => number
  private revision = 0
  private cloudRefreshTimer: ReturnType<typeof setInterval> | null = null
  private refreshingCloud = false
  private hostSummaries = new Map<string, DeviceHostSummary>()
  private readonly agentEndpoints = new Map<string, AgentDeviceEndpoint>()
  private hostStatuses = new Map<string, DeviceHostStatusEntry>()
  private devices: DeviceSummary[] = []
  private previews: DevicePreview[] = []
  private booting: DeviceBooting[] = []
  private lifecycle: Promise<void> = Promise.resolve()

  constructor(private readonly deps: DeviceManagerDeps) {
    this.hub = deps.hub ?? new DeviceHubClient()
    this.now = deps.now ?? Date.now
    this.control = new DeviceControl(() => this.publish(), this.now)
    this.hosts.set(LOCAL_DEVICE_HOST_ID, { host: deps.localHost })
    if (!this.settings().enabled) this.hostStatuses.set(LOCAL_DEVICE_HOST_ID, { deviceHostId: LOCAL_DEVICE_HOST_ID, status: 'disabled' })
  }

  async start(): Promise<void> {
    await this.reconcileSshHosts(this.settings().sshHosts)
    await this.reconcileCloudHosts()
    for (const [id, entry] of this.hosts) {
      try { await entry.host.recover?.() } catch (error) { this.setHostStatus(id, 'failed', deviceErrorDetail(error)) }
    }
    await this.refreshSummaries()
  }

  settings(): DeviceSettingsState {
    return this.deps.settings.get()
  }

  state(): DeviceState {
    const { sshHosts: _sshHosts, cloudHosts: _cloudHosts, ...settings } = this.settings()
    return {
      revision: this.revision,
      settings,
      hosts: [...this.hosts.keys()].flatMap((id) => {
        const summary = this.hostSummaries.get(id)
        return summary ? [structuredClone(summary)] : []
      }),
      hostStatuses: [...this.hostStatuses.values()].map((entry) => ({ ...entry })),
      devices: this.devices.map((device) => ({ ...device })),
      previews: this.previews.map((preview) => ({ ...preview })),
      booting: this.booting.map((entry) => ({ ...entry })),
      controls: this.control.states(),
      builds: this.deps.builds?.list() ?? [],
      runs: this.deps.runs?.() ?? [],
    }
  }

  private publishQueued = false

  changed(): void {
    this.publish()
  }

  private publish(): void {
    this.revision++
    this.watchCloudPreviews()
    if (this.publishQueued) return
    this.publishQueued = true
    queueMicrotask(() => {
      this.publishQueued = false
      this.deps.publish(this.state())
    })
  }

  private watchCloudPreviews(): void {
    const hasCloud = this.settings().enabled && this.previews.some((preview) => {
      const kind = this.hosts.get(preview.deviceHostId)?.host.kind
      return kind === 'simlock'
    })
    if (!hasCloud) { if (this.cloudRefreshTimer) clearInterval(this.cloudRefreshTimer); this.cloudRefreshTimer = null; return }
    if (this.cloudRefreshTimer) return
    this.cloudRefreshTimer = setInterval(() => {
      if (this.refreshingCloud) return
      this.refreshingCloud = true
      const ids = new Set(this.previews.map((preview) => preview.deviceHostId))
      void Promise.all([...ids].map(async (id) => {
        const entry = this.hosts.get(id)
        const ready = this.currentReadiness(id)
        if (!ready?.devices || !entry) return
        try { await this.refreshHost(ready) }
        catch { if (this.hosts.get(id) === entry) this.setHostStatus(id, 'failed', 'Cannot refresh cloud device status. Check the connection.') }
      })).finally(() => { this.refreshingCloud = false })
    }, 15_000)
    this.cloudRefreshTimer.unref?.()
  }

  private serially<T>(work: () => Promise<T>): Promise<T> {
    const run = this.lifecycle.then(work, work)
    this.lifecycle = run.then(() => {}, () => {})
    return run
  }

  private entry(deviceHostId: string): HostEntry {
    const entry = this.hosts.get(deviceHostId)
    if (!entry) throw new DeviceDomainError('host_unavailable', `Device host ${deviceHostId} is not configured.`)
    return entry
  }

  private setHostStatus(deviceHostId: string, status: DeviceHostStatusEntry['status'], detail?: string): void {
    if (!this.hosts.has(deviceHostId)) return
    this.hostStatuses.set(deviceHostId, statusEntry(deviceHostId, status, detail))
    this.publish()
  }

  private requireEnabled(): void {
    if (!this.settings().enabled) {
      throw new DeviceDomainError('feature_disabled', 'Device support is off. Turn it on in Devices setup before installing or starting device tools.')
    }
  }

  private async refreshSummaries(): Promise<void> {
    for (const [id, entry] of this.hosts) {
      try {
        const summary = await entry.host.summary()
        if (this.hosts.get(id) === entry) this.hostSummaries.set(id, summary)
      } catch (error) {
        log.warn('device_host_summary_failed', { deviceHostId: id, error: deviceErrorDetail(error) })
      }
    }
    this.publish()
  }

  async readiness(deviceHostId = LOCAL_DEVICE_HOST_ID): Promise<DeviceReadiness> {
    this.requireEnabled()
    const entry = this.entry(deviceHostId)
    let ready: DeviceHostReady
    try {
      ready = await entry.host.ensureReady((phase, detail) => {
        if (this.hosts.get(deviceHostId) === entry) this.setHostStatus(deviceHostId, phase, detail)
      })
    } catch (error) {
      const detail = deviceErrorDetail(error)
      if (this.hosts.get(deviceHostId) === entry) this.setHostStatus(deviceHostId, 'failed', detail)
      throw new DeviceDomainError('host_unavailable', detail, error)
    }
    if (this.hosts.get(deviceHostId) !== entry) {
      throw new DeviceDomainError('host_unavailable', 'The device host configuration changed. Retry the operation.')
    }
    if (!this.settings().enabled) throw new DeviceDomainError('feature_disabled', 'Device support was turned off.')
    if (this.hostStatuses.get(deviceHostId)?.status !== 'ready') this.setHostStatus(deviceHostId, 'ready')
    return { deviceHostId, ...ready }
  }

  async agentReadiness(deviceHostId = LOCAL_DEVICE_HOST_ID): Promise<DeviceHostAgentReady & { deviceHostId: string }> {
    const settings = this.settings()
    this.requireEnabled()
    if (!settings.agentAccessEnabled) {
      throw new DeviceDomainError('feature_disabled', 'Agent device access is off. The user can turn it on in Devices setup.')
    }
    const entry = this.entry(deviceHostId)
    try {
      const ready = await entry.host.ensureAgentReady((phase, detail) => {
        if (this.hosts.get(deviceHostId) === entry) this.setHostStatus(deviceHostId, phase, detail)
      })
      if (this.hosts.get(deviceHostId) !== entry) throw new DeviceDomainError('host_unavailable', 'The device host configuration changed. Retry the operation.')
      if (!this.settings().agentAccessEnabled) throw new DeviceDomainError('feature_disabled', 'Agent device access was turned off.')
      if (ready.agentDevice) this.agentEndpoints.set(deviceHostId, ready.agentDevice)
      this.setHostStatus(deviceHostId, 'ready')
      return { deviceHostId, ...ready }
    } catch (error) {
      if (error instanceof DeviceDomainError) throw error
      const detail = deviceErrorDetail(error)
      if (this.hosts.get(deviceHostId) === entry) this.setHostStatus(deviceHostId, 'failed', detail)
      throw new DeviceDomainError('host_unavailable', detail, error)
    }
  }

  agentEndpoint(deviceHostId: string, deviceId?: string): AgentDeviceEndpoint | null {
    if (!this.settings().enabled || !this.settings().agentAccessEnabled) return null
    const ready = this.hosts.get(deviceHostId)?.host.current()
    return deviceId && ready?.devices ? ready.devices.agentEndpoint(deviceId) : this.agentEndpoints.get(deviceHostId) ?? null
  }

  currentReadiness(deviceHostId: string): DeviceReadiness | null {
    const ready = this.hosts.get(deviceHostId)?.host.current()
    return ready ? { deviceHostId, ...ready } : null
  }

  private async refreshCloudHost(ready: DeviceReadiness, entry: HostEntry | undefined): Promise<DeviceSummary[]> {
    const devices = await ready.devices!.list()
    if (!this.settings().enabled || !entry || this.hosts.get(ready.deviceHostId) !== entry) return this.devices
    const gone = (target: DeviceControlTarget) => target.deviceHostId === ready.deviceHostId && !devices.some((device) => device.deviceId === target.deviceId)
    this.previews = this.previews.filter((preview) => !gone(preview))
    this.control.forget(gone)
    this.deps.revokeAgentBindings?.(gone)
    this.devices = [...this.devices.filter((device) => device.deviceHostId !== ready.deviceHostId), ...devices]
    this.hostStatuses.set(ready.deviceHostId, statusEntry(ready.deviceHostId, 'ready', undefined))
    this.publish()
    return this.devices
  }

  private async confirmDevice(deviceHostId: string, deviceId: string, listing: ReturnType<DeviceHubClient['listDevices']>, unavailable: DevicePlatform[]): Promise<boolean> {
    const known = this.findDevice(deviceHostId, deviceId)
    if (!known || known.physical || unavailable.includes(known.platform)) return false
    const { devices } = await listing
    const current = devices.find((device) => device.deviceId === deviceId && device.platform === known.platform)
    return !!current && !current.physical && current.booted === known.booted && current.name === known.name && current.version === known.version
      && this.findDevice(deviceHostId, deviceId) === known
  }

  private async refreshHost(ready: DeviceReadiness, openingDeviceId?: string): Promise<DeviceSummary[]> {
    const entry = this.hosts.get(ready.deviceHostId)
    if (ready.devices) return this.refreshCloudHost(ready, entry)
    if (!entry) return this.devices
    const iosAvailable = (await entry.host.platformAvailability('ios')).available
    const androidAvailable = (await entry.host.platformAvailability('android')).available
    const androidEmulatorsAvailable = androidAvailable && entry.host.androidEmulatorsAvailable?.() !== false
    const unavailable: DevicePlatform[] = []
    if (!iosAvailable) unavailable.push('ios')
    if (!androidEmulatorsAvailable) unavailable.push('android')
    const listing = this.hub.listDevices(ready.hubOrigin, ready.deviceHostId, unavailable)
    if (openingDeviceId && await this.confirmDevice(ready.deviceHostId, openingDeviceId, listing, unavailable)) return this.devices
    const [{ devices: hubDevices, detail }, simulators, avds, { devices: physical, androidDiscoveryFailed }] = await Promise.all([
      listing,
      iosAvailable ? ready.run('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], { timeoutMs: 15_000 }) : null,
      androidEmulatorsAvailable ? ready.run('emulator', ['-list-avds'], { timeoutMs: 15_000 }) : null,
      discoverPhysicalDevices(ready.run, ready.deviceHostId, { ios: iosAvailable, android: androidAvailable }),
    ])
    const devices = this.mergeDevices(ready.deviceHostId, androidEmulatorsAvailable, hubDevices, physical,
      simulators?.code === 0 ? simulators.stdout : undefined, avds?.code === 0 ? avds.stdout : undefined)
    if (!this.settings().enabled || this.hosts.get(ready.deviceHostId) !== entry) return this.devices
    this.devices = [...this.devices.filter((device) => device.deviceHostId !== ready.deviceHostId), ...devices]
    const discoveryDetail = [detail, androidDiscoveryFailed ? 'Could not list connected Android devices with adb.' : undefined].filter(Boolean).join('\n')
    this.hostStatuses.set(ready.deviceHostId, statusEntry(ready.deviceHostId, 'ready', discoveryDetail || undefined))
    this.publish()
    return this.devices
  }

  private mergeDevices(deviceHostId: string, androidEmulatorsAvailable: boolean, hubDevices: DeviceSummary[], physical: DeviceSummary[],
    simulators: string | undefined, avds: string | undefined): DeviceSummary[] {
    const devices = androidEmulatorsAvailable ? hubDevices : hubDevices.filter((device) => device.platform !== 'android')
    if (simulators !== undefined) {
      for (const simulator of parseSimctlDevices(simulators, deviceHostId)) {
        if (!devices.some((device) => device.platform === 'ios' && device.deviceId === simulator.deviceId)) devices.push(simulator)
      }
    }
    if (avds !== undefined) this.addUnbootedAndroidDevices(deviceHostId, devices, avds)
    for (let index = devices.length - 1; index >= 0; index--) {
      if (devices[index]!.physical || physical.some((device) => device.deviceId === devices[index]!.deviceId)) devices.splice(index, 1)
    }
    devices.push(...physical)
    return devices
  }

  private addUnbootedAndroidDevices(deviceHostId: string, devices: DeviceSummary[], stdout: string): void {
    for (const name of stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 100)) {
      if (!devices.some((device) => device.platform === 'android' && device.name === name)) {
        devices.push({ deviceHostId, deviceId: name, name, platform: 'android', version: 'Android', booted: false, physical: false })
      }
    }
  }

  async list(refreshHostId?: string): Promise<DeviceState> {
    if (!this.settings().enabled) return this.state()
    await Promise.all([...this.hosts].map(([deviceHostId, entry]) => {
      if (refreshHostId && deviceHostId !== refreshHostId) return
      entry.listing ??= this.listHost(deviceHostId, entry).finally(() => { delete entry.listing })
      return entry.listing
    }))
    return this.state()
  }

  private async listHost(deviceHostId: string, entry: HostEntry): Promise<void> {
    try {
      const summary = await entry.host.summary()
      if (this.hosts.get(deviceHostId) !== entry || !this.settings().enabled) return
      this.hostSummaries.set(deviceHostId, summary)
      if (summary.kind === 'local' && !summary.platforms.some((platform) => platform.available)) {
        this.setHostStatus(deviceHostId, 'idle', 'No device platform is available on this host.')
        return
      }
      await this.refreshHost(await this.readiness(deviceHostId))
    } catch (error) {
      if (this.hosts.get(deviceHostId) === entry && this.settings().enabled) this.setHostStatus(deviceHostId, 'failed', deviceErrorDetail(error))
    }
  }

  async inspect(): Promise<DeviceState> {
    await Promise.all([...this.hosts].map(async ([id, entry]) => {
      try {
        const summary = await entry.host.summary()
        if (this.hosts.get(id) === entry) this.hostSummaries.set(id, summary)
      } catch {
        const previous = this.hostSummaries.get(id)
        if (previous && this.hosts.get(id) === entry) {
          this.hostSummaries.set(id, { ...previous, toolInspectionError: 'Cannot check versions. Reconnect the host and check again. Installed tools have not been changed.' })
        }
      }
    }))
    this.publish()
    return this.state()
  }

  async retryHost(deviceHostId: string): Promise<DeviceState> {
    this.entry(deviceHostId)
    if (!this.settings().enabled) return this.state()
    try {
      const ready = this.settings().agentAccessEnabled
        ? await this.agentReadiness(deviceHostId).catch(() => this.readiness(deviceHostId))
        : await this.readiness(deviceHostId)
      await this.refreshHost(ready)
    } catch (error) {
      this.setHostStatus(deviceHostId, 'failed', deviceErrorDetail(error))
    }
    return this.state()
  }

  async updateTool(deviceHostId: string, tool: DeviceToolName): Promise<DeviceState> {
    const entry = this.entry(deviceHostId)
    try {
      await entry.host.updateTool(tool)
    } catch (error) {
      throw new DeviceDomainError('command_failed', deviceErrorDetail(error), error)
    }
    return this.inspect()
  }

  async configure(request: DeviceConfigureRequest): Promise<DeviceState> {
    let agentTurnedOn = false
    const cleanupFailures: string[] = []
    await this.serially(async () => {
      const before = this.settings()
      const next = await this.deps.settings.update(settingsPatch(request))
      agentTurnedOn = next.enabled && next.agentAccessEnabled
        && (request.agentAccessEnabled === true || (next.enabled && !before.enabled))
      if (!next.enabled && (before.enabled || request.enabled === false)) {
        for (const [id, entry] of this.hosts) {
          const { host, config } = entry
          this.hosts.set(id, config ? { host, config } : { host })
          await host.stop().catch(() => { if (host.kind === 'simlock') cleanupFailures.push(host.deviceHostId) })
        }
        this.agentEndpoints.clear()
        this.deps.revokeAgentBindings?.(() => true)
        this.control.forget(() => true)
        this.devices = []
        this.previews = []
        this.booting = []
      } else if (next.enabled && !next.agentAccessEnabled && before.agentAccessEnabled) {
        this.agentEndpoints.clear()
        this.deps.revokeAgentBindings?.(() => true)
        for (const { host } of this.hosts.values()) await host.stopAgent().catch(() => {})
      }
      this.hostStatuses.clear()
      if (!next.enabled) for (const id of this.hosts.keys()) this.hostStatuses.set(id, { deviceHostId: id, status: 'disabled' })
      this.publish()
    })
    if (cleanupFailures.length) throw new DeviceDomainError('request_failed', `Device support is off, but cleanup could not be confirmed for ${cleanupFailures.join(', ')}. Keep these sources configured, check their service, and retry.`)
    if (agentTurnedOn && this.settings().enabled && this.settings().agentAccessEnabled) {
      await this.agentReadiness().catch((error) => log.warn('device_agent_start_failed', { error: deviceErrorDetail(error) }))
    }
    return this.settings().enabled ? this.list() : this.state()
  }


  async saveSshHosts(hosts: SshDeviceHostConfig[]): Promise<DeviceState> {
    if (hosts.some((host) => this.settings().cloudHosts?.some((cloud) => cloud.id === host.id))) throw new Error('This device host id is already used by a cloud source.')
    await this.serially(async () => {
      await this.deps.settings.update({ sshHosts: hosts })
      await this.reconcileSshHosts(hosts)
    })
    await this.refreshSummaries()
    return this.state()
  }

  private async reconcileSshHosts(configs: SshDeviceHostConfig[]): Promise<void> {
    const wanted = new Map<string, SshDeviceHostConfig>()
    for (const config of configs) {
      if (this.deps.isLocalSshTarget && (await this.deps.isLocalSshTarget(config).catch(() => false))) {
        log.info('device_ssh_host_is_local', { deviceHostId: config.id })
        continue
      }
      wanted.set(config.id, config)
    }
    for (const [id, entry] of this.hosts) {
      if (entry.host.kind !== 'ssh') continue
      const config = wanted.get(id)
      if (config && entry.config && JSON.stringify(config) === JSON.stringify(entry.config)) continue
      this.removeHost(id, entry)
      await entry.host.stop().catch((error) => log.warn('device_ssh_host_stop_failed', { deviceHostId: id, error: deviceErrorDetail(error) }))
    }
    if (!this.deps.makeSshHost) return
    for (const [id, config] of wanted) {
      if (this.hosts.has(id)) continue
      this.hosts.set(id, { host: this.deps.makeSshHost(config), config })
      this.hostStatuses.set(id, { deviceHostId: id, status: this.settings().enabled ? 'idle' : 'disabled' })
    }
    this.publish()
  }

  async saveCloudHost(config: CloudDeviceHostConfig): Promise<DeviceState> {
    await this.serially(async () => {
      const hosts = this.settings().cloudHosts ?? []
      const previous = hosts.find((host) => host.id === config.id)
      const next = { ...config }
      if (next.kind === 'simlock' && next.agentToken === DEVICE_SECRET_SAVED) {
        if (previous?.kind !== 'simlock' || previous.gatewayUrl !== next.gatewayUrl) throw new Error('Enter a token for the changed Simlock gateway.')
        next.agentToken = previous.agentToken
      }
      if (this.settings().sshHosts.some((host) => host.id === next.id)) throw new Error('This device host id is already used by an SSH host.')
      if (!previous && hosts.length >= 16) throw new Error('A host can have up to 16 cloud device sources.')
      const existing = this.hosts.get(next.id)
      if (existing && JSON.stringify(existing.config) !== JSON.stringify(next)) {
        await existing.host.stop()
        this.removeHost(next.id, existing)
      }
      await this.deps.settings.update({ cloudHosts: [...hosts.filter((host) => host.id !== next.id), next] })
      await this.reconcileCloudHosts()
    })
    await this.refreshSummaries()
    return this.state()
  }

  async removeCloudHost(deviceHostId: string): Promise<DeviceState> {
    await this.serially(async () => {
      const existing = this.hosts.get(deviceHostId)
      if (existing) { await existing.host.stop(); this.removeHost(deviceHostId, existing) }
      await this.deps.settings.update({ cloudHosts: (this.settings().cloudHosts ?? []).filter((host) => host.id !== deviceHostId) })
      await this.reconcileCloudHosts()
    })
    await this.refreshSummaries()
    return this.state()
  }

  private async reconcileCloudHosts(): Promise<void> {
    const wanted = new Map((this.settings().cloudHosts ?? []).map((config) => [config.id, config]))
    for (const [id, entry] of this.hosts) {
      if (entry.host.kind !== 'simlock') continue
      if (JSON.stringify(wanted.get(id)) === JSON.stringify(entry.config)) continue
      await entry.host.stop()
      this.removeHost(id, entry)
    }
    for (const [id, config] of wanted) {
      if (this.hosts.has(id) || !this.deps.makeCloudHost) continue
      this.hosts.set(id, { host: this.deps.makeCloudHost(config), config })
      this.hostStatuses.set(id, { deviceHostId: id, status: this.settings().enabled ? 'idle' : 'disabled' })
    }
    this.publish()
  }

  private removeHost(deviceHostId: string, entry: HostEntry): void {
    if (this.hosts.get(deviceHostId) !== entry) return
    this.hosts.delete(deviceHostId)
    this.hostSummaries.delete(deviceHostId)
    this.hostStatuses.delete(deviceHostId)
    this.devices = this.devices.filter((device) => device.deviceHostId !== deviceHostId)
    this.previews = this.previews.filter((preview) => preview.deviceHostId !== deviceHostId)
    this.booting = this.booting.filter((entry) => entry.deviceHostId !== deviceHostId)
    this.agentEndpoints.delete(deviceHostId)
    this.deps.revokeAgentBindings?.((binding) => binding.deviceHostId === deviceHostId)
    this.control.forget((target) => target.deviceHostId === deviceHostId)
  }


  findDevice(deviceHostId: string, deviceId: string): DeviceSummary | undefined {
    return this.devices.find((device) => device.deviceHostId === deviceHostId && device.deviceId === deviceId)
  }

  async resolveDevice(deviceHostId: string, deviceId: string): Promise<{ ready: DeviceReadiness; device: DeviceSummary }> {
    const ready = await this.readiness(deviceHostId)
    const device = this.findDevice(deviceHostId, deviceId)
      ?? (await this.refreshHost(ready)).find((candidate) => candidate.deviceHostId === deviceHostId && candidate.deviceId === deviceId)
    if (!device) throw new DeviceDomainError('device_not_found', `Device ${deviceId} was not found on host ${deviceHostId}.`)
    return { ready, device }
  }

  async bootForRun(target: DeviceControlTarget, holder: DeviceControlHolder): Promise<DeviceSummary> {
    this.control.authorize(target, holder)
    const { ready, device } = await this.resolveDevice(target.deviceHostId, target.deviceId)
    if (device.physical || device.booted) return device
    if (device.platform === 'android' && !ready.devices) await this.requireAndroidEmulators(target.deviceHostId)
    const result = ready.devices ? { ok: true as const, deviceId: await ready.devices.boot(device) } : await this.hub.boot(ready.hubOrigin, device)
    if (!result.ok) throw new DeviceDomainError('boot_failed', `${device.name} did not start (${result.reason}).`)
    await this.refreshHost(ready)
    return this.findDevice(target.deviceHostId, result.deviceId)
      ?? this.devices.find((candidate) => candidate.deviceHostId === target.deviceHostId && candidate.platform === device.platform && candidate.name === device.name && candidate.booted)
      ?? device
  }

  async open(request: DeviceOpenRequest & { deviceHostId: string }, openedBy: 'user' | 'agent'): Promise<DevicePreview> {
    const entry = this.entry(request.deviceHostId)
    const availability = await entry.host.platformAvailability(request.platform)
    if (!availability.available) {
      throw new DeviceDomainError('platform_unavailable', availability.reason ?? `${request.platform} devices are unavailable on this host.`)
    }
    const ready = await this.readiness(request.deviceHostId)
    await this.refreshHost(ready, request.deviceId)
    this.requireEnabled()
    let device = this.findDevice(request.deviceHostId, request.deviceId)
    if (!device) throw new DeviceDomainError('device_not_found', `Device ${request.deviceId} was not found on host ${request.deviceHostId}.`)
    if (device.physical) {
      throw new DeviceDomainError('action_unsupported', `${device.name} is a connected device. Solus can install builds on it but cannot show its screen.`)
    }
    if (!device.booted && request.boot !== false) {
      const booting: DeviceBooting = { deviceHostId: device.deviceHostId, deviceId: device.deviceId, sessionId: request.sessionId }
      this.booting = [...this.booting.filter((item) => item.deviceHostId !== booting.deviceHostId || item.deviceId !== booting.deviceId), booting]
      this.publish()
      let result: Awaited<ReturnType<DeviceHubClient['boot']>>
      try {
        result = ready.devices ? { ok: true, deviceId: await ready.devices.boot(device) } : await this.hub.boot(ready.hubOrigin, device)
      } finally {
        this.booting = this.booting.filter((item) => item !== booting)
        this.publish()
      }
      if (!result.ok) {
        const explanation = {
          disk_space: 'There is not enough free disk space on the device host.',
          timeout: 'The device did not become ready in time. Try again.',
          launch_failed: 'The simulator or emulator could not start. Check its configuration on the device host.',
        }[result.reason]
        throw new DeviceDomainError('boot_failed', `${device.name} failed to boot: ${explanation}`)
      }
      await this.refreshHost(ready)
      device = this.findDevice(request.deviceHostId, result.deviceId)
        ?? this.devices.find((candidate) => candidate.deviceHostId === request.deviceHostId && candidate.platform === 'android' && candidate.name === device!.name && candidate.booted)
        ?? device
    } else if (!ready.devices && device.platform === 'ios' && device.booted) {
      await this.hub.attachIos(ready.hubOrigin, device.deviceId)
    }
    if (this.hosts.get(request.deviceHostId) !== entry) {
      throw new DeviceDomainError('host_unavailable', 'The device host configuration changed. Retry the operation.')
    }
    return this.serially(async () => {
      if (!this.settings().enabled) throw new DeviceDomainError('feature_disabled', 'Device support was turned off while the device was opening.')
      const opened = device!
      const existing = this.previews.find((preview) => preview.sessionId === request.sessionId
        && preview.deviceHostId === opened.deviceHostId
        && (preview.deviceId === opened.deviceId || preview.deviceId === request.deviceId))
      const preview: DevicePreview = existing
        ? { ...existing, deviceId: opened.deviceId }
        : {
          devicePreviewId: `devp_${randomUUID()}`,
          sessionId: request.sessionId,
          deviceHostId: opened.deviceHostId,
          deviceId: opened.deviceId,
          platform: opened.platform,
          openedAt: this.now(),
          openedBy,
        }
      this.previews = [...this.previews.filter((item) => item !== existing), preview]
      this.publish()
      this.deps.surfaceRequested({ sessionId: preview.sessionId, devicePreviewId: preview.devicePreviewId, openedBy })
      return preview
    })
  }

  previewsForSession(sessionId: string): DevicePreview[] {
    return this.previews.filter((preview) => preview.sessionId === sessionId).map((preview) => ({ ...preview }))
  }

  async close(request: { sessionId: string; deviceHostId?: string | undefined; deviceId?: string | undefined }): Promise<DevicePreview[]> {
    const closing = this.previews.filter((preview) => preview.sessionId === request.sessionId
      && (request.deviceHostId === undefined || preview.deviceHostId === request.deviceHostId)
      && (request.deviceId === undefined || preview.deviceId === request.deviceId))
    if (closing.length === 0) return []
    this.previews = this.previews.filter((preview) => !closing.includes(preview))
    for (const preview of closing) {
      this.control.dropAgent(request.sessionId, preview)
      this.deps.revokeAgentBindings?.((binding) => binding.sessionId === request.sessionId
        && binding.deviceHostId === preview.deviceHostId && binding.deviceId === preview.deviceId)
    }
    this.publish()
    for (const preview of closing) {
      if (!this.previews.some((other) => other.deviceHostId === preview.deviceHostId && other.deviceId === preview.deviceId)
        && this.hosts.get(preview.deviceHostId)?.host.current()?.devices) await this.shutdown(preview)
    }
    return closing
  }

  async shutdown(target: { deviceHostId: string; deviceId: string; platform: DevicePlatform }): Promise<void> {
    const ready = await this.readiness(target.deviceHostId)
    if (target.platform === 'android' && !ready.devices) await this.requireAndroidEmulators(target.deviceHostId)
    let accepted = false
    try {
      if (ready.devices) { await ready.devices.shutdown(target.deviceId); accepted = true }
      else accepted = await this.hub.shutdown(ready.hubOrigin, target.platform, target.deviceId)
    } catch (error) {
      const devices = await this.refreshHost(ready).catch(() => this.devices)
      const known = devices.find((device) => device.deviceHostId === target.deviceHostId && device.deviceId === target.deviceId)
      if (known?.booted !== false) throw error
      accepted = true
    }
    if (!accepted) throw new DeviceDomainError('command_failed', 'The device host refused to shut the device down.')
    const sameDevice = (item: { deviceHostId: string; deviceId: string }) => item.deviceHostId === target.deviceHostId && item.deviceId === target.deviceId
    this.devices = this.devices.map((device) => (sameDevice(device) ? { ...device, booted: false } : device))
    this.previews = this.previews.filter((preview) => !sameDevice(preview))
    this.deps.revokeAgentBindings?.(sameDevice)
    this.control.forget(sameDevice)
    this.publish()
    await this.refreshHost(ready).catch((error) => log.warn('device_refresh_after_shutdown_failed', { error: deviceErrorDetail(error) }))
  }

  private async requireAndroidEmulators(deviceHostId: string): Promise<void> {
    const host = this.entry(deviceHostId).host
    const android = await host.platformAvailability('android')
    if (!android.available || host.androidEmulatorsAvailable?.() === false) {
      throw new DeviceDomainError('platform_unavailable', android.reason ?? 'Android emulators need Android Emulator and Android SDK Command-line Tools on the device host.')
    }
  }

  async screenshot(deviceHostId: string, deviceId: string): Promise<DeviceScreenshotResult & { png: Uint8Array }> {
    const { ready, device } = await this.resolveDevice(deviceHostId, deviceId)
    const png = ready.devices ? await ready.devices.screenshot(device) : await this.hub.screenshot(ready.hubOrigin, device.platform, device.deviceId)
    const { assetId } = await this.deps.storeImage(Buffer.from(png))
    return { device: { ...device }, assetId, ...pngDimensions(png), capturedAt: this.now(), png }
  }

  async detail(target: DeviceControlTarget): Promise<DeviceDetail> {
    const { ready, device } = await this.resolveDevice(target.deviceHostId, target.deviceId)
    if (ready.devices) throw new DeviceDomainError('action_unsupported', 'Device settings are not available for this source. Use the bound agent-device CLI.')
    const read = await readDeviceDetail(ready, device.platform, device.deviceId)
    return { deviceHostId: device.deviceHostId, deviceId: device.deviceId, ...read, readAt: this.now() }
  }

  async action(target: DeviceControlTarget, action: DeviceAction, holder: DeviceControlHolder): Promise<DeviceDetail> {
    this.control.authorize(target, holder)
    const { ready, device } = await this.resolveDevice(target.deviceHostId, target.deviceId)
    if (ready.devices) throw new DeviceDomainError('action_unsupported', 'Device tools are not available for this source. Use the bound agent-device CLI.')
    await runDeviceAction(ready, device.platform, device.deviceId, action)
    return this.detail(target)
  }


  async addBuild(path: string, sessionId: string, appId?: string): Promise<StoredDeviceBuild> {
    const build = await this.requireBuilds().add(path, sessionId, appId)
    this.publish()
    return build
  }

  async removeBuild(buildId: string): Promise<void> {
    await this.requireBuilds().remove(buildId)
    this.publish()
  }

  async pairDevice(target: DeviceControlTarget): Promise<DeviceState> {
    const { ready, device } = await this.resolveDevice(target.deviceHostId, target.deviceId)
    await pairPhysicalDevice(ready.run, device)
    log.info('device_paired', { deviceHostId: device.deviceHostId, deviceId: device.deviceId })
    await this.refreshHost(ready)
    return this.state()
  }

  async installBuild(target: DeviceControlTarget, buildId: string, holder: DeviceControlHolder, launch = true): Promise<{ build: DeviceBuild; device: DeviceSummary; launched: boolean }> {
    const builds = this.requireBuilds()
    this.control.authorize(target, holder)
    const build = builds.get(buildId)
    const { ready, device } = await this.resolveDevice(target.deviceHostId, target.deviceId)
    const fit = deviceBuildFits(build, device)
    if (!fit.fits) throw new DeviceDomainError('action_unsupported', fit.reason)
    const { launched } = await installBuild(ready.run, build, device, launch)
    const updated = await builds.noteInstall(buildId, device)
    log.info('device_build_installed', { buildId, deviceHostId: device.deviceHostId, deviceId: device.deviceId, physical: device.physical, launched })
    this.publish()
    return { build: updated, device: { ...device }, launched }
  }

  private requireBuilds(): DeviceBuildStore {
    if (!this.deps.builds) throw new DeviceDomainError('request_failed', 'App builds are not available on this host.')
    return this.deps.builds
  }


  acquireControl(target: DeviceControlTarget, holder: DeviceControlHolder & { kind: 'user' }): DeviceControlResult {
    this.requireEnabled()
    this.entry(target.deviceHostId)
    return this.control.acquireForUser(target, holder)
  }

  releaseControl(target: DeviceControlTarget, holder: DeviceControlHolder): void {
    this.control.release(target, holder)
  }

  async dispose(): Promise<void> {
    if (this.cloudRefreshTimer) clearInterval(this.cloudRefreshTimer)
    this.cloudRefreshTimer = null
    this.deps.revokeAgentBindings?.(() => true)
    for (const { host } of this.hosts.values()) await host.stop().catch(() => {})
  }
}

function settingsPatch(request: DeviceConfigureRequest): Partial<DeviceSettingsState> {
  const patch: Partial<DeviceSettingsState> = {}
  if (request.enabled !== undefined) patch.enabled = request.enabled
  if (request.agentAccessEnabled !== undefined) patch.agentAccessEnabled = request.agentAccessEnabled
  if (request.onboardingCompleted !== undefined) patch.onboardingCompleted = request.onboardingCompleted
  if (request.autoShowAgentDevices !== undefined) patch.autoShowAgentDevices = request.autoShowAgentDevices
  return patch
}
