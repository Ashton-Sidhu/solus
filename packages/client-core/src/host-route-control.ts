import { carriesTokenInClear, dialChoicesOf, orderedRoutes, routeBlock, routeForUrl, routesForMachine, type HostRoute, type RouteBlock, type RouteKind } from '@solus/contracts/host-routes'
import type { MachineKind } from '@solus/contracts/uplink'
import { newHealthNonce } from '@solus/contracts/host-identity'
import { answersAsSavedHost, type SavedHostIdentity } from './host-link'
import { readHostHealth } from './host-http'
import type { HostReadinessState } from './host-readiness'
import { normalizeServerUrl } from './pairing'


export interface RouteHolder {
  routes: HostRoute[]
  routeOrder?: string[]
  tokenPairedOverHttps?: boolean
  uplink?: { kind?: MachineKind }
}

export interface RouteRow {
  url: string
  kind: RouteKind
  isLearned: boolean
  canRemove: boolean
  block: RouteBlock | null
}

export interface RouteViewer {
  clientOrigin: string
  localHostId?: string | null
}

const REMOVABLE_SOURCES: ReadonlySet<string> = new Set(['user', 'pairing'])

export function routeRows(holder: RouteHolder, viewer: RouteViewer): RouteRow[] {
  const routes = routesForMachine(holder.routes, holder.uplink?.kind)
  const rows = orderedRoutes(routes, holder.routeOrder).map((route): RouteRow => ({
    url: route.url,
    kind: route.kind,
    isLearned: routes.some((other) => other.url === route.url && !REMOVABLE_SOURCES.has(other.source ?? 'pairing')),
    canRemove: false,
    block: routeBlock(route, viewer.clientOrigin, viewer.localHostId ?? null, dialChoicesOf(holder)),
  }))
  if (holder.uplink?.kind === 'cloud') return rows
  return rows.map((row) => ({ ...row, canRemove: !row.isLearned && rows.some((other) => other.url !== row.url && !other.block) }))
}

export type RouteState = 'in-use' | 'connecting' | 'standby' | 'refused' | 'different-server' | 'not-answering' | 'not-in-use' | 'blocked'

export function routeState(row: RouteRow, dialedUrl: string | null, readiness: HostReadinessState): RouteState {
  if (row.block) return 'blocked'
  const isDialed = row.url === dialedUrl
  switch (readiness.readiness) {
    case 'ready': return isDialed ? 'in-use' : 'standby'
    case 'checking':
    case 'reconnecting': return isDialed ? 'connecting' : 'not-in-use'
    case 'refused':
      if (!isDialed) return 'not-in-use'
      return readiness.refusedReason === 'identity-mismatch' ? 'different-server' : 'refused'
    case 'unreachable': return 'not-answering'
    case 'gone': return 'not-in-use'
  }
}

export function routeStateText(state: RouteState, row: Pick<RouteRow, 'block'>): string {
  switch (state) {
    case 'in-use': return 'In use'
    case 'connecting': return 'Connecting'
    case 'standby': return 'Standby'
    case 'refused': return 'Sign-in refused'
    case 'different-server': return 'Different server'
    case 'not-answering': return 'Not answering'
    case 'not-in-use': return 'Not in use'
    case 'blocked': return row.block ? routeBlockText(row.block) : 'Not used'
  }
}

export function routeInUse(rows: readonly RouteRow[], dialedUrl: string | null, isReady: boolean): string | null {
  return isReady && rows.some((row) => row.url === dialedUrl) ? dialedUrl : null
}

export function withUserRoute<Holder extends RouteHolder>(holder: Holder, url: string, now: number): Holder {
  return { ...holder, routes: [...holder.routes, { ...routeForUrl(url), source: 'user', seenAt: now }] }
}

export function withoutRoute<Holder extends RouteHolder>(holder: Holder, url: string): Holder {
  const next: Holder = { ...holder, routes: holder.routes.filter((route) => route.url !== url) }
  if (holder.routeOrder) next.routeOrder = holder.routeOrder.filter((ordered) => ordered !== url)
  return next
}

