/// <reference types="vite/client" />
import { HostPairingFollower } from './host-pairing-follower'
import { connectThroughMachine, pairedHostRoute } from './paired-hosts'
import { defaultDeviceLabel } from './device-label'
import { forgetHostConnections, type HostConnectionOwner } from './forget-host'
import type { ConnectionsServerInfo, NativeSolusAPI, SolusAPI } from '@solus/contracts/host-api'
import { mergeNativeOnlySolusApi } from './native-api-overlay'
import { catalogHostTarget, createSolusConnection, type SolusServerTarget } from './server-connection'
import { awaitsManagedCompute, chooseRunOnHost, LOCAL_SERVER_ID, managedHostIsBooting, managedHostNeedsStart, type KnownHost } from './known-host'
import { hostCatalog, type HostCatalog } from './host-catalog'
import { activeWorkspace, ambiguousOrganizationIds, workspaceTarget } from './workspace-registry'
import { solusApiId } from '@solus/contracts/uplink'
import type { WsTransport } from './ws-transport'
import type { HostEventSubscriber } from './host-event-subscriber'
import type { BrowserFrameSubscriber } from './browser-frame-subscriber'
import type { HostSupervisor } from './host-supervisor'
import { CHECKING_HOST, GONE_HOST, type HostReadinessState, type LinkReadiness } from './host-readiness'
import type { HostDiagnostics } from './host-diagnostics'
import { CLIENT_VERSION } from './version-skew'
import { onWakeSignal } from './wake-signals'
import { asHostApi, type HostApi } from './host-api'
import type { HostCapabilities } from '@solus/contracts/types'
import type { HostFacts, HostPresence } from './host-facts'
import { HostGoneError } from './rpc-error'
import { HostIntroducer } from './host-introducer'
import { answersAsSavedHost, HostLink, isSavedHost } from './host-link'
import { readHostHealth, type HostHealth } from './host-http'
import { dialChoicesOf, isEncryptedRouteUrl, routesForMachine, type HostRoute, type RouteKind } from '@solus/contracts/host-routes'

const CACHE_TTL_MS = 60_000
const CHOSEN_PRIMARY_KEY = 'solus.activeServerId'
const HEALTH_TIMEOUT_MS = 3_000

export type ServerHealth = HostHealth

export interface ManagedConnection {
  serverId: string
  presence: HostPresence
  target: SolusServerTarget
  link: HostLink
  transport: WsTransport
  api: SolusAPI
  events: HostEventSubscriber
  supervisor: HostSupervisor
  facts: HostFacts
  pairings?: HostPairingFollower
}

type ConnectionListener = (connection: ManagedConnection) => void
type ReadinessListener = (serverId: string, readiness: LinkReadiness, attempt: number) => void

interface CacheEntry<T> {
  value: T
  expiresAt: number
}

export class ServerConnections {
  private readonly connections = new Map<string, ManagedConnection>()
  private readonly pairingInProgress = new Set<string>()
  private readonly localBridges = new Map<string, { refreshSessionToken: () => Promise<string>; nativeApi: NativeSolusAPI }>()
  private readonly connectionListeners = new Set<ConnectionListener>()
  private readonly readinessListeners = new Set<ReadinessListener>()
  private readonly dialListeners = new Set<(serverId: string) => void>()
  private readonly lastHostVersions = new Map<string, string>()
  private readonly introducer = new HostIntroducer(() => this.ownedHosts())
  private readonly primaryListeners = new Set<() => void>()
  private readonly healthCache = new Map<string, CacheEntry<ServerHealth | null>>()
  private readonly identityCache = new Map<string, CacheEntry<Awaited<ReturnType<SolusAPI['listProjectIdentities']>>>>()
  private readonly identityReads = new Map<string, Promise<Awaited<ReturnType<SolusAPI['listProjectIdentities']>>>>()
  private readonly retainedServerIds = new Set<string>()
  private readonly undialedServerIds = new Set<string>()
  private primaryServerId: string | null = null
  private localHostOff = false
  private servingHostId: string | null = null
  private followsCatalog = false

