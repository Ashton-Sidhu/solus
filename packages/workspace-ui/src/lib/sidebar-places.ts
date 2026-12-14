import type { PersonalSettings } from '@solus/contracts/settings'
import { isSamePin, type SidebarAppPin } from '@solus/client-core/sidebar-apps'
export { isSamePin, isAppPinned, withAppPinned, type SidebarAppPin } from '@solus/client-core/sidebar-apps'


export type SidebarPlacesLayout = PersonalSettings['sidebarPlaces']

export const SIDEBAR_PLACES = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'projects', label: 'Projects' },
  { id: 'automations', label: 'Automations' },
  { id: 'insights', label: 'Insights' },
  { id: 'prs', label: 'Pull requests' },
  { id: 'tasks', label: 'Issues' },
  { id: 'browser', label: 'Browser' },
  { id: 'search', label: 'Search' },
] as const

export type SidebarPlaceId = (typeof SIDEBAR_PLACES)[number]['id']
export type SidebarPlace = (typeof SIDEBAR_PLACES)[number]

export type SidebarPlacesMenuTarget =
  | { kind: 'place'; id: SidebarPlaceId; label: string; above: SidebarPlaceId | null; below: SidebarPlaceId | null }
  | { kind: 'app'; pin: SidebarAppPin; label: string; above: SidebarAppPin | null; below: SidebarAppPin | null }

export function orderedPlaces(layout: SidebarPlacesLayout): SidebarPlace[] {
  const rank = (place: SidebarPlace) => {
    const index = layout.order.indexOf(place.id)
    return index === -1 ? layout.order.length + SIDEBAR_PLACES.indexOf(place) : index
  }
  return [...SIDEBAR_PLACES].sort((a, b) => rank(a) - rank(b))
}

export function isPlaceShown(layout: SidebarPlacesLayout, id: SidebarPlaceId): boolean {
  return !layout.hidden.includes(id)
}

export function shownPlaces(layout: SidebarPlacesLayout, hiddenOnDevice: readonly string[] = []): SidebarPlace[] {
  return orderedPlaces(layout).filter((place) => isPlaceShown(layout, place.id) && !hiddenOnDevice.includes(place.id))
}

export function withPlaceShown(layout: SidebarPlacesLayout, id: SidebarPlaceId, shown: boolean): SidebarPlacesLayout {
  const hidden = layout.hidden.filter((hiddenId) => hiddenId !== id)
  return { order: [...layout.order], hidden: shown ? hidden : [...hidden, id] }
}

export function withPlaceMoved(layout: SidebarPlacesLayout, id: SidebarPlaceId, target: SidebarPlaceId): SidebarPlacesLayout {
  const known = new Set<string>(SIDEBAR_PLACES.map((place) => place.id))
  const order = movedOnto(orderedPlaces(layout).map((place) => place.id), id, target, (a, b) => a === b)
  return { order: [...order, ...layout.order.filter((placeId) => !known.has(placeId))], hidden: [...layout.hidden] }
}

export function isPlacesLayoutChanged(layout: SidebarPlacesLayout): boolean {
  return layout.hidden.length > 0 || orderedPlaces(layout).some((place, index) => place !== SIDEBAR_PLACES[index])
}


export function appPinOf(serverId: string, appId: string, host: { id: string; hostId?: string } | null): SidebarAppPin {
  return { host: host?.hostId || serverId, appId }
}

export function withAppMoved(pins: readonly SidebarAppPin[], pin: SidebarAppPin, target: SidebarAppPin): SidebarAppPin[] {
  return movedOnto(pins, pin, target, isSamePin).map((moved) => ({ ...moved }))
}

export function pinnedRows<Row extends { serverId: string; app: { id: string } }>(
  pins: readonly SidebarAppPin[],
  rows: readonly Row[],
  pinOfRow: (row: Row) => SidebarAppPin,
): { pin: SidebarAppPin; row: Row }[] {
  return pins.flatMap((pin) => {
    const row = rows.find((candidate) => isSamePin(pinOfRow(candidate), pin))
    return row ? [{ pin, row }] : []
  })
}

export function placeMenuTarget(shown: readonly SidebarPlace[], index: number): SidebarPlacesMenuTarget | null {
  const place = shown[index]
  if (!place) return null
  return { kind: 'place', id: place.id, label: place.label, above: shown[index - 1]?.id ?? null, below: shown[index + 1]?.id ?? null }
}

export function appMenuTarget(pinned: readonly { pin: SidebarAppPin; label: string }[], index: number): SidebarPlacesMenuTarget | null {
  const app = pinned[index]
  if (!app) return null
  return { kind: 'app', pin: app.pin, label: app.label, above: pinned[index - 1]?.pin ?? null, below: pinned[index + 1]?.pin ?? null }
}


export function insertionIndex(buttons: readonly { top: number; bottom: number }[], pointerY: number): number {
  return buttons.filter((button) => (button.top + button.bottom) / 2 < pointerY).length
}

export function dropLineY(buttons: readonly { top: number; bottom: number }[], insertion: number): number | null {
  const below = buttons[insertion]
  const above = buttons[insertion - 1]
  if (below && above) return (above.bottom + below.top) / 2
  if (below) return below.top - 2
  return above ? above.bottom + 2 : null
}

export function dropTargetAt<T>(shown: readonly T[], from: number, insertion: number): T | null {
  if (from === -1) return null
  if (insertion > from + 1) return shown[Math.min(insertion, shown.length) - 1] ?? null
  if (insertion < from) return shown[insertion] ?? null
  return null
}

function movedOnto<T>(list: readonly T[], item: T, target: T, same: (a: T, b: T) => boolean): T[] {
  const from = list.findIndex((candidate) => same(candidate, item))
  const to = list.findIndex((candidate) => same(candidate, target))
  if (from === -1 || to === -1 || from === to) return [...list]
  const next = list.filter((_, index) => index !== from)
  next.splice(to, 0, list[from])
  return next
}
