import { dialHostSocket } from '@solus/client-core/host-socket'
import { asHostApi, type HostApi } from '@solus/client-core/host-api'
import type { HostEventSubscriber } from '@solus/client-core/host-event-subscriber'
import { answersAsSavedHost, HostLink, type AdvertisedHost } from '@solus/client-core/host-link'
import { WsTransport } from '@solus/client-core/ws-transport'
import { carriesTokenInClear, chooseRoute, dialableRoutes, mergeRoutes, routesForMachine, ROUTE_CHECK_TIMEOUT_MS, routeForUrl, type HostRoute } from '@solus/contracts/host-routes'
import { routeNeedsProof } from '@solus/contracts/host-identity'
import type { DiscoveredServer } from '@solus/contracts/types'
import type { DirectoryHost } from '@solus/contracts/uplink'
import type { HostListing } from '@solus/contracts/host-list'
import { createLogger } from '../../logger'
import type { HostPairings } from '../../host/host-pairings'
import type { IntroducedHosts } from './introduced-hosts'
import type { ForwardedHosts } from '../../remote-machines/forwarded-hosts'
import type { Principal } from '../../admission/principal'

const log = createLogger('orchestration', 'remote-hosts.ts')

export interface ReachActor {
  userId: string
  scope: 'personal' | { organizationId: string }
}

export interface ReachRequest {
  account: ReachActor | null
  isOwner: boolean
}

export function reachOfPrincipal(principal: Principal, ownerReach: () => ReachRequest): ReachRequest | null {
  if (principal.kind === 'org-member') return { account: { userId: principal.userId, scope: { organizationId: principal.organizationId } }, isOwner: false }
  return principal.kind === 'owner' ? ownerReach() : null
}

export interface AccountReach {
  hosts(): Promise<DirectoryHost[] | null>
  accessToken(hostId: string): Promise<string | null>
}

export type IntroducedHostSource = Pick<IntroducedHosts, 'list' | 'credential'>

export type ForwardedHostSource = Pick<ForwardedHosts, 'list' | 'credential'>

export interface HostTarget {
  hostId: string
  installationId: string
  label: string
  managedState?: DirectoryHost['managedState']
  routes: HostRoute[]
  identityKey?: string
  source: 'account' | 'introduced' | 'forwarded' | 'paired' | 'listed'
  connectionKey: string
  credential(): Promise<string | null>
  organizationId?: string
}

export interface ListedRemoteHost {
  id: string
  installationId: string
  name: string
  source: HostTarget['source']
  status: 'online' | 'unreachable' | 'auth-required' | 'not-ready' | 'not-paired'
  managedState?: DirectoryHost['managedState']
  routes: HostRoute[]
}

export interface RemoteHost {
  hostId: string
  installationId: string
  label: string
  api: HostApi
  events: HostEventSubscriber
  onReconnected(listener: () => void): () => void
  call<T>(what: string, request: () => Promise<T>): Promise<T>
  httpUrl(): string
}

const CALL_TIMEOUT_MS = 30_000

const NO_REACH = 'This host reaches no other host for you. Link both hosts to your Solus account, or connect to both hosts from one of your devices so they are introduced.'

export function safeHostDialRoute(route: HostRoute): boolean {
  return route.kind === 'lan' || routeForUrl(route.url).kind === 'lan' || !carriesTokenInClear(route)
}

interface Connection {
  routing: { target: HostTarget }
  host: RemoteHost
  link: HostLink
}

export class RemoteHosts {
  private readonly connections = new Map<string, Connection>()
  private readonly learned = new Map<string, { routes: HostRoute[]; identityKey?: string }>()

  constructor(
    private readonly accountReach: (actor: ReachActor) => AccountReach | null,
    private readonly introduced: IntroducedHostSource,
    private readonly selfHostId: () => string | null,
    private readonly discoverNearby: () => Promise<DiscoveredServer[]> = async () => [],
    private readonly selfInstallationId: () => string | null = () => null,
    private readonly forwarded: ForwardedHostSource = { list: () => [], credential: () => null },
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly pairings: Pick<HostPairings, 'snapshot' | 'credential'> & Partial<Pick<HostPairings, 'renewOnUse' | 'noteUse'>> = { snapshot: () => ({ hosts: [], forgotten: [] }), credential: async () => null },
    private readonly hostList: () => HostListing[] = () => [],
  ) {}