  constructor(private readonly catalog: HostCatalog = hostCatalog) {
    catalog.onChange(() => {
      if (this.followsCatalog) this.startCatalogSupervisors()
      this.closeUnknownHosts()
    })
    onWakeSignal((signal) => {
      for (const connection of this.connections.values()) {
        if (this.undialedServerIds.has(connection.serverId)) continue
        connection.link.wake(signal)
        if (connection.link.readiness === 'ready') void connection.pairings?.refresh(signal === 'resume')
      }
    })
  }

  attachNativeBridge(serverId: string, bridge: { refreshSessionToken: () => Promise<string>; nativeApi: NativeSolusAPI }): void {
    this.localBridges.set(serverId, bridge)
  }

  registerPrimary(serverId: string, api: SolusAPI, transport: WsTransport, host: KnownHost): ManagedConnection {
    this.catalog.addPageHost(host)
    const existing = this.connections.get(serverId)
    if (existing && existing.transport !== transport) this.destroyConnection(existing)
    const connection = this.managedConnection(serverId, catalogHostTarget(this.catalog, host), transport, api, 'present')
    this.connections.set(serverId, connection)
    this.primaryServerId = serverId
    this.emitPrimaryChange()
    this.emitConnectionCreated(connection)
    return connection
  }

  startCatalogSupervisors(): void {
    this.followsCatalog = true
    this.adoptFirstHost()
    for (const serverId of this.catalogServerIds()) {
      const connection = this.ensure(serverId)
      this.followKnownRoutes(connection)
      if (this.undialedServerIds.has(serverId) && !this.awaitsManagedHost(serverId)) {
        this.undialedServerIds.delete(serverId)
        connection.link.start()
      }
    }
  }

  readinessFor(serverId: string): HostReadinessState {
    const resolvedId = this.resolveId(serverId)
    if (this.presenceOf(resolvedId) === 'gone') return GONE_HOST
    const link = this.connections.get(resolvedId)?.link
    if (!link) return CHECKING_HOST
    if (this.undialedServerIds.has(resolvedId)) {
      const managedState = this.catalog.find(resolvedId)?.uplink?.managedState
      return managedHostNeedsStart(managedState)
        ? { readiness: 'unreachable', away: true, unreachableReason: 'not-running', refusedReason: null, lastSeenAt: link.lastSeenAt }
        : CHECKING_HOST
    }
    return {
      readiness: link.readiness,
      away: link.away,
      unreachableReason: link.readiness === 'unreachable' ? 'no-answer' : null,
      refusedReason: link.readiness === 'refused' ? link.refusedReason : null,
      lastSeenAt: link.lastSeenAt,
      waitState: link.waitState,
      waitPhase: link.waitPhase,
    }
  }

  diagnosticsFor(serverId: string): HostDiagnostics {
    const resolvedId = this.resolveId(serverId)
    const connection = this.connections.get(resolvedId)
    const target = connection?.target ?? this.resolveTarget(resolvedId)
    const known = this.catalog.find(resolvedId)
    return {
      serverId: resolvedId,
      label: target?.label ?? resolvedId,
      hostId: known?.hostId ?? target?.hostId ?? null,
      state: this.readinessFor(resolvedId),
      dialedUrl: connection?.transport.serverUrl ?? target?.url ?? null,
      routes: target?.routes ?? [],
      attempt: connection?.link.attempt ?? 0,
      lastDialError: connection?.transport.lastDialError ?? null,
      hostVersion: connection?.facts.value('capabilities')?.version ?? this.lastHostVersions.get(resolvedId) ?? null,
      clientVersion: CLIENT_VERSION,
      connectionCheck: connection?.link.connectionCheck ?? null,
      isCheckingConnection: connection?.link.isCheckingConnection ?? false,
    }
  }

  checkConnection(serverId: string): Promise<void> {
    return this.connections.get(this.resolveId(serverId))?.link.checkConnection() ?? Promise.resolve()
  }

