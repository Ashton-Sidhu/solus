import { HostPairingFollower } from '@solus/client-core/host-pairing-follower'
import { canReadPairings, connectThroughMachine, type PairingHolder } from '@solus/client-core/paired-hosts'
import { forgetHostConnections, type HostConnectionOwner } from '@solus/client-core/forget-host'
import type { HostSupervisor } from '@solus/client-core/host-supervisor'
import type { HostEventSubscriber } from '@solus/client-core/host-event-subscriber'
import { asHostApi, type HostApi } from '@solus/client-core/host-api'
import type { HostFact, HostFacts } from '@solus/client-core/host-facts'
import type { HostDiagnostics } from '@solus/client-core/host-diagnostics'
import type { AddressReader } from '@solus/client-core/host-connection-check'
import { HostIntroducer } from '@solus/client-core/host-introducer'
import { hostName } from '@solus/client-core/host-name'
import { answersAsSavedHost, HostLink, isSavedHost, type LinkTransport, type SavedHostIdentity } from '@solus/client-core/host-link'
import { readHostHealth } from '@solus/client-core/host-http'
import { routeNeedsProof } from '@solus/contracts/host-identity'
import { CHECKING_HOST, GONE_HOST, type HostReadinessState } from '@solus/client-core/host-readiness'
import { awaitsManagedCompute, managedHostIsBooting, managedHostNeedsStart, type KnownHost } from '@solus/client-core/known-host'
import { dialableRoutes, dialChoicesOf, routesForMachine, ROUTE_CHECK_TIMEOUT_MS } from '@solus/contracts/host-routes'
import { checkRouteToAdd, type NewRouteRefusal } from '@solus/client-core/host-route-control'
import { classifyVisibilityReturn, type WakeSignal } from '@solus/client-core/wake-signals'
import type { ConnectionStatus, WsTransport, WsTransportOptions } from '@solus/client-core/ws-transport'
import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import { permissionsAllow, type Permission } from '@solus/contracts/permissions'
import type { HostRoute } from '@solus/contracts/host-routes'
import { solusApiId } from '@solus/contracts/uplink'
import { Listeners } from '../../lib/listeners'
import type { HostRegistry } from './host-registry'

const HEALTH_TIMEOUT_MS = 5_000
const ACTIVITY_LEASE_HEARTBEAT_MS = 10_000

export interface HostTransport extends LinkTransport, Pick<WsTransport, 'onServerRequest' | 'frames' | 'hasUntriedSessionToken'> {
  buildSolusApi(): object
  onReset(callback: () => void): () => void
  destroy(finalStatus?: ConnectionStatus): void
}

export interface HostConnectionState extends HostReadinessState {
  attempt: number
  sessionGeneration: number
}

export interface HostConnectionsDeps {
  registry: HostRegistry
  preferSavedRouteOrder?: boolean
  createTransport(options: WsTransportOptions): HostTransport
  hostAccessToken(host: KnownHost, options?: { refused?: string }): Promise<string | null>
  isSignedOut(): boolean
  dialOrganizationId(host: KnownHost): string | null
  organizationId(): string | null
  solusApiRoutes(organizationId: string): readonly HostRoute[]
  solusApiAccessToken(options?: { refused?: string }): Promise<string | null>
  fetch: typeof fetch
  readAddress?: AddressReader
  clientVersion: string
  healthNonce?: () => string
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
  isCredentialsReady?: () => boolean
  credentialsReady?: () => Promise<void>
}

export class HostConnection {
  state: HostConnectionState = { ...CHECKING_HOST, attempt: 0, sessionGeneration: 0 }
  readonly api: HostApi
  readonly events: HostEventSubscriber
  readonly transport: HostTransport
  readonly supervisor: HostSupervisor
  readonly facts: HostFacts
  hostVersion: string | null = null
  isDisposed = false
  private readonly resetListeners = new Set<() => void>()
  private readonly acceptedListeners = new Set<() => void>()
  private readonly stopReset: () => void
  pairings?: HostPairingFollower

