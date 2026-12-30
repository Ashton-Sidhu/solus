import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { Via } from '@solus/contracts/analytics-events'
import type { IpcContext } from '@solus/contracts/types'
import type { PrReviewTarget } from '@solus/contracts/providers'
import type { HostApi } from '@solus/client-core/host-api'
import { track } from '../../../lib/analytics'
import { parseLocation, parseSurfaces, serializeLocation, serializeSurfaces } from './codec'
import { BrowserRouteHistory, MemoryRouteHistory, type RouteHistory } from './route-history'
import {
  activateSurface,
  activeSurface,
  applyLocation,
  closeCompanion,
  closeSurface,
  closeSurfacesWhere,
  companionOf,
  destinationOf,
  focusedPane,
  initialLocation,
  openDestination,
  openSurface,
  paneById,
  showStrip,
  targetFor,
  type Location,
  type OpenTarget,
  type PaneEntry,
  type PaneId,
} from './location'
import {
  CHAT_ROUTE,
  ROUTES,
  serializeRef,
  surfaceKey,
  type RouteName,
  type RouteParams,
  type RouteRef,
} from './route-registry'

export interface NavigateOptions {
  target?: OpenTarget
  background?: boolean
  inPlace?: boolean
  automatic?: boolean
  replace?: boolean
  via?: Via
}

export interface StoredStrip {
  surfaces: RouteRef[]
  activeSurfaceIndex: number
  isOpen: boolean
}

export interface PersistedStrip {
  destinationKey: string
  surfaces: string
  activeSurfaceIndex: number
  isOpen: boolean
}

const MAX_HISTORY_ENTRIES = 50
const MAX_RESOLVED_PAYLOADS = 16

export class RouterStore {
  location = $state<Location>(initialLocation())

  navigationEpoch = $state(0)

  leadingHome: () => RouteRef = () => CHAT_ROUTE

  canReturnTo: (ref: RouteRef) => boolean = () => true

  poolDestinationKey: () => string | null = () => null

  onLocationChanged: () => void = () => {}

  private strips = new SvelteMap<string, StoredStrip>()
  private unreadSurfaceKeys = new SvelteSet<string>()
  private shownDestinationKey: string
  private history: RouteHistory
  private historyRevision = $state(0)
  private detachHistory: (() => void) | null = null
  private resolved = new SvelteMap<string, PrReviewTarget>()
  private resolving = new Map<string, Promise<PrReviewTarget>>()

  constructor(history: RouteHistory = new MemoryRouteHistory('/chat', MAX_HISTORY_ENTRIES)) {
    this.history = history
    applyLocation(this.location, parseLocation(history.current()))
    this.shownDestinationKey = this.destinationKeyFor(this.destination)
    this.attachHistory(history)
  }


  get panes(): PaneEntry[] {
    return this.location.panes
  }

  get leadingPane(): PaneEntry {
    return this.location.panes[0]
  }

  get destination(): RouteRef {
    return destinationOf(this.location)
  }

  get companionPane(): PaneEntry | null {
    return companionOf(this.location)
  }

  get companionSurface(): RouteRef | null {
    const companion = this.companionPane
    return companion ? activeSurface(companion) : null
  }

  get focused(): PaneEntry {
    return focusedPane(this.location)
  }

  get focusedPaneId(): PaneId {
    return this.location.focusedPaneId
  }

  get hasHiddenStrip(): boolean {
    return !this.companionPane && this.strips.has(this.shownDestinationKey)
  }

  pane(paneId: PaneId): PaneEntry | null {
    return paneById(this.location, paneId)
  }

  at(name: RouteName): boolean {
    if (name === 'settings') return !!this.location.settings
    return this.destination.name === name || this.companionSurface?.name === name
  }

  ref<K extends RouteName>(name: K): RouteRef<K> | null {
    if (name === 'settings') {
      return (this.location.settings ?? null) as RouteRef<K> | null
    }
    const surface = this.companionSurface
    if (surface?.name === name) {
      return surface as RouteRef<K>
    }
    const destination = this.destination
    if (destination.name !== name) return null
    return destination as RouteRef<K>
  }

  params<K extends RouteName>(name: K): RouteParams[K] | null {
    return (this.ref(name)?.params ?? null) as RouteParams[K] | null
  }

  chatSessionIn(paneId: PaneId): string | null {
    const pane = this.pane(paneId)
    const ref = pane ? activeSurface(pane) : null
    return ref?.name === 'chat' ? ref.params.sessionId ?? null : null
  }