  onDialOutcome(listener: (serverId: string) => void): () => void {
    this.dialListeners.add(listener)
    return () => this.dialListeners.delete(listener)
  }

  onReadinessChange(listener: ReadinessListener): () => void {
    this.readinessListeners.add(listener)
    return () => this.readinessListeners.delete(listener)
  }

  dialNow(serverId: string): void {
    const resolved = this.resolveId(serverId)
    this.undialedServerIds.delete(resolved)
    this.connections.get(resolved)?.link.dialNow()
  }

  async pairAgain(serverId: string): Promise<boolean> {
    const hostId = this.catalog.find(this.resolveId(serverId))?.hostId ?? serverId
    return connectThroughMachine(hostId, [...this.connections.values()].flatMap((connection) =>
      connection.link.readiness === 'ready' ? connection.pairings ?? [] : [],
    ))
  }

  pairedUrlFor(hostId: string): string | undefined {
    hostId = this.catalog.find(this.resolveId(hostId))?.hostId ?? hostId
    for (const connection of this.connections.values()) {
      if (connection.link.readiness !== 'ready') continue
      const pairing = connection.pairings?.snapshot()?.hosts.find(({ listing }) => listing.hostId === hostId)
      if (pairing) return pairedHostRoute(pairing)?.url
    }
  }

  pairedSourceFor(hostId: string, preferredId?: string): string | undefined {
    hostId = this.catalog.find(this.resolveId(hostId))?.hostId ?? hostId
    const sources = [...this.connections.values()]
    const isSource = (connection: ManagedConnection) => connection.link.readiness === 'ready' &&
      connection.pairings?.snapshot()?.hosts.some(({ listing }) => listing.hostId === hostId)
    const preferred = preferredId ? this.connectionFor(preferredId) : undefined
    return preferred && isSource(preferred) ? preferred.serverId : sources.find(isSource)?.serverId
  }

  private refreshPairings(): void {
    for (const connection of this.connections.values()) {
      if (connection.link.readiness === 'ready') void connection.pairings?.refresh()
    }
  }

  dialHostsBlockedOnSignIn(): void {
    for (const connection of this.connections.values()) {
      if (connection.link.refusedReason === 'auth') connection.link.dialNow()
    }
  }

  setPrimary(serverId: string): ManagedConnection {
    const resolved = this.resolveId(serverId)
    const connection = this.ensure(resolved)
    this.primaryServerId = resolved
    this.emitPrimaryChange()
    return connection
  }

  choosePrimary(serverId: string): ManagedConnection {
    const connection = this.setPrimary(serverId)
    try {
      globalThis.localStorage?.setItem(CHOSEN_PRIMARY_KEY, connection.serverId)
    } catch {}
    return connection
  }

  chosenPrimaryId(): string | null {
    try {
      return globalThis.localStorage?.getItem(CHOSEN_PRIMARY_KEY) || null
    } catch {
      return null
    }
  }

  openWithoutLocalHost(): ManagedConnection {
    this.localHostOff = true
    const catalog = this.catalogServerIds()
    const chosenId = this.chosenPrimaryId()
    return this.setPrimary(catalog.find((serverId) => serverId === chosenId) ?? catalog[0] ?? LOCAL_SERVER_ID)
  }

  isLocalHostOff(serverId: string = LOCAL_SERVER_ID): boolean {
    return this.localHostOff && serverId === LOCAL_SERVER_ID
  }

  private adoptFirstHost(): void {
    const primaryId = this.primaryServerId
    if (!this.localHostOff || !primaryId || this.presenceOf(primaryId) === 'present') return
    const firstId = this.catalogServerIds().find((serverId) => serverId !== primaryId)
    if (firstId) this.setPrimary(firstId)
  }

  catalogServerIds(): string[] {
    const ids = new Set<string>()
    if (this.primaryServerId) ids.add(this.primaryServerId)
    for (const host of this.catalog.hosts()) ids.add(host.id)
    const workspaces = this.catalog.workspaces()
    const active = activeWorkspace(workspaces)
    if (active && !ambiguousOrganizationIds(workspaces).has(active.organizationId)) ids.add(solusApiId(active.organizationId))
    return [...ids]
  }

