import type { HostApi } from '@solus/client-core/host-api'
import type { AppAccess, AppAddress, ConnectionsServerInfo, PairedDevice } from '@solus/contracts/host-api'
import type { HostOrganizationsStatus } from '@solus/contracts/organization-scope'
import { Listeners } from '../../lib/listeners'
import { relativeTime } from '../../lib/time'
import type { HostConnection } from '../hosts/host-connections'


export type HostEndpoint = Awaited<ReturnType<HostApi['connectionsListEndpoints']>>[number]
export type HostDevice = Awaited<ReturnType<HostApi['connectionsListSessions']>>[number]
export type HostPairCode = Awaited<ReturnType<HostApi['connectionsGeneratePairToken']>>
export type HostAppEndpoint = Awaited<ReturnType<HostApi['connectionsAppEndpoint']>>
export type HostAppPairCode = Awaited<ReturnType<HostApi['connectionsCreateAppPairingCode']>>

export type HostAccessAction = 'remote-access' | 'trust-local-network' | 'tailscale-serve' | 'pair' | 'app-pair' | 'revoke-apps' | `revoke:${string}` | `insights:${string}`

export interface HostAccessSnapshot {
  info: ConnectionsServerInfo
  endpoints: HostEndpoint[]
  devices: HostDevice[]
  pairedDevices: PairedDevice[]
  pairedDevicesError: string | null
  organizations: HostOrganizationsStatus | null
  organizationsError: string | null
  pair: HostPairCode | null
  appEndpoint: HostAppEndpoint | null
  appEndpointError: string | null
  appPair: HostAppPairCode | null
  busy: HostAccessAction | null
}

export type AppAddressTestState =
  | { kind: 'running'; url: string }
  | { kind: 'done'; url: string; reachable: boolean; reason: string | null }
  | { kind: 'error'; url: string; message: string }

export type HostAccessState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | ({ kind: 'loaded' } & HostAccessSnapshot)
  | { kind: 'error'; message: string }

type HeldAccessState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | ({ kind: 'loaded' } & Omit<HostAccessSnapshot, 'info'>)
  | { kind: 'error'; message: string }

const IDLE = { kind: 'idle' } as const

export class HostAccess {
  readonly changes = new Listeners()
  private readonly states = new Map<string, HeldAccessState>()
  private readonly views = new Map<string, { held: HeldAccessState; info: ConnectionsServerInfo | undefined; state: HostAccessState }>()
  private readonly addressTests = new Map<string, AppAddressTestState>()
  private readonly watches = new Map<string, { connection: HostConnection; stop: () => void }>()

  constructor(private readonly connectionFor: (hostId: string) => HostConnection | null) {}

  stateOf = (hostId: string): HostAccessState => {
    const held = this.heldOf(hostId)
    if (held.kind !== 'loaded') return held
    const info = this.connectionFor(hostId)?.facts.value('serverInfo')
    const view = this.views.get(hostId)
    if (view?.held === held && view.info === info) return view.state
    const state: HostAccessState = info ? { ...held, info } : { kind: 'loading' }
    this.views.set(hostId, { held, info, state })
    return state
  }

  private heldOf(hostId: string): HeldAccessState {
    return this.states.get(hostId) ?? IDLE
  }

  addressTestOf = (hostId: string): AppAddressTestState | null => this.addressTests.get(hostId) ?? null

  async testAppAddress(hostId: string, address: Pick<AppAddress, 'source' | 'url'>): Promise<void> {
    const connection = this.connectionFor(hostId)
    const current = this.addressTests.get(hostId)
    if (current?.kind === 'running' && current.url === address.url) return
    if (!connection) {
      this.setAddressTest(hostId, { kind: 'error', url: address.url, message: 'This host cannot be reached now.' })
      return
    }
    const running: AppAddressTestState = { kind: 'running', url: address.url }
    this.setAddressTest(hostId, running)
    let answer: AppAddressTestState
    try {
      const result = await connection.api.connectionsTestAppAddress({ source: address.source })
      answer = { kind: 'done', url: address.url, reachable: result.reachable, reason: result.reason }
    } catch (error) {
      answer = { kind: 'error', url: address.url, message: error instanceof Error ? error.message : String(error) }
    }
    if (this.addressTests.get(hostId) !== running || this.connectionFor(hostId) !== connection) return
    this.setAddressTest(hostId, answer)
  }