  private answersAsTarget(target: HostTarget, url: string, signal: AbortSignal): Promise<boolean> {
    const route = target.routes.find((candidate) => candidate.url === url) ?? { url }
    return answersAsSavedHost(this.fetchImpl, route, { installationId: target.installationId, identityKey: target.identityKey }, signal)
  }

  private learn(target: HostTarget, advertised: AdvertisedHost): void {
    const known = this.learned.get(target.installationId)
    this.learned.set(target.installationId, {
      routes: mergeRoutes(known?.routes ?? [], advertised.routes, 'host', Date.now()),
      identityKey: known?.identityKey ?? target.identityKey ?? advertised.identityKey,
    })
  }

  private pairedTarget(host: HostListing): HostTarget {
    return {
      hostId: host.installationId, installationId: host.installationId, label: host.label,
      routes: host.routes, identityKey: host.identityKey, source: 'paired',
      connectionKey: `paired:${host.installationId}`, credential: () => this.pairings.credential(host.installationId),
    }
  }

  connectPaired(installationId: string): RemoteHost | { error: string } {
    const pairing = this.pairings.snapshot().hosts.find(({ listing }) => listing.installationId === installationId)
    return pairing ? this.connect(this.pairedTarget(pairing.listing)) : { error: 'This host is no longer linked to that machine.' }
  }

  async list(request: ReachRequest, includeUnroutable = false): Promise<HostTarget[] | { error: string }> {
    const account = await this.accountTargets(request.account, includeUnroutable)
    const listed = new Set(account.map((host) => host.installationId))
    const paired = request.isOwner ? this.pairings.snapshot().hosts
      .filter(({ listing }) => !listed.has(listing.installationId))
      .map(({ listing }) => this.pairedTarget(listing)) : []
    for (const host of paired) listed.add(host.installationId)
    const introduced: HostTarget[] = request.isOwner
      ? this.introduced.list().hosts.filter((host) => !listed.has(host.installationId)).map((host) => ({
        hostId: host.installationId,
        installationId: host.installationId,
        label: host.label,
        routes: [routeForUrl(host.url)],
        identityKey: host.identityKey,
        source: 'introduced',
        connectionKey: `introduced:${host.installationId}`,
        credential: () => this.introduced.credential(host.installationId),
      }))
      : []
    const known = new Set([...account, ...paired, ...introduced].map((host) => host.installationId))
    const forwarded: HostTarget[] = request.isOwner
      ? this.forwarded.list().filter((host) => !known.has(host.installationId)).map((host) => ({
        hostId: host.installationId,
        installationId: host.installationId,
        label: host.label,
        routes: [host.route],
        identityKey: host.identityKey,
        source: 'forwarded',
        connectionKey: `forwarded:${host.installationId}`,
        credential: async () => this.forwarded.credential(host.installationId),
      }))
      : []
    for (const host of forwarded) known.add(host.installationId)
    const self = this.selfInstallationId()
    const listedOnly: HostTarget[] = request.isOwner
      ? this.hostList().filter((host) => !known.has(host.installationId) && host.installationId !== self).map((host) => ({
        hostId: host.installationId,
        installationId: host.installationId,
        label: host.label,
        routes: host.routes,
        identityKey: host.identityKey,
        source: 'listed',
        connectionKey: `listed:${host.installationId}`,
        credential: async () => null,
      }))
      : []
    const hosts = [...account, ...paired, ...introduced, ...forwarded, ...listedOnly]
    return hosts.length > 0 ? hosts : { error: NO_REACH }
  }

  async summaries(request: ReachRequest): Promise<ListedRemoteHost[]> {
    const hosts = await this.list(request, true)
    if ('error' in hosts) return []
    return Promise.all(hosts.map(async (target): Promise<ListedRemoteHost> => ({
      id: target.hostId, installationId: target.installationId, name: target.label,
      source: target.source, routes: target.routes, managedState: target.managedState,
      status: await withTimeout(this.probe(target), () => 'Host status check timed out.', 3_000).catch(() => 'unreachable' as const),
    })))
  }