  switchSolusApi(previousServiceId: string | null, nextServiceId: string | null): void {
    if (previousServiceId === nextServiceId) return
    if (previousServiceId && previousServiceId === this.primaryServerId && nextServiceId) this.setPrimary(nextServiceId)
    if (previousServiceId) this.release(previousServiceId)
    this.startCatalogSupervisors()
  }

  private followKnownRoutes(connection: ManagedConnection): void {
    if (connection.target.local || !this.catalog.find(connection.serverId)) return
    if (connection.transport.hasUntriedSessionToken()) connection.link.dialNow()
    else connection.link.followRoutes()
  }

  followRoutes(serverId: string): void {
    const connection = this.connections.get(this.resolveId(serverId))
    if (connection) this.followKnownRoutes(connection)
  }

  dialedUrl(serverId: string): string | null {
    return this.connections.get(this.resolveId(serverId))?.transport.serverUrl ?? null
  }

  resolveId(serverId: string): string {
    if (this.catalog.find(serverId) || this.connections.has(serverId)) return serverId
    return this.catalog.hosts().find((host) => host.hostId === serverId)?.id ?? serverId
  }

  ensure(serverId: string): ManagedConnection {
    serverId = this.resolveId(serverId)
    const existing = this.connections.get(serverId)
    if (existing?.presence === 'present') return existing
    const target = this.resolveTarget(serverId)
    if (existing && !target) return existing
    if (existing) {
      this.connections.delete(serverId)
      this.destroyConnection(existing)
    }
    return this.addConnection(target ? this.connect(serverId, target) : this.goneConnection(serverId))
  }

  private connect(serverId: string, target: SolusServerTarget): ManagedConnection {
    const bridge = this.localBridges.get(serverId)
    const { api, transport } = createSolusConnection(target, {
      verifyConnectedHost: () => this.verifyKnownHostIdentity(target),
      refreshLocalSessionToken: bridge?.refreshSessionToken,
      catalog: this.catalog,
    })
    return this.managedConnection(serverId, target, transport, bridge ? mergeNativeOnlySolusApi(api, bridge.nativeApi) : api, 'present')
  }

  private goneConnection(serverId: string): ManagedConnection {
    const target: SolusServerTarget = { id: serverId, label: serverId, url: '', local: false }
    const { api, transport } = createSolusConnection(target)
    transport.destroy('disconnected', new HostGoneError(serverId))
    return this.managedConnection(serverId, target, transport, api, 'gone')
  }

  private managedConnection(serverId: string, target: SolusServerTarget, transport: WsTransport, api: SolusAPI, presence: HostPresence): ManagedConnection {
    let wasReady = false
    let pairings: HostPairingFollower | undefined
    const link = new HostLink({
      hostId: serverId,
      transport,
      api: asHostApi(api),
      presence,
      routes: () => routesForMachine(target.routes ?? [], target.uplink?.kind),
      fallbackRoutes: () => target.fallbackRoutes ?? [],
      dialChoices: () => dialChoicesOf(target),
      clientOrigin: globalThis.location?.origin ?? '',
      localHostId: this.catalog.find(LOCAL_SERVER_ID)?.hostId ?? null,
      answersAsHost: (url, signal) => this.answersAsHost(target, url, signal),
      cloudUrl: () => target.uplink?.directoryUrl ?? null,
      onConnectionCheck: () => {
        for (const listener of this.dialListeners) listener(serverId)
      },
      onRouteChange: (url) => {
        target.url = url
        this.healthCache.delete(serverId)
      },
      onAdvertised: (advertised) => {
        if (!target.local) this.catalog.applyAdvertised(serverId, advertised)
      },
      onOutcome: () => {
        for (const listener of this.dialListeners) listener(serverId)
        if (link.refusedReason === 'auth') this.refreshPairings()
      },
      onReadinessChange: (readiness, attempt) => {
        if (wasReady && readiness !== 'ready') {
          this.clearConnectionReads(serverId)
          pairings?.clear()
        }
        wasReady = readiness === 'ready'
        for (const listener of this.readinessListeners) listener(serverId, readiness, attempt)
        if (readiness === 'ready') {
          this.introducer.run()
          void pairings?.refresh()
        }
      },
    })
    link.facts.subscribe((key) => {
      const version = key === 'capabilities' ? link.facts.value('capabilities')?.version : undefined
      if (version) this.lastHostVersions.set(serverId, version)
    })
    pairings = new HostPairingFollower({
      api, serverInfo: () => link.facts.when('serverInfo'), events: link.events, hosts: () => this.catalog.hosts(),
      save: (host) => this.catalog.pair(host),
      forget: (hostId) => this.catalog.forget(hostId), deviceLabel: defaultDeviceLabel,
      isRefused: (hostId) => this.readinessFor(hostId).refusedReason === 'auth',
      pairingInProgress: this.pairingInProgress,
      allowsAutomaticIntroduction: () => this.catalog.listSourceKey() !== 'account',
    })
    return { serverId, presence, target, link, transport, api, events: link.events, supervisor: link.supervisor, facts: link.facts, pairings }
  }

