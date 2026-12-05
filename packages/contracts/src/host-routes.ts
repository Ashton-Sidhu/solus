import { z } from 'zod'
import type { MachineKind } from './uplink'

export const routeKindSchema = z.enum(['forwarded', 'lan', 'tailnet', 'vpn', 'public', 'tunnel'])
export type RouteKind = z.infer<typeof routeKindSchema>

export const routeSourceSchema = z.enum(['directory', 'host', 'discovery', 'pairing', 'ssh', 'page', 'user'])
export type RouteSource = z.infer<typeof routeSourceSchema>

export const hostRouteSchema = z.object({
  kind: routeKindSchema,
  url: z.string().min(1),
  viaHostId: z.string().min(1).optional(),
  source: routeSourceSchema.optional(),
  seenAt: z.number().optional(),
})
export type HostRoute = z.infer<typeof hostRouteSchema>

export function routesForMachine(routes: readonly HostRoute[], kind?: MachineKind): HostRoute[] {
  return routes.filter((route) => kind !== 'cloud' || route.kind === 'tunnel')
}

export const LEARNED_ROUTE_TTL_MS = 30 * 24 * 60 * 60 * 1000

const EXPIRING_SOURCES: ReadonlySet<RouteSource> = new Set(['host', 'discovery'])

export function mergeRoutes(current: readonly HostRoute[], incoming: readonly HostRoute[], source: RouteSource, now: number): HostRoute[] {
  const kept = current.filter((route) => {
    const routeSource = route.source ?? 'pairing'
    if (routeSource === source) return false
    return !EXPIRING_SOURCES.has(routeSource) || now - (route.seenAt ?? 0) < LEARNED_ROUTE_TTL_MS
  })
  const added = incoming.map((route): HostRoute => ({ ...route, source, seenAt: now }))
  return [...added, ...kept]
}

const READ_REFRESH_MS = 24 * 60 * 60 * 1000

export function withReadRoutes(routes: readonly HostRoute[], incoming: readonly HostRoute[], source: RouteSource, now: number): HostRoute[] | null {
  const current = routesFrom(routes, source)
  const isSame = current.length === incoming.length
    && incoming.every((route) => current.some((kept) => kept.url === route.url && kept.kind === route.kind))
    && current.every((kept) => now - (kept.seenAt ?? 0) < READ_REFRESH_MS)
  return isSame ? null : mergeRoutes(routes, incoming, source, now)
}

export function routesFrom(routes: readonly HostRoute[], source: RouteSource): HostRoute[] {
  return routes.filter((route) => (route.source ?? 'pairing') === source)
}

export function routeKindForUrl(url: string): RouteKind {
  let hostname: string
  try {
    hostname = new URL(url).hostname.toLowerCase()
  } catch {
    return 'lan'
  }
  if (hostname.endsWith('.ts.net')) return 'tailnet'
  if (isSharedAddress(hostname)) return 'vpn'
  return isLocalNetworkName(hostname) ? 'lan' : 'public'
}

export function routeForUrl(url: string, onTailnet = false): HostRoute {
  return { kind: onTailnet ? 'tailnet' : routeKindForUrl(url), url }
}

export function isEncryptedRouteUrl(url: string, kind: RouteKind = routeKindForUrl(url)): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'https:' || parsed.protocol === 'wss:') return true
  return ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) || kind === 'tailnet'
}

function ipv4Parts(hostname: string): number[] | null {
  const parts = hostname.split('.').map(Number)
  return parts.length === 4 && parts.every((part) => Number.isInteger(part)) ? parts : null
}

function isSharedAddress(hostname: string): boolean {
  const parts = ipv4Parts(hostname)
  return !!parts && parts[0] === 100 && parts[1]! >= 64 && parts[1]! <= 127
}

function isLoopbackName(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || ipv4Parts(hostname)?.[0] === 127
}

const LOCAL_NETWORK_SUFFIX = /\.(local|lan|home|internal|intranet|home\.arpa)$/

function isLocalNetworkName(hostname: string): boolean {
  if (isLoopbackName(hostname) || LOCAL_NETWORK_SUFFIX.test(hostname)) return true
  if (hostname.startsWith('[')) return /^\[(f[cd]|fe[89ab])/.test(hostname)
  const parts = ipv4Parts(hostname)
  if (!parts) return !hostname.includes('.')
  const first = parts[0]!
  const second = parts[1]!
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168) || (first === 169 && second === 254)
}

const KIND_ORDER = { forwarded: 0, lan: 1, tailnet: 2, vpn: 2, public: 3, tunnel: 4 } satisfies Record<RouteKind, number>

export function carriesTokenInClear(route: Pick<HostRoute, 'kind' | 'url'>): boolean {
  if (!route.url.startsWith('http:') || route.kind === 'tailnet' || route.kind === 'forwarded') return false
  try {
    return !isLoopbackName(new URL(route.url).hostname.toLowerCase())
  } catch {
    return true
  }
}