  showsChat(paneId: PaneId): boolean {
    const pane = this.pane(paneId)
    return !!pane && activeSurface(pane)?.name === 'chat'
  }


  navigate(ref: RouteRef, opts: NavigateOptions = {}): PaneEntry {
    if (ref.name === 'settings') {
      this.location.settings = ref
      this.navigationEpoch += 1
      this.commit(ref, opts)
      return this.focused
    }
    if (!opts.background && !opts.automatic) this.location.settings = undefined
    let pane: PaneEntry
    if (targetFor(ref, opts.target) === 'leading') {
      pane = openDestination(this.location, ref)
      this.swapStrip()
    } else {
      this.revealHiddenStrip()
      const shown = this.companionSurface
      const background = opts.background
        || (opts.automatic === true && !!shown && surfaceKey(shown) !== surfaceKey(ref))
      pane = openSurface(this.location, ref, { background, inPlace: opts.inPlace })
      if (background) this.unreadSurfaceKeys.add(surfaceKey(ref))
      else this.unreadSurfaceKeys.delete(surfaceKey(ref))
    }
    this.navigationEpoch += 1
    this.commit(ref, opts)
    return pane
  }

  focusPane(paneId: PaneId): void {
    if (this.location.focusedPaneId === paneId || !this.pane(paneId)) return
    this.location.focusedPaneId = paneId
    this.commit(null, {})
  }

  closePane(paneId: PaneId): void {
    if (paneId === this.leadingPane.id) {
      this.closeDestination()
    } else {
      const companion = this.pane(paneId)
      if (companion) closeSurface(this.location, companion.activeSurfaceIndex)
    }
    this.commit(null, {})
  }

  closeSurface(index: number): void {
    closeSurface(this.location, index)
    this.commit(null, {})
  }

  closeOtherSurfaces(index: number): void {
    const keep = this.companionPane?.surfaces[index]
    if (!keep) return
    closeSurfacesWhere(this.location, (ref) => ref !== keep)
    this.commit(null, {})
  }

  closeSurfacesToRight(index: number): void {
    closeSurfacesWhere(this.location, (_ref, surfaceIndex) => surfaceIndex > index)
    this.commit(null, {})
  }

  closeSurfacesWhere(shouldClose: (ref: RouteRef) => boolean): void {
    closeSurfacesWhere(this.location, shouldClose)
    this.commit(null, {})
  }

  surfaceInStrip<K extends RouteName>(name: K, destinationKey = this.shownDestinationKey): RouteRef<K> | null {
    const shown = destinationKey === this.shownDestinationKey ? this.companionPane : null
    const strip = shown ?? this.strips.get(destinationKey)
    if (!strip) return null
    const isNamed = (ref: RouteRef | undefined): ref is RouteRef<K> => ref?.name === name
    const active = strip.surfaces[strip.activeSurfaceIndex]
    return isNamed(active) ? active : strip.surfaces.find(isNamed) ?? null
  }

  isSurfaceUnread(ref: RouteRef): boolean {
    return this.unreadSurfaceKeys.has(surfaceKey(ref))
  }

  activateSurface(index: number): void {
    const companion = this.companionPane
    if (!companion || companion.activeSurfaceIndex === index) return
    const ref = companion.surfaces[index]
    if (ref) this.unreadSurfaceKeys.delete(surfaceKey(ref))
    activateSurface(this.location, index)
    this.location.focusedPaneId = companion.id
    this.commit(null, {})
  }

  activateAdjacentSurface(delta: 1 | -1): void {
    const companion = this.companionPane
    if (!companion || companion.surfaces.length < 2) return
    const count = companion.surfaces.length
    this.activateSurface((companion.activeSurfaceIndex + delta + count) % count)
  }

  moveSurfaceToMain(index: number): void {
    const ref = this.companionPane?.surfaces[index]
    if (!ref || ROUTES[ref.name].placement !== 'either') return
    closeSurface(this.location, index)
    this.navigate(ref, { target: 'leading' })
  }

  hideCompanion(): void {
    const companion = this.companionPane
    if (!companion) return
    this.strips.set(this.shownDestinationKey, {
      surfaces: companion.surfaces.slice(),
      activeSurfaceIndex: companion.activeSurfaceIndex,
      isOpen: false,
    })
    closeCompanion(this.location)
    this.commit(null, {})
  }

  showCompanion(): void {
    if (!this.revealHiddenStrip()) return
    const companion = this.companionPane
    if (companion) this.location.focusedPaneId = companion.id
    this.commit(null, {})
  }