  private addConnection(connection: ManagedConnection): ManagedConnection {
    const { serverId } = connection
    this.connections.set(serverId, connection)
    queueMicrotask(() => {
      if (this.connections.get(serverId) !== connection) return
      this.emitConnectionCreated(connection)
      if (connection.presence === 'gone') return
      if (this.awaitsManagedHost(serverId)) this.undialedServerIds.add(serverId)
      else connection.link.start()
    })
    return connection
  }

  apiFor(serverId: string): HostApi {
    return asHostApi(this.ensure(serverId).api)
  }

  defaultServerId(): string | null {
    return this.primaryServerId
  }

  runOnHostId(): string | null {
    return chooseRunOnHost({
      primaryId: this.primaryServerId,
      localId: this.localServerId(),
      known: this.catalog.hosts(),
      activeOrganizationId: activeWorkspace(this.catalog.workspaces())?.organizationId ?? null,
      isConnected: (serverId) => this.connections.get(serverId)?.supervisor.readiness === 'ready',
    })
  }

  localServerId(): string | null {
    return this.catalog.hosts().find((host) => host.local)?.id ?? null
  }

  setServingHostId(serverId: string): void {
    this.servingHostId = serverId
    this.catalog.setDeviceHost(serverId)
  }

  deviceHostId(): string | null {
    return this.localServerId() ?? this.servingHostId
  }

  localHostApi(): HostApi | null {
    const serverId = this.localServerId()
    return serverId ? this.apiFor(serverId) : null
  }

  eventsFor(serverId: string): HostEventSubscriber {
    return this.ensure(serverId).events
  }

  framesFor(serverId: string): BrowserFrameSubscriber {
    return this.ensure(serverId).transport.frames
  }

  eventsForApi(api: SolusAPI): HostEventSubscriber {
    for (const connection of this.connections.values()) {
      if (connection.api === api) return connection.events
    }
    throw new Error('Solus API is not owned by a registered server connection')
  }

  serverIdForApi(api: SolusAPI): string {
    for (const connection of this.connections.values()) {
      if (connection.api === api) return connection.serverId
    }
    throw new Error('Solus API is not owned by a registered server connection')
  }

  async withTemporaryConnection<T>(
    serverId: string,
    fn: (api: SolusAPI) => Promise<T> | T,
  ): Promise<T> {
    serverId = this.resolveId(serverId)
    const hadConnection = this.connections.has(serverId)
    const connection = this.ensure(serverId)
    try {
      return await fn(connection.api)
    } finally {
      if (!hadConnection) this.release(serverId)
    }
  }

  async forgetHost(hostId: string, routes: readonly HostRoute[]): Promise<void> {
    await forgetHostConnections(hostId, routes, await this.ownedHosts())
  }