  constructor(
    readonly hostId: string,
    readonly link: HostLink,
    transport: HostTransport,
  ) {
    this.transport = transport
    this.api = link.api
    this.events = link.events
    this.supervisor = link.supervisor
    this.facts = link.facts
    this.stopReset = transport.onReset(() => {
      for (const listener of Array.from(this.resetListeners)) listener()
    })
  }

  onReset(listener: () => void): () => void {
    this.resetListeners.add(listener)
    return () => { this.resetListeners.delete(listener) }
  }

  onAccepted(listener: () => void): () => void {
    this.acceptedListeners.add(listener)
    return () => { this.acceptedListeners.delete(listener) }
  }

  notifyAccepted(): void {
    for (const listener of Array.from(this.acceptedListeners)) listener()
  }

  syncState(): void {
    const readiness = this.link.readiness
    this.state = {
      readiness,
      away: this.link.away,
      unreachableReason: readiness === 'unreachable' ? 'no-answer' : null,
      refusedReason: readiness === 'refused' ? this.link.refusedReason : null,
      lastSeenAt: this.link.lastSeenAt,
      waitState: this.link.waitState,
      waitPhase: this.link.waitPhase,
      attempt: this.link.attempt,
      sessionGeneration: this.link.sessionGeneration,
    }
  }

  dispose(): void {
    this.isDisposed = true
    this.stopReset()
    this.resetListeners.clear()
    this.acceptedListeners.clear()
    this.pairings?.dispose()
    this.link.destroy()
  }
}

export class HostConnections {
  private readonly connections = new Map<string, HostConnection>()
  private readonly pairingInProgress = new Set<string>()
  private readonly idleStates = new Map<string, HostConnectionState>()
  private readonly lastDiagnostics = new Map<string, HostDiagnostics>()
  readonly changes = new Listeners()
  private pairingsRevisionValue = 0
  private holders: PairingHolder[] | null = null
  readonly pairingsChanged = new Listeners()
  pairingsRevision = (): number => this.pairingsRevisionValue
  private hiddenAt: number | null = null
  private activityLeaseTimer: ReturnType<typeof setInterval> | null = null
  private readonly introducer = new HostIntroducer(() => this.ownedHosts())

  constructor(private readonly deps: HostConnectionsDeps) {
    deps.registry.onHostRemoved((hostId) => this.dispose(hostId))
    deps.registry.changes.subscribe(() => {
      for (const connection of this.connections.values()) {
        if (connection.transport.hasUntriedSessionToken()) connection.link.dialNow()
      }
    })
  }

  nameOf(hostId: string): string | undefined {
    const capabilities = this.connections.get(hostId)?.facts.value('capabilities')
    return hostName(this.deps.registry.host(hostId), capabilities?.name, capabilities?.environmentName)
  }

  existing = (hostId: string): HostConnection | null => this.connections.get(hostId) ?? null