  private async probe(target: HostTarget): Promise<ListedRemoteHost['status']> {
    if (target.source === 'listed') return 'not-paired'
    if (target.managedState && target.managedState !== 'ready') return 'not-ready'
    const routes = dialableRoutes(target.routes, '', this.selfInstallationId()).filter(safeHostDialRoute)
    const route = await chooseRoute(routes, (url, signal) => this.answersAsTarget(target, url, signal))
    if (!route) return 'unreachable'
    const token = await target.credential()
    if (!token) return 'auth-required'
    const credential = target.source === 'account'
      ? { kind: 'access-token' as const, token, organizationId: target.organizationId }
      : { kind: 'session-token' as const, token }
    const dialed = await dialHostSocket(route.url, { credential }, { timeoutMs: 3_000 })
    if (!dialed.ok) return dialed.code === 'UNAUTHORIZED' ? 'auth-required' : 'unreachable'
    dialed.socket.close()
    return 'online'
  }

  private async accountTargets(actor: ReachActor | null, includeUnroutable: boolean): Promise<HostTarget[]> {
    const reach = actor ? this.accountReach(actor) : null
    if (!actor || !reach) return []
    const [directory, nearby] = await Promise.all([reach.hosts().catch(() => null), this.discoverNearby().catch(() => [])])
    if (!directory) {
      log.info('account_reach_unavailable', { userId: actor.userId })
      return []
    }
    const self = this.selfHostId()
    const identities = new Map([...this.introduced.list().hosts, ...this.pairings.snapshot().hosts.map(({ listing }) => listing)].map((host) => [host.installationId, host.identityKey]))
    const scopeKey = actor.scope === 'personal' ? 'personal' : actor.scope.organizationId
    const now = Date.now()
    return directory.flatMap((host): HostTarget[] => {
      const found = nearby.find((server) => server.installationId === host.installationId)
      const discovered = found ? [routeForUrl(`http://${found.host}:${found.port}`, found.source === 'tailnet')] : []
      const learned = this.learned.get(host.installationId)
      const routes = routesForMachine(mergeRoutes(mergeRoutes(learned?.routes ?? [], host.routes, 'directory', now), discovered, 'discovery', now), host.kind)
      if (host.hostId === self || (!includeUnroutable && routes.length === 0)) return []
      const target: HostTarget = {
        hostId: host.hostId,
        installationId: host.installationId,
        label: host.label,
        managedState: host.managedState,
        routes,
        identityKey: learned?.identityKey ?? identities.get(host.installationId),
        source: 'account',
        connectionKey: `account:${actor.userId}:${scopeKey}:${host.hostId}`,
        credential: () => reach.accessToken(host.hostId),
      }
      if (actor.scope !== 'personal') target.organizationId = actor.scope.organizationId
      return [target]
    })
  }

  async find(request: ReachRequest, ref: string): Promise<HostTarget | { error: string }> {
    const hosts = await this.list(request, true)
    if ('error' in hosts) return hosts
    const wanted = ref.trim().toLowerCase()
    const matches = hosts.filter((host) => [host.hostId, host.installationId, host.label.trim()].some((name) => name.toLowerCase() === wanted))
    if (matches.length === 1) return matches[0]!
    const names = hosts.map((host) => `${host.label} (${host.hostId})`).join(', ') || '(none)'
    if (matches.length > 1) return { error: `More than one host is named "${ref}". Use its id. Hosts: ${names}.` }
    return { error: `You do not reach a host "${ref}" from here. Hosts you can start work on: ${names}.` }
  }

  async connectTo(request: ReachRequest, ref: string): Promise<RemoteHost | { error: string }> {
    const target = await this.find(request, ref)
    return 'error' in target ? target : this.connect(target)
  }