  private async ownedHosts(): Promise<HostConnectionOwner[]> {
    const connected = [...this.connections.values()].filter((connection) => connection.presence === 'present' && connection.link.readiness === 'ready')
    const hosts = await Promise.all(connected.map(async (connection): Promise<HostConnectionOwner | null> => {
      const info = await connection.facts.when('serverInfo').catch(() => null)
      if (info?.principal !== 'local-owner') return null
      const health = await this.probeHealth(connection.serverId)
      return health ? { hostId: health.hostId, label: health.name, api: asHostApi(connection.api) } : null
    }))
    return hosts.filter((host): host is HostConnectionOwner => host !== null)
  }

  serverIds(): string[] {
    const ids = new Set([...this.catalogServerIds(), ...this.retainedServerIds])
    return [...ids].filter((id) => this.presenceOf(id) === 'present')
  }

  connectionFor(serverId: string): ManagedConnection | undefined {
    return this.connections.get(this.resolveId(serverId))
  }

  httpOriginFor(serverId: string): string {
    const target = this.ensure(this.resolveId(serverId)).target
    return target.url ? new URL(target.url).origin : ''
  }

  hasEncryptedConnection(serverId: string): boolean {
    return isEncryptedRouteUrl(this.ensure(this.resolveId(serverId)).transport.serverUrl, this.routeKindOf(serverId))
  }

  hasForwardedConnection(serverId: string): boolean {
    return this.routeKindOf(serverId) === 'forwarded'
  }

  private routeKindOf(serverId: string): RouteKind | undefined {
    const resolvedId = this.resolveId(serverId)
    const url = this.ensure(resolvedId).transport.serverUrl
    return this.catalog.find(resolvedId)?.routes.find((route) => route.url === url)?.kind
  }

  onPrimaryChange(listener: () => void): () => void {
    this.primaryListeners.add(listener)
    return () => this.primaryListeners.delete(listener)
  }

  onConnectionCreated(listener: ConnectionListener): () => void {
    this.connectionListeners.add(listener)
    return () => this.connectionListeners.delete(listener)
  }

  retain(serverId: string): void {
    this.retainedServerIds.add(serverId)
  }

  unretain(serverId: string): void {
    this.retainedServerIds.delete(serverId)
  }

  release(serverId: string): void {
    if (serverId === this.primaryServerId || this.retainedServerIds.has(serverId)) return
    if (this.catalogServerIds().includes(serverId)) return
    const connection = this.connections.get(serverId)
    if (!connection || connection.presence === 'gone') return
    this.close(serverId, connection)
  }

  private close(serverId: string, connection: ManagedConnection): void {
    this.connections.delete(serverId)
    this.clearConnectionReads(serverId)
    this.undialedServerIds.delete(serverId)
    this.destroyConnection(connection)
    if (!this.resolveTarget(serverId)) this.addConnection(this.goneConnection(serverId))
  }

  private closeUnknownHosts(): void {
    if (this.catalog.listState() === 'loading' || this.catalog.directoryState() === 'loading') return
    const unknown = [...this.connections].filter(([serverId, connection]) =>
      connection.presence === 'present' && serverId !== this.primaryServerId && !this.resolveTarget(serverId))
    for (const [serverId, connection] of unknown) this.close(serverId, connection)
  }

  private destroyConnection(connection: ManagedConnection): void {
    connection.pairings?.dispose()
    connection.link.destroy()
  }

  factsFor(serverId: string): HostFacts {
    return this.ensure(serverId).facts
  }

  async serverInfoFor(serverId: string, refresh = false): Promise<ConnectionsServerInfo> {
    const facts = this.factsFor(serverId)
    if (refresh) await facts.refresh('serverInfo')
    return facts.when('serverInfo')
  }

  private clearConnectionReads(serverId: string): void {
    this.identityReads.delete(serverId)
    this.identityCache.delete(serverId)
  }

  capabilitiesFor(serverId: string): Promise<HostCapabilities> {
    return this.factsFor(serverId).when('capabilities')
  }