  connection(hostId: string): HostConnection | null {
    const existing = this.connections.get(hostId)
    if (existing) return existing
    const host = this.deps.registry.host(hostId)
    if (!host) return null
    const [route] = dialableRoutes(routesForMachine(host.routes, host.uplink?.kind), '', null, dialChoicesOf(host))
    const canDialBooting = managedHostIsBooting(host.uplink?.managedState) && Boolean(route)
    if ((awaitsManagedCompute(host.uplink) && !canDialBooting) || !route) return this.idle(hostId, undialedReadiness(host))
    this.idleStates.delete(hostId)

    let connection: HostConnection | null = null
    const transport = this.deps.createTransport({
      serverUrl: route.url,
      serverId: host.id,
      sessionToken: () => this.deps.registry.credential(host.id),
      grants: { acquire: (options) => this.deps.hostAccessToken(this.deps.registry.host(host.id) ?? host, options), isSignedOut: () => this.deps.isSignedOut() },
      dialOrganizationId: () => this.deps.dialOrganizationId(this.deps.registry.host(host.id) ?? host),
      accountToken: () => this.deps.hostAccessToken(this.deps.registry.host(host.id) ?? host),
      onSessionTokenRefreshed: (sessionToken, previous) => this.deps.registry.updateCredential(host.id, previous, sessionToken),
      verifyConnectedHost: () => this.verifyIdentity(host.id, connection?.transport.serverUrl ?? route.url),
      proveRoute: (url) => this.routeProof(host.id, url),
      organizationId: this.deps.organizationId,
    })
    const link = new HostLink({
      hostId: host.id,
      transport,
      api: asHostApi(transport.buildSolusApi()),
      routes: () => {
        const current = this.deps.registry.host(host.id)
        return routesForMachine(current?.routes ?? [], current?.uplink?.kind)
      },
      dialChoices: () => dialChoicesOf(this.deps.registry.host(host.id) ?? host),
      preferSavedRouteOrder: this.deps.preferSavedRouteOrder,
      answersAsHost: (url, signal) => this.answersAsHost(host.id, url, signal),
      cloudUrl: () => this.deps.registry.host(host.id)?.uplink?.directoryUrl ?? null,
      fetchImpl: this.deps.fetch,
      readAddress: this.deps.readAddress,
      onConnectionCheck: () => this.changes.notify(),
      onAdvertised: (advertised) => {
        if (this.deps.registry.applyAdvertised(host.id, advertised)) link.followRoutes()
      },
      onReadinessChange: () => {
        if (!connection) return
        connection.syncState()
        if (connection.state.readiness !== 'ready') connection.pairings?.clear()
        this.notifyPairings()
        this.changes.notify()
      },
      onOutcome: (outcome) => {
        if (!connection) return
        connection.syncState()
        if (outcome.kind === 'accepted') {
          connection.notifyAccepted()
          if (this.inForeground) {
            this.ensureActivityLease()
            void connection.api.activityLease?.(true)?.catch(() => {})
          }
          this.introducer.run()
          connection.pairings?.refresh()
        }
        if (outcome.kind === 'auth-blocked') {
          for (const source of this.connections.values()) {
            if (source.link.readiness === 'ready') void source.pairings?.refresh()
          }
        }
        this.changes.notify()
      },
      setTimeoutFn: this.deps.setTimeoutFn,
      clearTimeoutFn: this.deps.clearTimeoutFn,
    })
    const created = new HostConnection(host.id, link, transport)
    connection = created
    created.pairings = new HostPairingFollower({
      api: created.api, serverInfo: () => created.facts.when('serverInfo'), events: created.events, hosts: this.deps.registry.hosts,
      save: async (host) => {
        const url = host.routes[0]?.url
        if (!url) throw new Error('The paired host has no address.')
        return this.deps.registry.savePaired({ id: host.hostId, label: host.label, hasUserLabel: host.hasUserLabel, os: host.os, identityKey: host.identityKey, url, ownerPairedAt: host.ownerPairedAt }, host.sessionToken)
      },
      forget: (hostId) => this.deps.registry.forget(hostId), deviceLabel: () => 'Solus mobile',
      isRefused: (hostId) => this.readiness(hostId).refusedReason === 'auth',
      pairingInProgress: this.pairingInProgress,
      allowsAutomaticIntroduction: (hostId) => this.deps.isSignedOut() && !this.deps.registry.skipsAutomaticPairing(hostId),
      fetchImpl: this.deps.fetch,
      healthNonce: this.deps.healthNonce,
    })
    created.facts.subscribe((key) => {
      if (key === 'serverInfo') {
        this.changes.notify()
        this.notifyPairings()
      }
      if (key === 'capabilities') {
        created.hostVersion = created.facts.value('capabilities')?.version ?? created.hostVersion
        this.changes.notify()
      }
    })
    created.pairings.subscribe(() => this.notifyPairings())
    this.connections.set(host.id, created)
    this.changes.notify()
    if (this.deps.isCredentialsReady && !this.deps.isCredentialsReady() && this.deps.credentialsReady) {
      void this.deps.credentialsReady().then(() => {
        if (!created.isDisposed && this.connections.get(host.id) === created) link.start()
      })
    } else {
      link.start()
    }
    return created
  }

