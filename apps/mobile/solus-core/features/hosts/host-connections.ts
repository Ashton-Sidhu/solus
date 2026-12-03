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
import { answersAsSavedHost, HostLink, isSavedHost, type LinkTransport, type SavedHostIdentity } from '@solus/client-core/host-link'
import { readHostHealth } from '@solus/client-core/host-http'
import { routeNeedsProof } from '@solus/contracts/host-identity'
import { CHECKING_HOST, GONE_HOST, type HostReadinessState } from '@solus/client-core/host-readiness'
import { awaitsManagedCompute, managedHostNeedsStart, type KnownHost } from '@solus/client-core/known-host'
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

/** How long a `/health` read for a host's identity may take. */
const HEALTH_TIMEOUT_MS = 5_000
/** Foreground lease heartbeat, matching web/desktop (`activity-lease.ts`). */
const ACTIVITY_LEASE_HEARTBEAT_MS = 10_000

/** The part of `WsTransport` this layer drives; tests pass a fake. */
export interface HostTransport extends LinkTransport, Pick<WsTransport, 'onServerRequest' | 'frames' | 'hasUntriedSessionToken'> {
  buildSolusApi(): object
  onReset(callback: () => void): () => void
  destroy(finalStatus?: ConnectionStatus): void
}

/** A host's readiness (docs/plans/host-readiness.md) and the link counters screens key caches to. */
export interface HostConnectionState extends HostReadinessState {
  attempt: number
  /** Bumps on each accepted connection that did not recover the previous
   *  server session. A cache keyed to it is stale when it changes. */
  sessionGeneration: number
}

export interface HostConnectionsDeps {
  registry: HostRegistry
  preferSavedRouteOrder?: boolean
  createTransport(options: WsTransportOptions): HostTransport
  /** An access token for this host, kept until a minute before its end; `refused` names a kept one the host refused. */
  hostAccessToken(host: KnownHost, options?: { refused?: string }): Promise<string | null>
  /** True when the phone holds no sign-in: a directory host is then blocked until the next one. */
  isSignedOut(): boolean
  /** The organization a dial to this host names in its handshake (ADR 0001 §6.4). */
  dialOrganizationId(host: KnownHost): string | null
  /** The organization this device works in; it scopes record reads. */
  organizationId(): string | null
  /** The routes of an organization's Solus API, as the account directory lists them; empty when it lists none. */
  solusApiRoutes(organizationId: string): readonly HostRoute[]
  /** An access token for the Solus API (`kind: 'api'`); `refused` names a kept one the service refused. */
  solusApiAccessToken(options?: { refused?: string }): Promise<string | null>
  fetch: typeof fetch
  readAddress?: AddressReader
  /** This build's version, as About shows it; diagnostics name it. */
  clientVersion: string
  /** A fresh nonce for a host's proof (docs/plans/host-routes.md D3); Hermes has no Web Crypto, so the platform gives the bytes. */
  healthNonce?: () => string
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
}

/** One host's link (transport, supervisor, route choice, facts) and its event subscription owner. */
export class HostConnection {
  state: HostConnectionState = { ...CHECKING_HOST, attempt: 0, sessionGeneration: 0 }
  readonly api: HostApi
  readonly events: HostEventSubscriber
  readonly transport: HostTransport
  readonly supervisor: HostSupervisor
  /** Everything read about this host, shared by every screen (docs/plans/host-model.md). */
  readonly facts: HostFacts
  /** The host's Solus version when it was last read. Capabilities are cleared
   *  when the host drops; diagnostics still name the version it had. */
  hostVersion: string | null = null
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

  /** A fresh server session after a reconnect that did not recover the old one.
   *  Watches and runtime state must be rebuilt (`recovery: 'reset'` topics). */
  onReset(listener: () => void): () => void {
    this.resetListeners.add(listener)
    return () => { this.resetListeners.delete(listener) }
  }

  /** Every accepted connection: the moment queued sends may drain. */
  onAccepted(listener: () => void): () => void {
    this.acceptedListeners.add(listener)
    return () => { this.acceptedListeners.delete(listener) }
  }

  notifyAccepted(): void {
    for (const listener of Array.from(this.acceptedListeners)) listener()
  }

