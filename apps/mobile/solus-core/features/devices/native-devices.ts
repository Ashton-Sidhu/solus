import type { HostApi } from '@solus/client-core/host-api'
import type { DeviceState, DeviceHostConfig, DeviceConfigureRequest, DevicePlatform, DeviceTarget, DeviceSummary } from '@solus/contracts/device-types'
import type { HostConnection } from '../hosts/host-connections'
import { Listeners } from '../../lib/listeners'

interface DeviceWatch {
  connection: HostConnection
  stop: () => void
  epoch: number
  loading?: symbol
}

export class NativeDevices {
  readonly changes = new Listeners()
  private readonly states = new Map<string, DeviceState>()
  private readonly grants = new Map<string, number>()
  private readonly lapsed = new Map<string, number>()
  private readonly expiries = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly errors = new Map<string, string>()
  private readonly watches = new Map<string, DeviceWatch>()
  constructor(private readonly connectionFor: (hostId: string) => HostConnection | null) {}
  stateOf = (hostId: string) => this.states.get(hostId)
  errorOf = (hostId: string) => this.errors.get(hostId)

  private connection(hostId: string) {
    const connection = this.connectionFor(hostId)
    if (!connection) throw new Error('This host is not connected.')
    if (this.watches.get(hostId)?.connection !== connection) {
      this.forgetHost(hostId)
      const watch: DeviceWatch = { connection, stop: () => {}, epoch: 0 }
      const stopEvent = connection.events.subscribe('device.stateChanged', ({ state }) => this.adopt(hostId, state))
      const stopReset = connection.onReset(() => { watch.epoch++; delete watch.loading; this.states.delete(hostId); this.changes.notify() })
      const stopAccepted = connection.onAccepted(() => { void this.load(hostId) })
      watch.stop = () => { stopEvent(); stopReset(); stopAccepted() }
      this.watches.set(hostId, watch)
    }
    return connection
  }
  private adopt(hostId: string, state: DeviceState) {
    if (state.revision < (this.states.get(hostId)?.revision ?? -1)) return
    this.states.set(hostId, state); this.errors.delete(hostId); this.followLeases(hostId); this.changes.notify()
  }
  private followLeases(hostId: string) {
    for (const control of this.states.get(hostId)?.controls ?? []) {
      const key = grantKey(hostId, control)
      const lease = control.lease
      const expiry = this.expiries.get(key)
      if (expiry !== undefined) clearTimeout(expiry)
      this.expiries.delete(key)
      if (!lease || lease.holder.kind !== 'user' || lease.generation !== this.grants.get(key) || this.lapsed.get(key) === lease.expiresAt) continue
      const wait = lease.expiresAt - Date.now()
      if (wait <= 0) {
        this.lapsed.set(key, lease.expiresAt)
        continue
      }
      this.expiries.set(key, setTimeout(() => {
        this.expiries.delete(key)
        this.lapsed.set(key, lease.expiresAt)
        this.changes.notify()
      }, wait))
    }
  }
  ensureLoaded(hostId: string) {
    const watch = this.watches.get(hostId)
    if (watch && watch.connection === this.connectionFor(hostId) && (watch.loading || this.states.has(hostId))) return
    if (this.connectionFor(hostId)) void this.load(hostId)
  }
  async load(hostId: string, discover = false) {
    const read = this.change(hostId, (api) => discover ? api.deviceList() : api.deviceState())
    const watch = this.watches.get(hostId)
    const request = Symbol()
    if (watch) watch.loading = request
    try { await read }
    catch (error) {
      if (this.watches.get(hostId) !== watch || (watch && watch.loading !== request)) return
      this.errors.set(hostId, error instanceof Error ? error.message : String(error))
      this.changes.notify()
    } finally {
      if (watch?.loading === request) delete watch.loading
    }
  }
  async change(hostId: string, command: (api: HostApi) => Promise<DeviceState>) {
    const connection = this.connection(hostId)
    const watch = this.watches.get(hostId)!
    const epoch = watch.epoch
    const state = await command(connection.api)
    if (this.connectionFor(hostId) === connection && this.watches.get(hostId) === watch && watch.epoch === epoch) this.adopt(hostId, state)
  }
  configure(hostId: string, request: DeviceConfigureRequest) { return this.change(hostId, (api) => api.deviceConfigure(request)) }
  save(hostId: string, config: DeviceHostConfig) { return this.change(hostId, (api) => api.deviceHostSave(config)) }
  remove(hostId: string, id: string) { return this.change(hostId, (api) => api.deviceHostRemove(id)) }
  test(hostId: string, config: DeviceHostConfig) { return this.connection(hostId).api.deviceHostTest(config) }
  async open(hostId: string, sessionId: string, device: DeviceSummary) {
    const preview = await this.connection(hostId).api.deviceOpen({ sessionId, deviceHostId: device.deviceHostId, deviceId: device.deviceId, platform: device.platform })
    await this.load(hostId)
    return preview
  }
  async close(hostId: string, sessionId: string, target: DeviceTarget) {
    await this.connection(hostId).api.deviceClose({ sessionId, ...target }); await this.load(hostId)
  }
  async takeControl(hostId: string, target: DeviceTarget, sessionId?: string) {
    const result = await this.connection(hostId).api.deviceControlAcquire({ ...target, sessionId })
    this.grants.set(grantKey(hostId, target), result.lease.generation)
    this.followLeases(hostId)
    await this.load(hostId)
  }
  holdsControl(hostId: string, target: DeviceTarget): boolean {
    const lease = this.states.get(hostId)?.controls.find((control) => control.deviceHostId === target.deviceHostId && control.deviceId === target.deviceId)?.lease
    const key = grantKey(hostId, target)
    return !!lease && lease.holder.kind === 'user' && lease.generation === this.grants.get(key) && this.lapsed.get(key) !== lease.expiresAt
  }
  async release(hostId: string, target: DeviceTarget) {
    this.grants.delete(grantKey(hostId, target))
    this.followLeases(hostId)
    await this.connection(hostId).api.deviceControlRelease(target); await this.load(hostId)
  }
  async resume(hostId: string, target: DeviceTarget) {
    await this.connection(hostId).api.deviceControlResume(target); await this.load(hostId)
  }
  httpBaseOf(hostId: string): string {
    return this.connection(hostId).transport.serverUrl.replace(/^ws/, 'http')
  }
  async streamUrl(hostId: string, target: DeviceTarget) {
    const stream = await this.connection(hostId).api.deviceStreamUrl(target)
    return new URL(stream.path, this.httpBaseOf(hostId)).toString()
  }
  async screenshotUrl(hostId: string, target: DeviceTarget): Promise<string> {
    const connection = this.connection(hostId)
    const shot = await connection.api.deviceScreenshot(target)
    const asset = await connection.api.assetCreateUrl(undefined, { assetId: shot.assetId, name: 'device.png' })
    return new URL(asset.relativeUrl, this.httpBaseOf(hostId)).toString()
  }
  async shutdown(hostId: string, target: DeviceTarget & { platform: DevicePlatform }) {
    await this.connection(hostId).api.deviceShutdown(target); await this.load(hostId)
  }
  retryHost(hostId: string, deviceHostId: string) { return this.change(hostId, (api) => api.deviceHostRetry(deviceHostId)) }
  forgetHost(hostId: string) {
    this.watches.get(hostId)?.stop(); this.watches.delete(hostId)
    for (const [key, expiry] of this.expiries) {
      if (!key.startsWith(`${hostId}/`)) continue
      clearTimeout(expiry)
      this.expiries.delete(key)
    }
    this.states.delete(hostId); this.errors.delete(hostId); this.changes.notify()
  }
}

const grantKey = (hostId: string, target: DeviceTarget) => `${hostId}/${target.deviceHostId}/${target.deviceId}`
