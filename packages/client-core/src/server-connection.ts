import { LOCAL_SERVER_ID, type KnownHost, type KnownHostUplink } from './known-host'
import { activeOrganizationId, hostCatalog, type HostCatalog } from './host-catalog'
import { WsTransport, type GrantRefusal, type GrantSource, type GuestCredential } from './ws-transport'
import { isLastingRefusal, type ResourceRefusal } from './oauth-session'
import { withBrowserCapabilities } from './ws-browser-api'
import type { HostEventSubscriber } from './host-event-subscriber'
import { asHostApi, type HostApi } from './host-api'
import { organizationIdOfSolusApiId } from '@solus/contracts/uplink'
import { dialableRoutes, dialChoicesOf, routeForUrl, routesForMachine, ROUTE_CHECK_TIMEOUT_MS, type HostRoute } from '@solus/contracts/host-routes'
import { routeNeedsProof } from '@solus/contracts/host-identity'
import { answersAsSavedHost, type SavedHostIdentity } from './host-link'
import type { ConnectionTokenResource } from '@solus/contracts/auth/clients'
import { uplinkAccountSource } from './uplink-account'
import { organizationIdFor, type UplinkAccountSource } from './uplink-session'

export type LocalConnectionInfoLike = import('@solus/contracts/host-api').LocalConnectionInfo

export interface SolusServerTarget {
  id: string
  label: string
  url: string
  hostId?: string
  local: boolean
  isAttachedLocalServer?: boolean
  routes?: HostRoute[]
  routeOrder?: string[]
  tokenPairedOverHttps?: boolean
  fallbackRoutes?: HostRoute[]
  uplink?: KnownHostUplink
  identityKey?: string
  guest?: GuestCredential
}

export function preferredRouteUrl(
  server: Pick<KnownHost, 'routes' | 'uplink' | 'routeOrder' | 'tokenPairedOverHttps'>,
  clientOrigin = globalThis.location?.origin ?? '',
): string {
  return dialableRoutes(routesForMachine(server.routes, server.uplink?.kind), clientOrigin, null, dialChoicesOf(server))[0]?.url ?? ''
}

export interface InstalledSolusConnection {
  transport: WsTransport
  api: HostApi
  events: HostEventSubscriber
}

export interface CreateSolusConnectionOptions {
  verifyConnectedHost?: () => Promise<boolean>
  refreshLocalSessionToken?: () => Promise<string>
  catalog?: HostCatalog
}

export function localHost(local: LocalConnectionInfoLike): KnownHost {
  return {
    id: LOCAL_SERVER_ID,
    label: 'This computer',
    sessionToken: local.token,
    hostId: local.hostId,
    lastConnected: 0,
    routes: [routeForUrl(`http://${local.attached?.address ?? '127.0.0.1'}:${local.port}`)],
    identityKey: local.attached?.identityKey,
    local: true,
    isAttachedLocalServer: !!local.attached,
  }
}

export function catalogHostTarget(catalog: Pick<HostCatalog, 'find'>, host: KnownHost): SolusServerTarget {
  const current = () => catalog.find(host.id) ?? host
  return {
    id: host.id,
    url: host.local ? host.routes[0]?.url ?? '' : preferredRouteUrl(host, globalThis.location?.origin ?? ''),
    get label() { return current().label },
    get hostId() { return current().hostId },
    get local() { return !!current().local },
    isAttachedLocalServer: host.isAttachedLocalServer,
    get routes() {
      const known = current()
      return known.local ? [] : routesForMachine(known.routes, known.uplink?.kind)
    },
    get routeOrder() { return current().routeOrder },
    get tokenPairedOverHttps() { return current().tokenPairedOverHttps },
    get fallbackRoutes() { return current().fallbackRoutes },
    get uplink() { return current().uplink },
    get identityKey() { return current().identityKey },
    get guest() { return current().guest },
  }
}

export function connectionTokenResource(uplinkHostId: string): ConnectionTokenResource {
  return organizationIdOfSolusApiId(uplinkHostId) ? { kind: 'api' } : { kind: 'host', hostId: uplinkHostId }
}

function grantRefusalOf(refusal: ResourceRefusal | null): GrantRefusal | null {
  if (!refusal) return null
  const reason = [refusal.code, refusal.rule, refusal.description].filter(Boolean).join(': ')
  return { lasting: isLastingRefusal(refusal), reason: `${reason} (HTTP ${refusal.status})` }
}

function grantSource(account: UplinkAccountSource | null, resource: ConnectionTokenResource | null): GrantSource | undefined {
  if (!account || !resource) return undefined
  const refusal = account.accessTokenRefusal?.bind(account)
  return {
    acquire: (tokenOptions) => account.accessToken(resource, tokenOptions),
    refusal: refusal ? () => grantRefusalOf(refusal(resource)) : undefined,
    isSignedOut: () => account.isSignedOut(),
  }
}

export function createSolusConnection(
  target: SolusServerTarget,
  options: CreateSolusConnectionOptions = {},
): InstalledSolusConnection {
  const guest = target.guest
  const uplinkHostId = !guest && target.uplink ? target.uplink.hostId : null
  const account = uplinkHostId ? uplinkAccountSource() : null
  const resource = uplinkHostId ? connectionTokenResource(uplinkHostId) : null
  const dialOrganizationId = () => organizationIdOfSolusApiId(target.id) ?? organizationIdFor(null, target.uplink, activeOrganizationId())
  const presentedHostId = !guest && target.uplink && !organizationIdOfSolusApiId(target.uplink.hostId) ? target.uplink.hostId : null
  const presentingAccount = presentedHostId ? uplinkAccountSource() : null
  const catalog = options.catalog ?? hostCatalog
  const transport = new WsTransport({
    serverUrl: target.url,
    serverId: target.id,
    sessionToken: () => catalog.sessionTokenOf(target.id),
    grants: grantSource(account, resource),
    dialOrganizationId: account && resource ? dialOrganizationId : undefined,
    accountToken: presentingAccount && presentedHostId ? () => presentingAccount.accessToken({ kind: 'host', hostId: presentedHostId }) : undefined,
    guest,
    verifyConnectedHost: options.verifyConnectedHost,
    proveRoute: (url) => routeProof(target, url),
    refreshToken: target.local && options.refreshLocalSessionToken
      ? async () => {
          const sessionToken = await options.refreshLocalSessionToken!()
          return sessionToken ? { result: 'refreshed', sessionToken } : { result: 'unavailable' }
        }
      : undefined,
    onSessionTokenRefreshed: (sessionToken, previous) => catalog.renewToken(target.id, previous, sessionToken),
    organizationId: activeOrganizationId,
  })
  const api = asHostApi(withBrowserCapabilities(transport.buildSolusApi(), transport, {
    useHostFileDialog: target.local && !target.isAttachedLocalServer && !!globalThis.window && 'solusNative' in window,
  }))
  return { transport, api, events: transport.events }
}

function routeProof(target: SolusServerTarget, url: string): Promise<boolean> | null {
  if ((target.local && !target.isAttachedLocalServer) || target.guest) return null
  const route = target.routes?.find((candidate) => candidate.url === url) ?? { url }
  if (!routeNeedsProof(route)) return null
  const identity: SavedHostIdentity = { hostId: target.hostId ?? '', identityKey: target.identityKey }
  return answersAsSavedHost(fetch, route, identity, AbortSignal.timeout(ROUTE_CHECK_TIMEOUT_MS))
}