  solusApi(organizationId: string): HostConnection | null {
    const serviceId = solusApiId(organizationId)
    const existing = this.connections.get(serviceId)
    if (existing) return existing
    const routes = () => this.deps.solusApiRoutes(organizationId).filter((route) => route.kind === 'tunnel')
    const [route] = dialableRoutes(routes(), '')
    if (!route) return null

    let connection: HostConnection | null = null
    const transport = this.deps.createTransport({
      serverUrl: route.url,
      serverId: serviceId,
      grants: { acquire: (options) => this.deps.solusApiAccessToken(options), isSignedOut: () => this.deps.isSignedOut() },
      dialOrganizationId: () => organizationId,
      organizationId: this.deps.organizationId,
    })
    const link = new HostLink({
      hostId: serviceId,
      transport,
      api: asHostApi(transport.buildSolusApi()),
      routes,
      answersAsHost: async (url, signal) => !!(await readHostHealth(this.deps.fetch, url, signal)),
      onReadinessChange: () => {
        if (!connection) return
        connection.syncState()
        this.changes.notify()
      },
      onOutcome: () => {
        if (!connection) return
        connection.syncState()
        this.changes.notify()
      },
      setTimeoutFn: this.deps.setTimeoutFn,
      clearTimeoutFn: this.deps.clearTimeoutFn,
    })
    const created = new HostConnection(serviceId, link, transport)
    connection = created
    this.connections.set(serviceId, created)
    link.start()
    return created
  }

  async addRoute(hostId: string, address: string): Promise<NewRouteRefusal | null> {
    const host = this.deps.registry.host(hostId)
    if (!host) return null
    const checked = await checkRouteToAdd(this.deps.fetch, {
      address,
      holder: host,
      identity: savedIdentity(host),
      viewer: { clientOrigin: '' },
      signal: AbortSignal.timeout(ROUTE_CHECK_TIMEOUT_MS),
      nonce: this.deps.healthNonce,
    })
    if (!checked.ok) return checked.refusal
    await this.deps.registry.addRoute(hostId, checked.url)
    this.connections.get(hostId)?.link.followRoutes()
    return null
  }

  async moveRoute(hostId: string, url: string, step: -1 | 1): Promise<void> {
    await this.deps.registry.moveRoute(hostId, url, step)
    this.connections.get(hostId)?.link.followRoutes()
  }

  async removeRoute(hostId: string, url: string): Promise<void> {
    await this.deps.registry.removeRoute(hostId, url)
    this.connections.get(hostId)?.link.followRoutes()
  }

  dialedUrl(hostId: string): string | null {
    return this.connections.get(hostId)?.transport.serverUrl ?? null
  }

  readyConnections(): HostConnection[] {
    return [...this.connections.values()].filter((connection) => connection.state.readiness === 'ready')
  }

  pairingHolders(): readonly PairingHolder[] {
    return this.holders ??= this.readyConnections().flatMap((connection) => {
      const info = connection.facts.value('serverInfo')
      if (!info || !canReadPairings(info) || !connection.pairings) return []
      const generation = connection.state.sessionGeneration
      return [{
        label: this.nameOf(connection.hostId) ?? connection.hostId,
        info,
        snapshot: connection.pairings.snapshot(),
        isCurrent: () => this.connections.get(connection.hostId) === connection
          && connection.state.readiness === 'ready'
          && connection.state.sessionGeneration === generation
          && connection.facts.value('serverInfo')?.principal === 'local-owner',
      }]
    })
  }

  async pairThroughKnownMachine(hostId: string): Promise<boolean> {
    const sources = this.readyConnections().flatMap((connection) => connection.pairings ?? [])
    const paired = await connectThroughMachine(hostId, sources)
    if (paired) this.retry(hostId)
    return paired
  }

  private notifyPairings(): void {
    this.holders = null
    this.pairingsRevisionValue++
    this.pairingsChanged.notify()
  }

  async forgetHost(hostId: string, routes: readonly HostRoute[]): Promise<void> {
    await forgetHostConnections(hostId, routes, await this.ownedHosts())
  }