  /** The link's state as screens read it. */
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
  /** The last diagnostics read per host, so a screen that reads them on each change sees the same object. */
  private readonly lastDiagnostics = new Map<string, HostDiagnostics>()
  readonly changes = new Listeners()
  private pairingsRevisionValue = 0
  private holders: PairingHolder[] | null = null
  readonly pairingsChanged = new Listeners()
  pairingsRevision = (): number => this.pairingsRevisionValue
  private hiddenAt: number | null = null
  private activityLeaseTimer: ReturnType<typeof setInterval> | null = null
  /** Introduces the hosts this phone owns to each other (docs/plans/host-reach.md §4). */
  private readonly introducer = new HostIntroducer(() => this.ownedHosts())

  constructor(private readonly deps: HostConnectionsDeps) {
    deps.registry.onHostRemoved((hostId) => this.dispose(hostId))
    // A host that refused this phone dials again once the phone holds a token it has not refused.
    deps.registry.changes.subscribe(() => {
      for (const connection of this.connections.values()) {
        if (connection.transport.hasUntriedSessionToken()) connection.link.dialNow()
      }
    })
  }

  /** The host's connection, dialed on first use. Null while a managed host's
   *  compute is not ready or the host has no route yet: its readiness then says why. */
  connection(hostId: string): HostConnection | null {
    const existing = this.connections.get(hostId)
    if (existing) return existing
    const host = this.deps.registry.host(hostId)
    if (!host) return null
    const [route] = dialableRoutes(routesForMachine(host.routes, host.uplink?.kind), '', null, dialChoicesOf(host))
    if (awaitsManagedCompute(host.uplink) || !route) return this.idle(hostId, undialedReadiness(host))
    this.idleStates.delete(hostId)

    // Set once the link exists; the callbacks below run later.
    let connection: HostConnection | null = null
    // Each dial reads this phone's session token for the host; a host it holds none for is dialed with a grant.
    const transport = this.deps.createTransport({
      serverUrl: route.url,
      serverId: host.id,
      sessionToken: () => this.deps.registry.credential(host.id),
      grants: { acquire: (options) => this.deps.hostAccessToken(this.deps.registry.host(host.id) ?? host, options), isSignedOut: () => this.deps.isSignedOut() },
      dialOrganizationId: () => this.deps.dialOrganizationId(this.deps.registry.host(host.id) ?? host),
      // A paired host the account also lists is shown the signed-in person's token, so it keeps their delegation (ADR 0001 §6 item 5).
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
      onAdvertised: (advertised) => this.deps.registry.applyAdvertised(host.id, advertised),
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
        // A refused host may have a newer owner pairing to follow; the follower pairs at most once for each.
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
        return this.deps.registry.savePaired({ id: host.installationId, label: host.label, hasUserLabel: host.hasUserLabel, os: host.os, identityKey: host.identityKey, url, ownerPairedAt: host.ownerPairedAt }, host.sessionToken)
      },
      forget: (hostId) => this.deps.registry.forget(hostId), deviceLabel: () => 'Solus mobile',
      isRefused: (hostId) => this.readiness(hostId).refusedReason === 'auth',
      pairingInProgress: this.pairingInProgress,
      allowsAutomaticIntroduction: (hostId) => this.deps.isSignedOut() && !this.deps.registry.skipsAutomaticPairing(hostId),
      fetchImpl: this.deps.fetch,
      healthNonce: this.deps.healthNonce,
    })
    // Whether the host is still setting this person up is in its server info (docs/plans/member-isolation.md §8.1).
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
    link.start()
    return created
  }

  /**
   * The connection to an organization's Solus API, keyed `workspace:<organizationId>`,
   * dialed on first use through its tunnel route (docs/plans/workspace-and-machines.md §3).
   * It is not a host: it has no registry entry and no saved identity, and the grant
   * names it. Null while the account directory lists no route for the organization.
   */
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
      // The grant is minted for this service only: any route that answers `/health` may carry it.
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

  /** Checks a typed address as a route to the host (`checkRouteToAdd`) and saves it. Answers why not, or null when it is saved. */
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

  /** The address the host's link is aimed at; null when it has no link yet. */
  dialedUrl(hostId: string): string | null {
    return this.connections.get(hostId)?.transport.serverUrl ?? null
  }

  /** The hosts this phone is connected to now. */
  readyConnections(): HostConnection[] {
    return [...this.connections.values()].filter((connection) => connection.state.readiness === 'ready')
  }

  /** The hosts this phone owns, with the machines each one paired (docs/host-pairing.md). */
  pairingHolders(): readonly PairingHolder[] {
    return this.holders ??= this.readyConnections().flatMap((connection) => {
      const info = connection.facts.value('serverInfo')
      if (!info || !canReadPairings(info) || !connection.pairings) return []
      const generation = connection.state.sessionGeneration
      return [{
        label: this.deps.registry.host(connection.hostId)?.label ?? connection.hostId,
        info,
        snapshot: connection.pairings.snapshot(),
        isCurrent: () => this.connections.get(connection.hostId) === connection
          && connection.state.readiness === 'ready'
          && connection.state.sessionGeneration === generation
          && connection.facts.value('serverInfo')?.principal === 'local-owner',
      }]
    })
  }

  async pairThroughKnownMachine(installationId: string): Promise<boolean> {
    const sources = this.readyConnections().flatMap((connection) => connection.pairings ?? [])
    const paired = await connectThroughMachine(installationId, sources)
    if (paired) this.retry(installationId)
    return paired
  }

  private notifyPairings(): void {
    this.holders = null
    this.pairingsRevisionValue++
    this.pairingsChanged.notify()
  }

  /** Stop host-owned connections before removing this client's pairing. */
  async forgetHost(installationId: string, routes: readonly HostRoute[]): Promise<void> {
    await forgetHostConnections(installationId, routes, await this.ownedHosts())
  }

  /** The connected hosts where this phone is the local owner. */
  private async ownedHosts(): Promise<HostConnectionOwner[]> {
    const connected = this.readyConnections()
    const hosts = await Promise.all(connected.map(async (connection): Promise<HostConnectionOwner | null> => {
      const info = await connection.facts.when('serverInfo').catch(() => null)
      const host = this.deps.registry.host(connection.hostId)
      return info?.principal === 'local-owner' && host ? { installationId: host.id, label: host.label, api: connection.api } : null
    }))
    return hosts.filter((host): host is HostConnectionOwner => host !== null)
  }

  /** The connected host is still making this person's Linux user and folders (docs/plans/member-isolation.md §8.1). */
  isPreparing(hostId: string): boolean {
    const connection = this.connections.get(hostId)
    if (connection?.state.readiness !== 'ready') return false
    connection.facts.ensure('serverInfo')
    const fact = connection.facts.get('serverInfo')
    return fact.state === 'ready' && fact.value.memberWorkspace === 'preparing'
  }

  /**
   * Whether this phone holds a permission on the host, as desktop's
   * `HostStanding` answers: the owner's standing until the host answers, so
   * an owner's controls do not flicker on (docs/plans/permissions.md §4).
   */
  may(hostId: string, permission: Permission): boolean {
    const connection = this.connections.get(hostId)
    if (!connection) return true
    connection.facts.ensure('serverInfo')
    return serverInfoAllows(connection.facts.get('serverInfo'), permission)
  }

  /** The host's link state; null before it is first dialed. */
  state(hostId: string): HostConnectionState | null {
    return this.connections.get(hostId)?.state ?? this.idleStates.get(hostId) ?? null
  }

  /** Whether this phone can do work on the host now (docs/plans/host-readiness.md).
   *  A host the registry no longer holds is `gone`; one with no link yet reads
   *  its managed state and routes. */
  readiness(hostId: string): HostReadinessState {
    const host = this.deps.registry.host(hostId)
    if (!host) return GONE_HOST
    return this.connections.get(hostId)?.state ?? undialedReadiness(host)
  }

  /**
   * Why the host is not ready, for the screen and for a support message
   * (docs/plans/host-readiness.md). It reads the link and never dials. The same
   * object comes back until one of its values changes.
   */
  diagnostics(hostId: string): HostDiagnostics {
    const host = this.deps.registry.host(hostId)
    const connection = this.connections.get(hostId)
    const next: HostDiagnostics = {
      hostId: host?.uplink?.hostId ?? hostId,
      label: host?.label ?? 'This host',
      // A directory host has its own id; a paired host's id is its installation id.
      installationId: host?.uplink ? host.id : null,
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

  /** Reads the way to a host once, so its diagnosis can name a stage. `changes` tells when it ends. */
  checkConnection(hostId: string): void {
    void this.connections.get(hostId)?.link.checkConnection()
  }

  /** A user retry: the ladder resets and the host is dialed now. */
  retry(hostId: string): void {
    const connection = this.connections.get(hostId)
    if (connection?.state.refusedReason === 'auth') {
      // An auth block needs a new transport: the old one refuses every call.
      this.dispose(hostId)
      this.connection(hostId)
      return
    }
    if (connection) connection.link.dialNow()
    else this.connection(hostId)
  }

  /** False from `suspend` until `resume`: the app is in the background. */
  get inForeground(): boolean {
    return this.hiddenAt === null
  }

  /** The app left the foreground. */
  suspend(now: number): void {
    this.hiddenAt = now
    this.stopActivityLease()
    this.sendActivityLeases(false)
  }

  /** The app returned. A long suspension is a resume: the socket did not
   *  survive it, so every host is probed or dialed now. */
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
    // SAFETY: Node timers expose `unref()` while browser/Hermes numeric timer handles do not.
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

  /** Whether `url` answers `/health` as this saved host. No credential is sent. */
  /** Whether `url` answers as the saved host, with its proof when the route needs one. No credential is sent. */
  private async answersAsHost(hostId: string, url: string, signal: AbortSignal): Promise<boolean> {
    const host = this.deps.registry.host(hostId)
    if (!host) return false
    const route = host.routes.find((candidate) => candidate.url === url) ?? { url }
    return answersAsSavedHost(this.deps.fetch, route, savedIdentity(host), signal, this.deps.healthNonce)
  }

  /** The proof a dial on `url` needs before its credential goes; null when the route needs none. */
  private routeProof(hostId: string, url: string): Promise<boolean> | null {
    const host = this.deps.registry.host(hostId)
    const route = host?.routes.find((candidate) => candidate.url === url) ?? { url }
    if (!routeNeedsProof(route)) return null
    return host ? answersAsSavedHost(this.deps.fetch, route, savedIdentity(host), AbortSignal.timeout(ROUTE_CHECK_TIMEOUT_MS), this.deps.healthNonce) : Promise.resolve(false)
  }

  /** A socket that answers must be the host we saved. Only a successful health
   *  read can reject it; a transient failure does not. */
  private async verifyIdentity(hostId: string, url: string): Promise<boolean> {
    const host = this.deps.registry.host(hostId)
    const health = host ? await readHostHealth(this.deps.fetch, url, AbortSignal.timeout(HEALTH_TIMEOUT_MS)) : null
    if (!host || !health) return true
    if (!isSavedHost({ installationId: host.id, uplink: host.uplink }, health)) return false
    this.deps.registry.touch(host.id, health.os)
    return true
  }
}

const NO_ROUTES: readonly HostDiagnostics['routes'][number][] = []

function connectionCheckOf(connection: HostConnection | undefined): Pick<HostDiagnostics, 'connectionCheck' | 'isCheckingConnection'> {
  return { connectionCheck: connection?.link.connectionCheck ?? null, isCheckingConnection: connection?.link.isCheckingConnection ?? false }
}

// Shared objects, so a screen that reads readiness on each change sees the same value.
const NOT_RUNNING: HostReadinessState = { readiness: 'unreachable', away: true, unreachableReason: 'not-running', refusedReason: null, lastSeenAt: null }
const NO_ADDRESS: HostReadinessState = { readiness: 'unreachable', away: true, unreachableReason: 'no-address', refusedReason: null, lastSeenAt: null }

/**
 * A host with no link: a managed host Solus Cloud has not made ready is
 * `checking` while it is set up or started, `unreachable` while it must be
 * started, and `gone` while it is deleted. A host with no route has no address.
 * Any other host is about to be dialed.
 */
function undialedReadiness(host: KnownHost): HostReadinessState {
  if (awaitsManagedCompute(host.uplink)) {
    const lifecycle = host.uplink?.managedState
    if (managedHostNeedsStart(lifecycle)) return NOT_RUNNING
    return lifecycle === 'deleting' ? GONE_HOST : CHECKING_HOST
  }
  return dialableRoutes(routesForMachine(host.routes, host.uplink?.kind), '', null, dialChoicesOf(host)).length ? CHECKING_HOST : NO_ADDRESS
}

/** Whether a host's server info grants a permission; the owner's standing until it answers. */
export function serverInfoAllows(fact: HostFact<Pick<ConnectionsServerInfo, 'permissions' | 'principal'>>, permission: Permission): boolean {
  if (fact.state !== 'ready') return true
  if (Array.isArray(fact.value.permissions)) return permissionsAllow(fact.value.permissions, permission)
  // A host that sends no permissions gives a local owner's standing to its local owner only.
  return fact.value.principal === 'local-owner'
}

function savedIdentity(host: KnownHost): SavedHostIdentity {
  return { installationId: host.id, uplink: host.uplink, identityKey: host.identityKey }
}
