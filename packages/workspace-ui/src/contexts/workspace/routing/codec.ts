import { makePane, type Location, type PaneEntry } from './location'
import { CHAT_ROUTE, parseRef, ROUTES, serializeRef, surfaceKey, type RouteRef } from './route-registry'


const SURFACE_SEPARATOR = '!'

function decode(text: string): string | null {
  try {
    return decodeURIComponent(text)
  } catch {
    return null
  }
}

function encodePath(text: string): string {
  return text.split('/').map((segment) => encodeURIComponent(segment).replaceAll('%40', '@')).join('/')
}

export function serializeSurfaces(surfaces: readonly RouteRef[]): string {
  return surfaces.map(serializeRef).join(SURFACE_SEPARATOR)
}

export function parseSurfaces(text: string): RouteRef[] {
  const surfaces: RouteRef[] = []
  for (const part of text.split(SURFACE_SEPARATOR)) {
    const ref = part ? parseRef(part) : null
    if (!ref || (ref.name === 'chat' && !ref.params.sessionId)) continue
    surfaces.push(ref)
  }
  return surfaces
}

export function serializeLocation(location: Location): string {
  const [leading, companion] = location.panes
  const params = new URLSearchParams()
  const destination = leading.surfaces[0] ?? CHAT_ROUTE
  if (location.settings && serializeRef(destination) !== serializeRef(CHAT_ROUTE)) {
    params.set('from', serializeRef(destination))
  }
  if (companion) {
    params.set('p', serializeSurfaces(companion.surfaces))
    if (companion.activeSurfaceIndex !== companion.surfaces.length - 1) {
      params.set('a', String(companion.activeSurfaceIndex))
    }
  }
  if (companion && location.focusedPaneId === companion.id) params.set('f', '1')
  const query = params.toString()
  return `/${encodePath(serializeRef(location.settings ?? destination))}${query ? `?${query}` : ''}`
}

interface ParsedLocationPath {
  destination: RouteRef
  settings?: RouteRef<'settings'>
  surface?: RouteRef
}

function parseLocationPath(path: string, from: string | null): ParsedLocationPath {
  const decodedPath = decode(path.replace(/^\//, ''))
  const pathRef = decodedPath === null ? null : parseRef(decodedPath)
  if (!pathRef) return { destination: CHAT_ROUTE }
  if (pathRef.name === 'settings') {
    const background = from ? parseRef(from) : null
    const destination = background && background.name !== 'settings' && ROUTES[background.name].placement !== 'surface'
      ? background
      : CHAT_ROUTE
    return { destination, settings: pathRef }
  }
  if (ROUTES[pathRef.name].placement === 'surface') return { destination: CHAT_ROUTE, surface: pathRef }
  return { destination: pathRef }
}

export function parseLocation(text: string): Location {
  const [path, query] = text.replace(/^#/, '').split('?')
  const params = new URLSearchParams(query ?? '')
  const { destination, settings, surface } = parseLocationPath(path, params.get('from'))
  const leading = makePane([destination])
  const panes: PaneEntry[] = [leading]

  const surfaces = parseSurfaces(params.get('p') ?? '')
  if (surface && !surfaces.some((entry) => surfaceKey(entry) === surfaceKey(surface))) {
    surfaces.push(surface)
  }
  if (surfaces.length > 0) {
    const active = Number(params.get('a') ?? surfaces.length - 1)
    const activeIndex = Number.isInteger(active) && active >= 0 && active < surfaces.length
      ? active
      : surfaces.length - 1
    panes.push(makePane(surfaces, activeIndex))
  }

  const focused = (params.get('f') === '1' || surface) && panes[1] ? panes[1] : leading
  return { panes, focusedPaneId: focused.id, settings }
}

export function serializeRoute(ref: RouteRef): string {
  return `/${encodePath(serializeRef(ref))}`
}

export function parseRoute(text: string): RouteRef | null {
  const decoded = decode(text.replace(/^#/, '').replace(/^\//, '').split('?')[0])
  return decoded === null ? null : parseRef(decoded)
}