  connect(host: HostTarget): RemoteHost | { error: string } {
    if (host.source === 'listed') {
      return { error: `${host.label} is on your host list, but this host holds no credential for it. Add it here with add_host, then try again.` }
    }
    if (host.managedState && host.managedState !== 'ready') {
      return { error: `${host.label} is ${host.managedState}. Start it first, then try again.` }
    }
    const open = this.connections.get(host.connectionKey)
    if (open) {
      open.routing.target = host
      open.link.followRoutes()
      return open.host
    }
    const reconnected = new Set<() => void>()
    let hasConnected = false
    const routing = { target: host }
    const routes = () => routing.target.routes.filter(safeHostDialRoute)
    const [first] = dialableRoutes(routes(), '', this.selfInstallationId())
    if (!first) return { error: `${host.label} has no secure route from this host. Use its Tailscale address or its HTTPS address.` }
    const answersAsTarget = (url: string, signal: AbortSignal) => this.answersAsTarget(routing.target, url, signal)
    const transport: WsTransport = new WsTransport({
      serverUrl: first.url,
      serverId: host.hostId,
      grants: { acquire: () => host.credential(), isSignedOut: () => false, tokenKind: host.source === 'account' ? 'access-token' : 'session-token' },
      proveRoute: (url) => {
        const route = routing.target.routes.find((candidate) => candidate.url === url) ?? { url }
        return routeNeedsProof(route) ? answersAsTarget(url, AbortSignal.timeout(ROUTE_CHECK_TIMEOUT_MS)) : null
      },
      verifyConnectedHost: () => answersAsTarget(transport.serverUrl, AbortSignal.timeout(ROUTE_CHECK_TIMEOUT_MS)),
      dialOrganizationId: () => host.organizationId ?? null,
    })
    const link: HostLink = new HostLink({
      hostId: host.hostId,
      transport,
      api: asHostApi(transport.buildSolusApi()),
      routes,
      answersAsHost: answersAsTarget,
      fetchImpl: this.fetchImpl,
      localHostId: this.selfInstallationId(),
      onReadinessChange: (readiness) => {
        log.info('remote_host_phase', { hostId: host.hostId, readiness })
        if (host.source === 'paired' && readiness === 'ready') this.pairings.noteUse?.(host.installationId, null)
        if (host.source === 'paired' && readiness === 'refused') {
          this.pairings.noteUse?.(host.installationId, link.refusedReason === 'auth'
            ? 'It refused the credential of this link. Link the machines again.'
            : 'Another machine answered at the address of this link.')
        }
        if (readiness !== 'ready') return
        if (hasConnected) for (const listener of reconnected) listener()
        hasConnected = true
        void link.facts.refresh('serverInfo')
      },
      onAdvertised: (advertised) => this.learn(routing.target, advertised),
    })
    link.start()
    const remote: RemoteHost = {
      hostId: host.hostId,
      installationId: host.installationId,
      label: host.label,
      api: link.api,
      events: link.events,
      onReconnected: (listener) => {
        reconnected.add(listener)
        return () => { reconnected.delete(listener) }
      },
      call: async (what, request) => {
        if (host.source === 'paired' && this.pairings.renewOnUse && !await this.pairings.renewOnUse(host.installationId)) {
          throw new Error(`Access to ${host.label} ended. Pair it again.`)
        }
        return withTimeout(request(), () => {
          const refused = host.source === 'introduced'
            ? ' It refused this host\'s introduction. Connect to both hosts from one of your devices again.'
            : host.source === 'paired' ? ' It refused this host\'s pairing. Pair it again.' : ' It refused the token from your Solus account.'
          const blocked = link.refusedReason === 'auth' ? refused : ''
          return `${host.label} did not answer ${what} within ${CALL_TIMEOUT_MS / 1000} s.${blocked}`
        })
      },
      httpUrl: () => transport.serverUrl,
    }
    this.connections.set(host.connectionKey, { routing, host: remote, link })
    return remote
  }

  disconnect(installationId: string): void {
    for (const [key, open] of this.connections) {
      if (open.host.installationId !== installationId) continue
      open.link.destroy()
      this.connections.delete(key)
    }
  }

  close(): void {
    for (const { link } of this.connections.values()) link.destroy()
    this.connections.clear()
  }
}

function withTimeout<T>(work: Promise<T>, message: () => string, timeoutMs = CALL_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message())), timeoutMs)
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