  async refreshAppEndpoint(hostId: string): Promise<void> {
    const connection = this.connectionFor(hostId)
    if (!connection || this.heldOf(hostId).kind !== 'loaded') return
    const appEndpoint = await readAppEndpoint(connection.api)
    const latest = this.heldOf(hostId)
    if (this.connectionFor(hostId) !== connection || latest.kind !== 'loaded') return
    this.dropFinishedAddressTest(hostId)
    this.set(hostId, { ...latest, appEndpoint: appEndpoint.endpoint, appEndpointError: appEndpoint.error })
  }

  async refreshPairedDevices(hostId: string): Promise<void> {
    const connection = this.connectionFor(hostId)
    if (!connection || this.heldOf(hostId).kind !== 'loaded') return
    const paired = await readPairedDevices(connection.api)
    const latest = this.heldOf(hostId)
    if (this.connectionFor(hostId) !== connection || latest.kind !== 'loaded') return
    this.set(hostId, { ...latest, pairedDevices: paired.devices, pairedDevicesError: paired.error })
  }

  async load(hostId: string): Promise<void> {
    const connection = this.connectionFor(hostId)
    if (!connection) {
      this.set(hostId, { kind: 'error', message: 'This host cannot be reached now.' })
      return
    }
    this.watch(hostId, connection)
    const current = this.heldOf(hostId)
    if (current.kind !== 'loaded') this.set(hostId, { kind: 'loading' })
    try {
      const [, endpoints, devices, paired, organizations, appEndpoint] = await Promise.all([
        connection.facts.refresh('serverInfo').then(() => connection.facts.when('serverInfo')),
        connection.api.connectionsListEndpoints(),
        connection.api.connectionsListSessions(),
        readPairedDevices(connection.api),
        readOrganizations(connection.api),
        readAppEndpoint(connection.api),
      ])
      if (this.connectionFor(hostId) !== connection) return
      const latest = this.heldOf(hostId)
      this.dropFinishedAddressTest(hostId)
      this.set(hostId, {
        kind: 'loaded',
        endpoints,
        devices,
        pairedDevices: paired.devices,
        pairedDevicesError: paired.error,
        organizations: organizations.status,
        organizationsError: organizations.error,
        appEndpoint: appEndpoint.endpoint,
        appEndpointError: appEndpoint.error,
        pair: latest.kind === 'loaded' ? latest.pair : null,
        appPair: latest.kind === 'loaded' ? latest.appPair : null,
        busy: latest.kind === 'loaded' ? latest.busy : null,
      })
    } catch (error) {
      if (this.connectionFor(hostId) !== connection) return
      this.set(hostId, { kind: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  async setRemoteAccess(hostId: string, remoteAccess: import('@solus/contracts/host-api').RemoteAccessMode): Promise<void> {
    await this.change(hostId, 'remote-access', async (api, snapshot) => {
      const answer = await api.connectionsSetRemoteAccess({ remoteAccess })
      return { info: { ...snapshot.info, ...answer }, endpoints: await api.connectionsListEndpoints() }
    })
  }

  async setTrustLocalNetwork(hostId: string, trustLocalNetwork: boolean): Promise<void> {
    await this.change(hostId, 'trust-local-network', async (api, snapshot) => {
      const answer = await api.connectionsSetTrustLocalNetwork({ trustLocalNetwork })
      return { info: { ...snapshot.info, trustLocalNetwork: answer.trustLocalNetwork } }
    })
  }

  async setTailscaleServe(hostId: string, enabled: boolean, port: number): Promise<void> {
    await this.change(hostId, 'tailscale-serve', async (api) => {
      enabled
        ? await api.connectionsEnableTailscaleServe({ port })
        : await api.connectionsDisableTailscaleServe()
      return { info: await api.connectionsGetServerInfo() }
    })
  }

  async generatePairCode(hostId: string): Promise<void> {
    await this.change(hostId, 'pair', async (api) => ({ pair: await api.connectionsGeneratePairToken() }))
  }

  async createAppPairCode(hostId: string, access: AppAccess): Promise<void> {
    await this.change(hostId, 'app-pair', async (api) => ({ appPair: await api.connectionsCreateAppPairingCode({ access }) }))
  }

  async revokeDevice(hostId: string, deviceId: string): Promise<void> {
    await this.change(hostId, `revoke:${deviceId}`, async (api) => {
      await api.connectionsRevokeDevice({ deviceId })
      const [devices, paired] = await Promise.all([api.connectionsListSessions(), readPairedDevices(api)])
      return { devices, pairedDevices: paired.devices, pairedDevicesError: paired.error }
    })
  }

  async revokeDevices(hostId: string, deviceIds: readonly string[]): Promise<void> {
    const refusals: unknown[] = []
    await this.change(hostId, 'revoke-apps', async (api) => {
      const results = await Promise.allSettled(deviceIds.map((deviceId) => api.connectionsRevokeDevice({ deviceId })))
      for (const result of results) if (result.status === 'rejected') refusals.push(result.reason)
      const [devices, paired] = await Promise.all([api.connectionsListSessions(), readPairedDevices(api)])
      return { devices, pairedDevices: paired.devices, pairedDevicesError: paired.error }
    })
    if (refusals.length > 0) throw refusals[0]
  }

  async setInsightsOptIn(hostId: string, organizationId: string, enabled: boolean): Promise<void> {
    await this.change(hostId, `insights:${organizationId}`, async (api) => ({
      organizations: await api.hostSetInsightsOptIn(organizationId, enabled),
    }))
  }

  forgetHost(hostId: string): void {
    this.watches.get(hostId)?.stop()
    this.watches.delete(hostId)
    this.states.delete(hostId)
    this.views.delete(hostId)
    this.addressTests.delete(hostId)
    this.changes.notify()
  }

  private async change(
    hostId: string,
    action: HostAccessAction,
    run: (api: HostApi, snapshot: HostAccessSnapshot) => Promise<Partial<HostAccessSnapshot>>,
  ): Promise<void> {
    const connection = this.connectionFor(hostId)
    const current = this.stateOf(hostId)
    const held = this.heldOf(hostId)
    if (!connection || current.kind !== 'loaded' || held.kind !== 'loaded') throw new Error('This host cannot be reached now.')
    if (held.busy) return
    this.set(hostId, { ...held, busy: action })
    try {
      const { info, ...answer } = await run(connection.api, current)
      if (info) connection.facts.set('serverInfo', info)
      const latest = this.heldOf(hostId)
      if (latest.kind === 'loaded') this.set(hostId, { ...latest, ...answer, busy: null })
    } catch (error) {
      const latest = this.heldOf(hostId)
      if (latest.kind === 'loaded') this.set(hostId, { ...latest, busy: null })
      throw error
    }
  }

  private watch(hostId: string, connection: HostConnection): void {
    const existing = this.watches.get(hostId)
    if (existing?.connection === connection) return
    existing?.stop()
    const stopOrganizations = connection.events.subscribe('host.organizationsChanged', (status) => {
      const current = this.heldOf(hostId)
      if (current.kind === 'loaded') this.set(hostId, { ...current, organizations: status, organizationsError: null })
    })
    const stopServe = connection.events.subscribe('host.tailscaleServeChanged', (status) => {
      const info = connection.facts.value('serverInfo')
      if (info) connection.facts.set('serverInfo', { ...info, tailscaleServe: status })
      void this.load(hostId)
    })
    const stopConfig = connection.events.subscribe('config.changed', () => void this.refreshAppEndpoint(hostId))
    const stopInfo = connection.facts.subscribe((key) => { if (key === 'serverInfo') this.changes.notify() })
    this.watches.set(hostId, { connection, stop: () => { stopOrganizations(); stopServe(); stopConfig(); stopInfo() } })
  }

  private dropFinishedAddressTest(hostId: string): void {
    if (this.addressTests.get(hostId)?.kind !== 'running') this.addressTests.delete(hostId)
  }

  private setAddressTest(hostId: string, state: AppAddressTestState): void {
    this.addressTests.set(hostId, state)
    this.changes.notify()
  }

  private set(hostId: string, state: HeldAccessState): void {
    this.states.set(hostId, state)
    this.changes.notify()
  }
}

async function readPairedDevices(api: HostApi): Promise<{ devices: PairedDevice[]; error: string | null }> {
  try {
    return { devices: await api.connectionsListDevices(), error: null }
  } catch (error) {
    return { devices: [], error: error instanceof Error ? error.message : String(error) }
  }
}

async function readAppEndpoint(api: HostApi): Promise<{ endpoint: HostAppEndpoint | null; error: string | null }> {
  try {
    return { endpoint: await api.connectionsAppEndpoint(), error: null }
  } catch (error) {
    return { endpoint: null, error: error instanceof Error ? error.message : String(error) }
  }
}

async function readOrganizations(api: HostApi): Promise<{ status: HostOrganizationsStatus | null; error: string | null }> {
  try {
    return { status: await api.hostOrganizations(), error: null }
  } catch (error) {
    return { status: null, error: error instanceof Error ? error.message : String(error) }
  }
}

export function canChangeAccess(info: Pick<ConnectionsServerInfo, 'principal'>): boolean {
  return info.principal === 'local-owner'
}

export function hasPairing(info: ConnectionsServerInfo): boolean {
  return info.hostKind === 'personal'
}

export function networkNote(info: Pick<ConnectionsServerInfo, 'principal' | 'host' | 'port' | 'allowLan'>): string {
  const reach = info.allowLan ? 'reachable on your network' : 'this computer only'
  const change = canChangeAccess(info) ? '' : ' Change these from the host itself or from a paired device.'
  return `Listening on ${info.host}:${info.port} · ${reach}.${change}`
}

export function showsPairedDevices(info: ConnectionsServerInfo): boolean {
  return hasPairing(info) && (info.principal === 'local-owner' || info.principal === 'remote-owner')
}

export type ConnectedApp = PairedDevice & { app: NonNullable<PairedDevice['app']> }

export function connectedApps(devices: PairedDevice[]): ConnectedApp[] {
  return devices.filter((device): device is ConnectedApp => device.app !== undefined && device.revokedAt === null)
}

export interface PairedDeviceRow {
  deviceId: string
  label: string
  detail: string
}

export function pairedDeviceRows(snapshot: Pick<HostAccessSnapshot, 'pairedDevices' | 'devices'>, now = Date.now()): PairedDeviceRow[] {
  const connected = new Set(snapshot.devices.flatMap((device) => (device.deviceId ? [device.deviceId] : [])))
  return snapshot.pairedDevices
    .filter((device) => device.app === undefined && device.revokedAt === null)
    .map((device) => ({ device, isConnected: connected.has(device.deviceId) }))
    .sort((a, b) => Number(b.isConnected) - Number(a.isConnected) || b.device.lastSeenAt - a.device.lastSeenAt)
    .map(({ device, isConnected }) => ({
      deviceId: device.deviceId,
      label: device.deviceLabel,
      detail: isConnected ? 'Connected now' : `Last seen ${relativeTime(new Date(device.lastSeenAt).toISOString(), now)} ago`,
    }))
}