export function withRouteMoved<Holder extends RouteHolder>(holder: Holder, url: string, step: -1 | 1): Holder {
  const urls = orderedRoutes(routesForMachine(holder.routes, holder.uplink?.kind), holder.routeOrder).map((route) => route.url)
  const from = urls.indexOf(url)
  const to = from + step
  if (from === -1 || to < 0 || to >= urls.length) return holder
  urls[from] = urls[to]!
  urls[to] = url
  return { ...holder, routeOrder: urls }
}

export type NewRouteRefusal =
  | 'invalid-address'
  | 'managed-host'
  | 'already-saved'
  | 'mixed-content'
  | 'token-in-clear'
  | 'no-identity-key'
  | 'no-answer'
  | 'another-host'

export type NewRouteCheck = { ok: true; url: string } | { ok: false; refusal: NewRouteRefusal }

export function routeUrlFromInput(input: string): string | null {
  const trimmed = input.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) return null
  try {
    const url = new URL(normalizeServerUrl(trimmed))
    if (url.username || url.password || !url.hostname) return null
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
  } catch {
    return null
  }
}

export interface NewRouteInput {
  address: string
  holder: RouteHolder
  identity: SavedHostIdentity
  viewer: RouteViewer
  signal: AbortSignal
  nonce?: () => string
}

export async function checkRouteToAdd(fetchImpl: typeof fetch, input: NewRouteInput): Promise<NewRouteCheck> {
  const { holder, identity, viewer, signal } = input
  const url = routeUrlFromInput(input.address)
  if (!url) return { ok: false, refusal: 'invalid-address' }
  if (holder.uplink?.kind === 'cloud') return { ok: false, refusal: 'managed-host' }
  if (holder.routes.some((route) => route.url === url)) return { ok: false, refusal: 'already-saved' }
  if (viewer.clientOrigin.startsWith('https:') && url.startsWith('http:')) return { ok: false, refusal: 'mixed-content' }
  if (holder.tokenPairedOverHttps && carriesTokenInClear(routeForUrl(url))) return { ok: false, refusal: 'token-in-clear' }
  if (!identity.identityKey) return { ok: false, refusal: 'no-identity-key' }
  const route = { url, source: 'user' as const }
  if (await answersAsSavedHost(fetchImpl, route, identity, signal, input.nonce ?? newHealthNonce)) return { ok: true, url }
  const health = await readHostHealth(fetchImpl, url, signal)
  return { ok: false, refusal: health ? 'another-host' : 'no-answer' }
}

export function newRouteRefusalText(refusal: NewRouteRefusal): string {
  switch (refusal) {
    case 'invalid-address': return 'Enter an address that starts with http:// or https://, or a host and port.'
    case 'managed-host': return 'Solus Cloud sets how this host is reached.'
    case 'already-saved': return 'This host already has that address.'
    case 'mixed-content': return 'This page uses HTTPS, so the browser blocks an http:// address.'
    case 'token-in-clear': return 'This device paired over HTTPS, so its token does not travel over plain HTTP. Use an https:// address.'
    case 'no-identity-key': return 'Connect to this host once first, so Solus can check that the address is the same host.'
    case 'no-answer': return 'Nothing answered at that address.'
    case 'another-host': return 'That address answered, but not as this host.'
  }
}

export function routeKindLabel(kind: RouteKind): string {
  switch (kind) {
    case 'forwarded': return 'SSH forward'
    case 'lan': return 'Local network'
    case 'tailnet': return 'Tailscale'
    case 'vpn': return 'VPN'
    case 'public': return 'Public address'
    case 'tunnel': return 'Solus Cloud'
  }
}

export function routeBlockText(block: RouteBlock): string {
  switch (block) {
    case 'mixed-content': return 'Blocked: this page uses HTTPS.'
    case 'other-machine': return 'Works only from the machine that holds the forward.'
    case 'token-in-clear': return 'Not used: this device paired over HTTPS.'
  }
}