  private async ownedHosts(): Promise<HostConnectionOwner[]> {
    const connected = this.readyConnections()
    const hosts = await Promise.all(connected.map(async (connection): Promise<HostConnectionOwner | null> => {
      const info = await connection.facts.when('serverInfo').catch(() => null)
      const host = this.deps.registry.host(connection.hostId)
      return info?.principal === 'local-owner' && host ? { hostId: host.id, label: host.label, api: connection.api } : null
    }))
    return hosts.filter((host): host is HostConnectionOwner => host !== null)
  }

  isPreparing(hostId: string): boolean {
    const connection = this.connections.get(hostId)
    if (connection?.state.readiness !== 'ready') return false
    connection.facts.ensure('serverInfo')
    const fact = connection.facts.get('serverInfo')
    return fact.state === 'ready' && fact.value.memberWorkspace === 'preparing'
  }

  may(hostId: string, permission: Permission): boolean {
    const connection = this.connections.get(hostId)
    if (!connection) return true
    connection.facts.ensure('serverInfo')
    return serverInfoAllows(connection.facts.get('serverInfo'), permission)
  }

  state(hostId: string): HostConnectionState | null {
    return this.connections.get(hostId)?.state ?? this.idleStates.get(hostId) ?? null
  }

  readiness(hostId: string): HostReadinessState {
    const host = this.deps.registry.host(hostId)
    if (!host) return GONE_HOST
    return this.connections.get(hostId)?.state ?? undialedReadiness(host)
  }

  diagnostics(hostId: string): HostDiagnostics {
    const host = this.deps.registry.host(hostId)
    const connection = this.connections.get(hostId)
    const next: HostDiagnostics = {
      serverId: hostId,
      label: this.nameOf(hostId) ?? 'This host',
      hostId: host?.hostId ?? null,
      state: this.readiness(hostId),
      dialedUrl: connection?.transport.serverUrl ?? null,
      routes: host?.routes ?? NO_ROUTES,
      attempt: connection?.link.attempt ?? 0,
      lastDialError: connection?.transport.lastDialError ?? null,
      hostVersion: connection?.hostVersion ?? null,
      clientVersion: this.deps.clientVersion,
      ...connectionCheckOf(connection),
    }
    const previous = this.lastDiagnostics.get(hostId)
    if (previous && (Object.keys(next) as (keyof HostDiagnostics)[]).every((key) => previous[key] === next[key])) return previous
    this.lastDiagnostics.set(hostId, next)
    return next
  }

  checkConnection(hostId: string): void {
    void this.connections.get(hostId)?.link.checkConnection()
  }

  retry(hostId: string): void {
    const connection = this.connections.get(hostId)
    if (connection?.state.refusedReason === 'auth') {
      this.dispose(hostId)
      this.connection(hostId)
      return
    }
    if (connection) connection.link.dialNow()
    else this.connection(hostId)
  }

  get inForeground(): boolean {
    return this.hiddenAt === null
  }

  suspend(now: number): void {
    this.hiddenAt = now
    this.stopActivityLease()
    this.sendActivityLeases(false)
  }

  resume(now: number): void {
    const suspendedMs = this.hiddenAt === null ? 0 : now - this.hiddenAt
    this.hiddenAt = null
    this.ensureActivityLease()
    this.sendActivityLeases(true)
    this.wake(classifyVisibilityReturn(suspendedMs))
  }

  private ensureActivityLease(): void {
    if (this.activityLeaseTimer !== null || !this.inForeground || this.connections.size === 0) return
    const timer = setInterval(() => this.sendActivityLeases(true), ACTIVITY_LEASE_HEARTBEAT_MS)
    if (timer && 'unref' in Object(timer)) (timer as { unref?: () => void }).unref?.()
    this.activityLeaseTimer = timer
  }

  private stopActivityLease(): void {
    if (this.activityLeaseTimer === null) return
    clearInterval(this.activityLeaseTimer)
    this.activityLeaseTimer = null
  }

  private sendActivityLeases(foreground: boolean): void {
    for (const connection of this.connections.values()) {
      if (connection.link.readiness !== 'ready') continue
      void connection.api.activityLease?.(foreground)?.catch(() => {})
    }
  }