export type RouteBlock = 'mixed-content' | 'other-machine' | 'token-in-clear'

export interface DialChoices {
  order?: readonly string[]
  tokenPairedOverHttps?: boolean
}

export function dialChoicesOf(host: { routeOrder?: readonly string[]; tokenPairedOverHttps?: boolean }): DialChoices {
  return { order: host.routeOrder, tokenPairedOverHttps: host.tokenPairedOverHttps }
}

export function routeBlock(route: HostRoute, clientOrigin: string, localHostId: string | null = null, choices: DialChoices = {}): RouteBlock | null {
  if (clientOrigin.startsWith('https:') && route.url.startsWith('http:')) return 'mixed-content'
  if (route.kind === 'forwarded' && (!localHostId || route.viaHostId !== localHostId)) return 'other-machine'
  if (choices.tokenPairedOverHttps && carriesTokenInClear(route)) return 'token-in-clear'
  return null
}

function distinctRoutes(routes: readonly HostRoute[]): HostRoute[] {
  const byUrl = new Map<string, HostRoute>()
  for (const route of routes) {
    const seen = byUrl.get(route.url)
    if (!seen) byUrl.set(route.url, route)
    else if (route.source === 'host') byUrl.set(route.url, { ...seen, kind: route.kind })
  }
  return [...byUrl.values()]
}

export function orderedRoutes(routes: readonly HostRoute[], order: readonly string[] = []): HostRoute[] {
  const distinct = distinctRoutes(routes)
    .map((route, index) => ({ route, index }))
    .sort((a, b) => KIND_ORDER[a.route.kind] - KIND_ORDER[b.route.kind] || a.index - b.index)
    .map(({ route }) => route)
  const byUrl = new Map(distinct.map((route) => [route.url, route]))
  const ordered = order.flatMap((url) => byUrl.get(url) ?? [])
  for (const route of distinct) {
    if (order.includes(route.url)) continue
    const next = ordered.findIndex((other) => KIND_ORDER[other.kind] > KIND_ORDER[route.kind])
    ordered.splice(next === -1 ? ordered.length : next, 0, route)
  }
  return ordered
}

export function dialableRoutes(routes: readonly HostRoute[], clientOrigin: string, localHostId: string | null = null, choices: DialChoices = {}): HostRoute[] {
  return orderedRoutes(routes, choices.order).filter((route) => !routeBlock(route, clientOrigin, localHostId, choices))
}

export function listedRoutes(routes: readonly HostRoute[]): HostRoute[] {
  return routes.filter((route) => route.source !== 'directory' && route.source !== 'user')
}

export const ROUTE_CHECK_TIMEOUT_MS = 2_500
export const EARLIER_ROUTE_GRACE_MS = 300
export const EARLIER_ROUTE_RECHECK_MS = 60_000
export const ROUTE_HOLD_BACK_MS = 300_000

export type RouteCheck = (url: string, signal: AbortSignal) => Promise<boolean>

interface RouteChoiceOptions {
  preferSavedOrder?: boolean
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
}

export function chooseRoute(routes: readonly HostRoute[], check: RouteCheck, options: RouteChoiceOptions = {}): Promise<HostRoute | null> {
  const setTimeoutFn = options.setTimeoutFn ?? setTimeout
  const clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout
  if (routes.length === 0) return Promise.resolve(null)
  return new Promise((resolve) => {
    const controller = new AbortController()
    const answers: (boolean | undefined)[] = routes.map(() => undefined)
    let graceTimer: ReturnType<typeof setTimeout> | null = null
    let settled = false
    const settle = (route: HostRoute | null) => {
      if (settled) return
      settled = true
      clearTimeoutFn(timeout)
      if (graceTimer) clearTimeoutFn(graceTimer)
      controller.abort()
      resolve(route)
    }
    const settleBestAnswer = () => settle(routes[answers.indexOf(true)] ?? null)
    const timeout = setTimeoutFn(settleBestAnswer, ROUTE_CHECK_TIMEOUT_MS)
    const decide = () => {
      const best = answers.findIndex((answer) => answer !== false)
      if (best === -1) settle(null)
      else if (answers[best]) settle(routes[best]!)
      else if (!options.preferSavedOrder && !graceTimer && answers.includes(true)) {
        graceTimer = setTimeoutFn(settleBestAnswer, EARLIER_ROUTE_GRACE_MS)
      }
    }
    routes.forEach((route, index) => {
      void check(route.url, controller.signal).catch(() => false).then((answer) => {
        if (settled) return
        answers[index] = answer
        decide()
      })
    })
  })
}

export async function earlierRouteBack(routes: readonly HostRoute[], currentUrl: string, check: RouteCheck, options: RouteChoiceOptions = {}): Promise<HostRoute | null> {
  const current = routes.findIndex((route) => route.url === currentUrl)
  return current > 0 ? chooseRoute(routes.slice(0, current), check, options) : null
}
