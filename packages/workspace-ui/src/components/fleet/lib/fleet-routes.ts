import { routeKindLabel, type RouteState } from '@solus/client-core/host-route-control'
import type { RouteKind } from '@solus/contracts/host-routes'
import type { Point } from './fleet-model'


export interface WireRoute {
  url: string
  kind: RouteKind
  state: RouteState | null
  stateText: string | null
}

export interface RouteWireStyle {
  color: string
  width: number | null
  dash: string | null
  crawls: boolean
  markBorder: 'solid' | 'dashed' | 'dotted'
  badge: 'refused' | 'blocked' | null
}

const ERROR = 'var(--solus-status-error)'
const QUIET = 'var(--hairline-strong)'

export const ROUTE_WIRE_STYLES = {
  'in-use': { color: 'color-mix(in oklch, var(--success) 80%, transparent)', width: null, dash: null, crawls: false, markBorder: 'solid', badge: null },
  standby: { color: QUIET, width: 1, dash: null, crawls: false, markBorder: 'solid', badge: null },
  connecting: { color: 'var(--warning)', width: 1.25, dash: '1 4', crawls: true, markBorder: 'dotted', badge: null },
  'not-in-use': { color: QUIET, width: 1, dash: '4 4', crawls: false, markBorder: 'dashed', badge: null },
  'not-answering': { color: `color-mix(in oklch, ${ERROR} 70%, transparent)`, width: 1.25, dash: '6 3', crawls: false, markBorder: 'dashed', badge: null },
  refused: { color: ERROR, width: 1.25, dash: '8 3 1 3', crawls: false, markBorder: 'dashed', badge: 'refused' },
  'different-server': { color: ERROR, width: 1.25, dash: '8 3 1 3 1 3', crawls: false, markBorder: 'dashed', badge: 'refused' },
  blocked: { color: QUIET, width: 1, dash: '1 6', crawls: false, markBorder: 'dotted', badge: 'blocked' },
} satisfies Record<RouteState, RouteWireStyle>

export function routeWireStyle(state: RouteState | null): RouteWireStyle {
  return ROUTE_WIRE_STYLES[state ?? 'standby']
}

export const MAX_WIRES = 4

export interface RouteWire {
  route: WireRoute
  from: Point
  to: Point
  mark: Point
}

export interface FannedRoutes {
  wires: RouteWire[]
  hidden: WireRoute[]
}

const isQuiet = (route: WireRoute) => route.state === 'standby' || route.state === 'not-in-use'

export function fanRoutes(routes: readonly WireRoute[], from: Point, to: Point, spread: { start: number; end: number }): FannedRoutes {
  const active = routes.filter((route) => !isQuiet(route))
  const shown = (active.length ? active : routes.slice(0, 1)).slice(0, MAX_WIRES)
  const wires = shown.map((route, index) => {
    const offset = index - (shown.length - 1) / 2
    const start = { x: from.x, y: from.y + offset * spread.start }
    const end = { x: to.x, y: to.y + offset * spread.end }
    return { route, from: start, to: end, mark: curvePoint(start, end, 0.84 - index * 0.08) }
  })
  return { wires, hidden: routes.filter((route) => !shown.includes(route)) }
}

export function curvePoint(from: Point, to: Point, t: number): Point {
  const middle = (from.x + to.x) / 2
  const u = 1 - t
  const x = u * u * u * from.x + 3 * u * u * t * middle + 3 * u * t * t * middle + t * t * t * to.x
  const y = u * u * u * from.y + 3 * u * u * t * from.y + 3 * u * t * t * to.y + t * t * t * to.y
  return { x, y }
}

export function routeWireLabel(route: WireRoute): string {
  return `${routeKindLabel(route.kind)} · ${route.url}${route.stateText ? `: ${route.stateText}` : ''}`
}