  wake(signal: WakeSignal): void {
    for (const connection of this.connections.values()) {
      connection.link.wake(signal)
      if (connection.link.readiness === 'ready') void connection.pairings?.refresh(signal === 'resume')
    }
  }

  dispose(hostId: string): void {
    const connection = this.connections.get(hostId)
    this.idleStates.delete(hostId)
    this.lastDiagnostics.delete(hostId)
    if (!connection) return
    this.connections.delete(hostId)
    connection.dispose()
    this.changes.notify()
  }

  disposeAll(): void {
    this.stopActivityLease()
    for (const hostId of Array.from(this.connections.keys())) this.dispose(hostId)
  }

  private idle(hostId: string, readiness: HostReadinessState): null {
    const previous = this.idleStates.get(hostId)
    if (previous?.readiness !== readiness.readiness || previous.unreachableReason !== readiness.unreachableReason) {
      this.idleStates.set(hostId, { ...readiness, attempt: 0, sessionGeneration: 0 })
      this.changes.notify()
    }
    return null
  }

  private async answersAsHost(hostId: string, url: string, signal: AbortSignal): Promise<boolean> {
    const host = this.deps.registry.host(hostId)
    if (!host) return false
    const route = host.routes.find((candidate) => candidate.url === url) ?? { url }
    return answersAsSavedHost(this.deps.fetch, route, savedIdentity(host), signal, this.deps.healthNonce)
  }

  private routeProof(hostId: string, url: string): Promise<boolean> | null {
    const host = this.deps.registry.host(hostId)
    const route = host?.routes.find((candidate) => candidate.url === url) ?? { url }
    if (!routeNeedsProof(route)) return null
    return host ? answersAsSavedHost(this.deps.fetch, route, savedIdentity(host), AbortSignal.timeout(ROUTE_CHECK_TIMEOUT_MS), this.deps.healthNonce) : Promise.resolve(false)
  }

  private async verifyIdentity(hostId: string, url: string): Promise<boolean> {
    const host = this.deps.registry.host(hostId)
    if (!host || host.uplink?.kind === 'cloud') return true
    const health = await readHostHealth(this.deps.fetch, url, AbortSignal.timeout(HEALTH_TIMEOUT_MS))
    if (!health) return true
    if (!isSavedHost({ hostId: host.id }, health)) return false
    this.deps.registry.touch(host.id, health.os)
    return true
  }
}

const NO_ROUTES: readonly HostDiagnostics['routes'][number][] = []

function connectionCheckOf(connection: HostConnection | undefined): Pick<HostDiagnostics, 'connectionCheck' | 'isCheckingConnection'> {
  return { connectionCheck: connection?.link.connectionCheck ?? null, isCheckingConnection: connection?.link.isCheckingConnection ?? false }
}

const NOT_RUNNING: HostReadinessState = { readiness: 'unreachable', away: true, unreachableReason: 'not-running', refusedReason: null, lastSeenAt: null }
const NO_ADDRESS: HostReadinessState = { readiness: 'unreachable', away: true, unreachableReason: 'no-address', refusedReason: null, lastSeenAt: null }

function undialedReadiness(host: KnownHost): HostReadinessState {
  if (awaitsManagedCompute(host.uplink)) {
    const lifecycle = host.uplink?.managedState
    if (managedHostNeedsStart(lifecycle)) return NOT_RUNNING
    return lifecycle === 'deleting' ? GONE_HOST : CHECKING_HOST
  }
  return dialableRoutes(routesForMachine(host.routes, host.uplink?.kind), '', null, dialChoicesOf(host)).length ? CHECKING_HOST : NO_ADDRESS
}

export function serverInfoAllows(fact: HostFact<Pick<ConnectionsServerInfo, 'permissions' | 'principal'>>, permission: Permission): boolean {
  if (fact.state !== 'ready') return true
  if (Array.isArray(fact.value.permissions)) return permissionsAllow(fact.value.permissions, permission)
  return fact.value.principal === 'local-owner'
}

function savedIdentity(host: KnownHost): SavedHostIdentity {
  return { hostId: host.id, identityKey: host.identityKey }
}