  cachedCapabilitiesFor(serverId: string): HostCapabilities | undefined {
    return this.connections.get(this.resolveId(serverId))?.facts.value('capabilities')
  }

  async probeHealth(serverId: string, force = false): Promise<ServerHealth | null> {
    serverId = this.resolveId(serverId)
    const cached = this.healthCache.get(serverId)
    if (!force && cached && cached.expiresAt > Date.now()) return cached.value

    const target = this.connections.get(serverId)?.target ?? this.resolveTarget(serverId)
    let value: ServerHealth | null
    if (!target?.url) return null
    value = await readHostHealth(fetch, target.url, AbortSignal.timeout(HEALTH_TIMEOUT_MS))
    if (value?.os) this.catalog.stampOperatingSystem(serverId, value.os)
    this.healthCache.set(serverId, { value, expiresAt: Date.now() + CACHE_TTL_MS })
    return value
  }

  async verifyKnownHostIdentity(target: SolusServerTarget): Promise<boolean> {
    if (target.local || target.id === LOCAL_SERVER_ID) return true
    const known = this.catalog.find(target.id)
    if (!known || known.guest || known.uplink?.kind === 'cloud') return true

    const health = await this.probeHealth(target.id, true)
    if (!health) return true
    return isSavedHost(known, health)
  }

  private async answersAsHost(target: SolusServerTarget, url: string, signal: AbortSignal): Promise<boolean> {
    const route = target.routes?.find((candidate) => candidate.url === url) ?? { url }
    const known = this.catalog.find(target.id)
    if (!known || known.guest) return !!(await readHostHealth(fetch, url, signal))
    return answersAsSavedHost(fetch, route, known, signal)
  }

  async projectIdentities(serverId: string, force = false): Promise<Awaited<ReturnType<SolusAPI['listProjectIdentities']>>> {
    serverId = this.resolveId(serverId)
    const cached = this.identityCache.get(serverId)
    if (!force && cached && cached.expiresAt > Date.now()) return cached.value
    const pending = this.identityReads.get(serverId)
    if (pending) return pending
    const read = Promise.resolve().then(() => this.apiFor(serverId).listProjectIdentities()).then((value) => {
      if (this.identityReads.get(serverId) === read) {
        this.identityCache.set(serverId, { value, expiresAt: Date.now() + CACHE_TTL_MS })
      }
      return value
    }).finally(() => {
      if (this.identityReads.get(serverId) === read) this.identityReads.delete(serverId)
    })
    this.identityReads.set(serverId, read)
    return read
  }

  presenceOf(serverId: string): HostPresence {
    const resolved = this.resolveId(serverId)
    if (this.catalog.find(resolved) || this.catalog.workspaceFor(resolved)) return 'present'
    if (resolved === LOCAL_SERVER_ID && this.primaryServerId && this.catalog.find(this.primaryServerId)) return 'present'
    return 'gone'
  }

  private resolveTarget(serverId: string): SolusServerTarget | null {
    const known = this.catalog.find(serverId)
    if (known) return catalogHostTarget(this.catalog, known)
    const workspace = this.catalog.workspaceFor(serverId)
    if (workspace) return workspaceTarget(workspace)
    const primary = serverId === LOCAL_SERVER_ID && this.primaryServerId ? this.catalog.find(this.primaryServerId) : undefined
    return primary ? catalogHostTarget(this.catalog, primary) : null
  }

  private awaitsManagedHost(serverId: string): boolean {
    const known = this.catalog.find(serverId)
    if (!awaitsManagedCompute(known?.uplink)) return false
    if (managedHostIsBooting(known?.uplink?.managedState) && (known?.routes.length ?? 0) > 0) return false
    return true
  }

  private emitPrimaryChange(): void {
    for (const listener of this.primaryListeners) listener()
  }

  private emitConnectionCreated(connection: ManagedConnection): void {
    for (const listener of this.connectionListeners) listener(connection)
  }
}

export const serverConnections: ServerConnections = import.meta.hot
  ? (import.meta.hot.data.serverConnections ??= new ServerConnections())
  : new ServerConnections()
