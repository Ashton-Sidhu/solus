import { CHAT_ROUTE, ROUTES, sameRoute, surfaceKey, type RouteRef } from './route-registry'


export type PaneId = string

export interface PaneEntry {
  id: PaneId
  surfaces: RouteRef[]
  activeSurfaceIndex: number
  defaultSize?: number
}

export interface Location {
  settings?: RouteRef<'settings'>
  panes: PaneEntry[]
  focusedPaneId: PaneId
}

export type OpenTarget = 'leading' | 'companion'

export interface SurfaceOpenOptions {
  background?: boolean
  inPlace?: boolean
}

let paneSequence = 0

export function newPaneId(): PaneId {
  paneSequence += 1
  return `pane_${paneSequence}`
}

export function makePane(surfaces: RouteRef[], activeSurfaceIndex = surfaces.length - 1): PaneEntry {
  return { id: newPaneId(), surfaces, activeSurfaceIndex: Math.max(0, activeSurfaceIndex) }
}

export function initialLocation(): Location {
  const leading = makePane([CHAT_ROUTE])
  return { panes: [leading], focusedPaneId: leading.id }
}

export function activeSurface(pane: PaneEntry): RouteRef | null {
  return pane.surfaces[pane.activeSurfaceIndex] ?? null
}

export function destinationOf(location: Location): RouteRef {
  return location.panes[0].surfaces[0] ?? CHAT_ROUTE
}

export function companionOf(location: Location): PaneEntry | null {
  return location.panes[1] ?? null
}

export function paneById(location: Location, paneId: PaneId): PaneEntry | null {
  return location.panes.find((pane) => pane.id === paneId) ?? null
}

export function focusedPane(location: Location): PaneEntry {
  return paneById(location, location.focusedPaneId) ?? location.panes[0]
}

export function targetFor(ref: RouteRef, requested?: OpenTarget): OpenTarget {
  const placement = ROUTES[ref.name].placement
  if (placement === 'destination') return 'leading'
  if (placement === 'surface') return 'companion'
  return requested ?? 'leading'
}

export function openDestination(location: Location, ref: RouteRef): PaneEntry {
  const leading = location.panes[0]
  if (!sameRoute(leading.surfaces[0] ?? null, ref)) leading.surfaces.splice(0, leading.surfaces.length, ref)
  leading.activeSurfaceIndex = 0
  location.focusedPaneId = leading.id
  return leading
}

export function openSurface(location: Location, ref: RouteRef, opts: SurfaceOpenOptions = {}): PaneEntry {
  const key = surfaceKey(ref)
  const leading = location.panes[0]
  const destination = leading.surfaces[0]
  if (destination && surfaceKey(destination) === key) {
    if (!opts.background) location.focusedPaneId = leading.id
    return leading
  }

  let companion = companionOf(location)
  if (!companion) {
    companion = makePane([])
    companion.defaultSize = defaultSizeFor(ref)
    location.panes.push(companion)
  }

  const existing = companion.surfaces.findIndex((surface) => surfaceKey(surface) === key)
  if (opts.inPlace && existing === -1 && companion.surfaces.length > 0) {
    companion.surfaces[companion.activeSurfaceIndex] = ref
  } else if (existing !== -1) {
    if (!sameRoute(companion.surfaces[existing], ref)) companion.surfaces[existing] = ref
    if (!opts.background) companion.activeSurfaceIndex = existing
  } else {
    const isEmpty = companion.surfaces.length === 0
    const index = isEmpty ? 0 : companion.activeSurfaceIndex + 1
    companion.surfaces.splice(index, 0, ref)
    if (isEmpty || !opts.background) companion.activeSurfaceIndex = index
  }
  if (!opts.background) location.focusedPaneId = companion.id
  return companion
}

export function closeSurface(location: Location, index: number): void {
  const companion = companionOf(location)
  if (!companion || index < 0 || index >= companion.surfaces.length) return
  companion.surfaces.splice(index, 1)
  if (companion.surfaces.length === 0) {
    closeCompanion(location)
    return
  }
  if (index < companion.activeSurfaceIndex || companion.activeSurfaceIndex >= companion.surfaces.length) {
    companion.activeSurfaceIndex -= 1
  }
}

export function closeSurfacesWhere(location: Location, shouldClose: (ref: RouteRef, index: number) => boolean): void {
  const companion = companionOf(location)
  if (!companion) return
  for (let index = companion.surfaces.length - 1; index >= 0; index -= 1) {
    if (shouldClose(companion.surfaces[index], index)) closeSurface(location, index)
    if (!companionOf(location)) return
  }
}

export function activateSurface(location: Location, index: number): void {
  const companion = companionOf(location)
  if (!companion || index < 0 || index >= companion.surfaces.length) return
  companion.activeSurfaceIndex = index
}

export function closeCompanion(location: Location): void {
  if (location.panes.length < 2) return
  location.panes.splice(1, location.panes.length - 1)
  location.focusedPaneId = location.panes[0].id
}

export function showStrip(location: Location, surfaces: RouteRef[], activeSurfaceIndex: number): PaneEntry | null {
  closeCompanion(location)
  if (surfaces.length === 0) return null
  const companion = makePane(surfaces.slice(), Math.min(activeSurfaceIndex, surfaces.length - 1))
  companion.defaultSize = defaultSizeFor(surfaces[0])
  location.panes.push(companion)
  return companion
}

export function applyLocation(location: Location, next: Location): void {
  location.settings = next.settings
  for (let i = 0; i < next.panes.length; i += 1) {
    const incoming = next.panes[i]
    const current = location.panes[i]
    if (!current) {
      location.panes.push(makePane(incoming.surfaces.slice(), incoming.activeSurfaceIndex))
      continue
    }
    const sameSurfaces = current.surfaces.length === incoming.surfaces.length
      && current.surfaces.every((surface, index) => sameRoute(surface, incoming.surfaces[index]))
    if (!sameSurfaces) current.surfaces.splice(0, current.surfaces.length, ...incoming.surfaces)
    if (current.activeSurfaceIndex !== incoming.activeSurfaceIndex) {
      current.activeSurfaceIndex = incoming.activeSurfaceIndex
    }
  }
  if (location.panes.length > next.panes.length) {
    location.panes.splice(next.panes.length, location.panes.length - next.panes.length)
  }
  const focusIndex = next.panes.findIndex((pane) => pane.id === next.focusedPaneId)
  location.focusedPaneId = location.panes[Math.max(focusIndex, 0)]?.id ?? location.panes[0].id
}

function defaultSizeFor(ref: RouteRef): number | undefined {
  const weight = ROUTES[ref.name].defaultWeight
  return weight === undefined ? undefined : Math.round(weight * 100)
}