  close(name: RouteName): void {
    if (name === 'settings') {
      this.location.settings = undefined
      if (!this.canReturnTo(this.destination)) this.closeDestination()
      this.commit(null, {})
      return
    }
    closeSurfacesWhere(this.location, (ref) => ref.name === name)
    if (this.destination.name === name) this.closeDestination()
    this.commit(null, {})
  }


  syncDestination(): void {
    if (this.swapStrip()) this.commit(null, { replace: true })
  }

  carryStrip(fromKey: string, toKey: string): void {
    if (this.shownDestinationKey === fromKey) {
      this.shownDestinationKey = toKey
      return
    }
    const stored = this.strips.get(fromKey)
    if (!stored) return
    this.strips.delete(fromKey)
    this.strips.set(toKey, stored)
    if (this.shownDestinationKey === toKey && stored.isOpen && this.revealHiddenStrip()) {
      this.commit(null, { replace: true })
    }
  }

  openSurfaceBesideSession(sessionId: string, ref: RouteRef, opts: Pick<NavigateOptions, 'automatic'> = {}): void {
    const destinationKey = `session:${sessionId}`
    if (destinationKey === this.shownDestinationKey) {
      this.navigate(ref, opts)
      return
    }
    const stored = this.strips.get(destinationKey)
    const surfaces = stored?.surfaces.slice() ?? []
    let activeSurfaceIndex = stored?.activeSurfaceIndex ?? 0
    const key = surfaceKey(ref)
    const shown = stored?.isOpen ? surfaces[activeSurfaceIndex] : undefined
    const background = opts.automatic === true && !!shown && surfaceKey(shown) !== key
    const existing = surfaces.findIndex((surface) => surfaceKey(surface) === key)
    if (existing !== -1) {
      surfaces[existing] = ref
      if (!background) activeSurfaceIndex = existing
    } else {
      const index = surfaces.length === 0 ? 0 : activeSurfaceIndex + 1
      surfaces.splice(index, 0, ref)
      if (!background) activeSurfaceIndex = index
    }
    this.strips.set(destinationKey, { surfaces, activeSurfaceIndex, isOpen: true })
    if (background) this.unreadSurfaceKeys.add(key)
    else this.unreadSurfaceKeys.delete(key)
  }

  get storedSurfaces(): RouteRef[] {
    return [...this.strips.values()].flatMap((strip) => strip.surfaces)
  }

  dropStrip(key: string): void {
    this.strips.delete(key)
  }

  get persistedStrips(): PersistedStrip[] {
    const persisted: PersistedStrip[] = []
    for (const [key, strip] of this.strips) {
      if (!key.startsWith('session:') && !key.startsWith('draft:')) continue
      persisted.push({
        destinationKey: key,
        surfaces: serializeSurfaces(strip.surfaces),
        activeSurfaceIndex: strip.activeSurfaceIndex,
        isOpen: strip.isOpen,
      })
    }
    return persisted
  }

  restoreStrips(persisted: readonly PersistedStrip[] | undefined): void {
    if (!persisted) return
    for (const strip of persisted) {
      const surfaces = parseSurfaces(strip.surfaces)
      if (surfaces.length === 0) continue
      this.strips.set(strip.destinationKey, {
        surfaces,
        activeSurfaceIndex: Math.min(Math.max(0, strip.activeSurfaceIndex), surfaces.length - 1),
        isOpen: strip.isOpen,
      })
    }
  }


  get canGoBack(): boolean {
    void this.historyRevision
    return this.history.canGoBack
  }

  get canGoForward(): boolean {
    void this.historyRevision
    return this.history.canGoForward
  }

  back(): boolean {
    return this.history.back()
  }

  forward(): boolean {
    return this.history.forward()
  }

  enter(serialized: string, opts: { replace?: boolean; via?: Via } = {}): void {
    this.applySerialized(serialized)
    const focused = activeSurface(this.focused)
    this.commit(focused, { replace: opts.replace, via: opts.via })
  }

  get serialized(): string {
    return serializeLocation(this.location)
  }


  resolvedFor(ref: RouteRef | null | undefined): PrReviewTarget | null {
    if (!ref) return null
    return this.resolved.get(serializeRef(ref)) ?? null
  }

  setResolved(ref: RouteRef<'prReview'>, payload: PrReviewTarget): void {
    const key = serializeRef(ref)
    this.resolved.delete(key)
    this.resolved.set(key, payload)
    while (this.resolved.size > MAX_RESOLVED_PAYLOADS) {
      const oldest = this.resolved.keys().next().value
      if (oldest === undefined) break
      this.resolved.delete(oldest)
    }
  }

  dropResolved(ref: RouteRef): void {
    this.resolved.delete(serializeRef(ref))
    this.resolving.delete(serializeRef(ref))
  }

  async resolve(
    ref: RouteRef,
    ctx: { api: HostApi; ipc: (cwd?: string) => IpcContext },
  ): Promise<PrReviewTarget | null> {
    if (ref.name !== 'prReview') return null
    const descriptor = ROUTES.prReview
    if (!descriptor.resolve) return null
    const key = serializeRef(ref)
    const cached = this.resolved.get(key)
    if (cached !== undefined) return cached
    const inflight = this.resolving.get(key)
    if (inflight) return inflight

    const promise = descriptor.resolve(ref.params, ctx)
      .then((payload) => {
        this.setResolved(ref, payload)
        return payload
      })
      .finally(() => {
        this.resolving.delete(key)
      })
    this.resolving.set(key, promise)
    return promise
  }


  bindAddressBar(accountOrigin = false): void {
    if (this.history instanceof BrowserRouteHistory) return
    const browserHistory = new BrowserRouteHistory(window, accountOrigin)
    this.attachHistory(browserHistory)

    if (window.location.hash.startsWith('#/') || window.location.pathname !== '/') {
      this.applyHistoryLocation(browserHistory.current())
    }
    browserHistory.replace(serializeLocation(this.location))
  }

  destroy(): void {
    this.detachHistory?.()
    this.detachHistory = null
  }


  private closeDestination(): void {
    openDestination(this.location, this.leadingHome())
    this.swapStrip()
  }

  private destinationKeyFor(ref: RouteRef): string {
    if (ref.name === 'chat') {
      return ref.params.sessionId ? `session:${ref.params.sessionId}` : (this.poolDestinationKey() ?? 'pool')
    }
    if (ref.name === 'draft') return `draft:${ref.params.draftId}`
    if (ref.name === 'sessionRecord') return `record:${ref.params.sessionId}`
    return `page:${ref.name}`
  }

  private swapStrip(): boolean {
    const key = this.destinationKeyFor(this.destination)
    if (key === this.shownDestinationKey) return false
    this.stashCompanion()
    this.shownDestinationKey = key
    const stored = this.strips.get(key)
    if (stored?.isOpen) {
      showStrip(this.location, stored.surfaces, stored.activeSurfaceIndex)
      this.strips.delete(key)
    } else {
      closeCompanion(this.location)
    }
    return true
  }

  private stashCompanion(): void {
    const companion = this.companionPane
    if (!companion) return
    this.strips.set(this.shownDestinationKey, {
      surfaces: companion.surfaces.slice(),
      activeSurfaceIndex: companion.activeSurfaceIndex,
      isOpen: true,
    })
  }

  private revealHiddenStrip(): boolean {
    const key = this.shownDestinationKey
    const stored = this.strips.get(key)
    if (!stored || this.companionPane) return false
    showStrip(this.location, stored.surfaces, stored.activeSurfaceIndex)
    this.strips.delete(key)
    return true
  }

  private applySerialized(serialized: string): void {
    this.stashCompanion()
    applyLocation(this.location, parseLocation(serialized))
    const key = this.destinationKeyFor(this.destination)
    this.shownDestinationKey = key
    const stored = this.strips.get(key)
    if (stored) {
      if (this.companionPane) this.strips.delete(key)
      else if (stored.isOpen) this.strips.set(key, { ...stored, isOpen: false })
    }
  }

  private commit(ref: RouteRef | null, opts: Pick<NavigateOptions, 'replace' | 'via'>): void {
    const serialized = serializeLocation(this.location)
    if (opts.replace) this.history.replace(serialized)
    else this.history.push(serialized)
    if (ref) track('route_viewed', { route: ref.name, via: opts.via })
    this.onLocationChanged()
  }

  private attachHistory(history: RouteHistory): void {
    this.detachHistory?.()
    this.history = history
    this.historyRevision += 1
    this.detachHistory = history.subscribe((location) => {
      this.historyRevision += 1
      this.applyHistoryLocation(location)
    })
  }

  private applyHistoryLocation(serialized: string): void {
    if (serializeLocation(this.location) === serializeLocation(parseLocation(serialized))) return
    this.applySerialized(serialized)
    const ref = activeSurface(this.focused) ?? CHAT_ROUTE
    track('route_viewed', { route: ref.name })
    this.onLocationChanged()
  }
}
