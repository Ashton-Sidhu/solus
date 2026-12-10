/// <reference types="vite/client" />

import { HOST_LABEL_MAX_LENGTH, type HostListing } from '@solus/contracts/host-list'
import type { HostOperatingSystem, DiscoveredServer } from '@solus/contracts/types'
import { HOST_CLOUD_LABEL_MAX_LENGTH, type UplinkDirectory } from '@solus/contracts/uplink'
import type { ForwardedHost } from '@solus/contracts/remote-machines'
import { routeForUrl, routesFrom, withReadRoutes, type HostRoute, type RouteSource } from '@solus/contracts/host-routes'
import type { HostListSource } from './host-list-source'
import { DEVICE_ROUTE_SOURCES, deviceRoutes, localStorageCredentials, type HostCredential, type HostCredentialStorage } from './host-credentials'
import { pairedAddress, type KnownHost } from './known-host'
import { workspaceFor, type KnownWorkspace } from './workspace-registry'
import { windowOrganizationSelection } from './organization-selection'
import { takeStartupDirectoryRead, uplinkAccountSource } from './uplink-account'
import type { AdvertisedHost } from './host-link'
import type { RouteHolder } from './host-route-control'
import { credentialOf, foundHostsOf, joinHosts, listingOf, type CatalogAnswers, type DirectoryAnswer, type FoundHost, type LearnedFacts } from './host-join'
import type { FoundHostAnswer } from '@solus/contracts/settings'

export type AnswerState = 'loading' | 'ready' | 'failed'

export interface HostDirectoryReader {
  listDirectory(): Promise<UplinkDirectory | null>
  isSignedOut(): boolean
  renameHost?(hostId: string, label: string): Promise<boolean>
}

export interface HostCatalogOptions {
  credentials: HostCredentialStorage
  directory?: () => HostDirectoryReader | null
  startupDirectory?: () => Promise<UplinkDirectory | null> | null
  now?: () => number
  clientOrigin?: () => string
}

export interface PairOutcome {
  host: KnownHost
  listError: Error | null
}

export interface CachedHostCatalogSnapshot {
  readonly listings?: readonly HostListing[] | null
  readonly directory?: DirectoryAnswer | null
}

export class HostCatalog {
  private readonly credentials = new Map<string, HostCredential>()
  private loaded: Promise<void> | null = null
  private source: HostListSource | null = null
  private stopSourceEvents: (() => void) | null = null
  private listings: Map<string, HostListing> | null = null
  private readonly unconfirmed = new Map<string, HostListing>()
  private readonly listingWrites = new Map<string, Promise<unknown>>()
  private listStateValue: AnswerState = 'loading'
  private listGeneration = 0
  private listRead: { source: HostListSource; generation: number; promise: Promise<void> } | null = null
  private directory: DirectoryAnswer | null = null
  private directoryStateValue: AnswerState = 'loading'
  private directorySignedInValue: boolean | null = null
  private directoryRead: Promise<void> | null = null
  private readonly learned = new Map<string, LearnedFacts>()
  private deviceHostId: string | null = null
  private foundHostAnswers: Readonly<Record<string, FoundHostAnswer>> = {}
  private found: FoundHost[] = []
  private readonly pageHosts = new Map<string, KnownHost>()
  private joined: KnownHost[] = []
  private byId = new Map<string, KnownHost>()
  private cloudIds: ReadonlySet<string> = new Set()
  private readonly listeners = new Set<() => void>()
  private readonly forgottenListeners = new Set<(host: KnownHost) => void>()

  constructor(private readonly options: HostCatalogOptions) {}

  load(): Promise<void> {
    this.loaded ??= this.options.credentials.read().then((stored) => {
      for (const [hostId, credential] of stored) if (!this.credentials.has(hostId)) this.credentials.set(hostId, credential)
      this.rejoin()
    }, () => {})
    return this.loaded
  }

  seedCached(snapshot: CachedHostCatalogSnapshot): void {
    let changed = false
    if (this.listings === null && this.listStateValue === 'loading' && snapshot.listings) {
      this.listings = new Map(snapshot.listings.map((listing) => [listing.id, listing]))
      changed = true
    }
    if (this.directory === null && this.directoryStateValue === 'loading' && snapshot.directory) {
      this.directory = snapshot.directory
      changed = true
    }
    if (changed) this.rejoin()
  }

  clearCached(): void {
    let changed = false
    if (this.listStateValue === 'loading' && this.listings !== null) {
      this.listings = null
      changed = true
    }
    if (this.directoryStateValue === 'loading' && this.directory !== null) {
      this.directory = null
      changed = true
    }
    if (changed) this.rejoin()
  }

  cachedSnapshot(): CachedHostCatalogSnapshot {
    return {
      listings: this.listings ? [...this.listings.values()] : null,
      directory: this.directory,
    }
  }

  hosts(): readonly KnownHost[] {
    return this.joined
  }

  find(id: string): KnownHost | undefined {
    return this.byId.get(id)
  }

  pairedHost(id: string): KnownHost | null {
    const credential = this.credentials.get(id)
    if (!credential?.token) return null
    const alone: CatalogAnswers = { listings: new Map(), listState: 'failed', directory: null, credentials: new Map([[id, credential]]), learned: this.learned }
    return this.find(id) ?? joinHosts(alone, (this.options.now ?? Date.now)(), this.options.clientOrigin?.() ?? globalThis.location?.origin ?? '')[0] ?? null
  }

  addPageHost(host: KnownHost): void {
    this.pageHosts.set(host.id, host)
    this.rejoin()
  }

  setDeviceHost(id: string | null): void {
    if (id === this.deviceHostId) return
    this.deviceHostId = id
    if (id) this.unconfirmed.delete(id)
    this.rejoin()
  }

  setFoundHostAnswers(answers: Readonly<Record<string, FoundHostAnswer>>): void {
    if (JSON.stringify(answers) === JSON.stringify(this.foundHostAnswers)) return
    this.foundHostAnswers = answers
    this.rejoin()
  }

  foundHosts(): readonly FoundHost[] {
    return this.found
  }

  cloudHostIds(): ReadonlySet<string> {
    return this.cloudIds
  }

  localServerOf(hostId: string): string | null {
    for (const host of this.pageHosts.values()) if (host.local && host.hostId === hostId) return host.id
    return null
  }

  workspaces(): readonly KnownWorkspace[] {
    return this.directory?.workspaces ?? []
  }

  cloudKeepsSessions(): boolean | undefined {
    if (!this.directory) return undefined
    return this.directory.sessionCloudSync !== false
  }

  workspaceFor(serviceId: string): KnownWorkspace | null {
    return workspaceFor(this.workspaces(), serviceId)
  }

  listState(): AnswerState {
    return this.listStateValue
  }

  directoryState(): AnswerState {
    return this.directoryStateValue
  }

  directorySignedIn(): boolean | null {
    return this.directorySignedInValue
  }

  listSourceKey(): string | null {
    return this.source?.key ?? null
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onForgotten(listener: (host: KnownHost) => void): () => void {
    this.forgottenListeners.add(listener)
    return () => this.forgottenListeners.delete(listener)
  }

  useListSource(next: HostListSource | null): Promise<void> {
    if (next?.key === this.source?.key && this.source) {
      this.source = next
      return this.refreshList()
    }
    this.stopSourceEvents?.()
    this.stopSourceEvents = null
    if (this.source) {
      this.carryPairedHosts()
      this.listings = null
    }
    this.source = next
    this.listStateValue = 'loading'
    this.listGeneration += 1
    this.rejoin()
    if (!next) return Promise.resolve()
    this.stopSourceEvents = next.subscribe?.(() => {
      if (this.source?.key !== next.key) return
      this.listGeneration += 1
      void this.refreshList()
    }) ?? null
    return this.refreshList()
  }

  private carryPairedHosts(): void {
    if (this.listings) {
      for (const listing of this.listings.values()) {
        if (this.credentials.get(listing.id)?.token && listing.id !== this.deviceHostId) this.unconfirmed.set(listing.id, listing)
      }
      return
    }
    for (const id of this.credentials.keys()) {
      if (this.unconfirmed.has(id)) continue
      const host = this.pairedHost(id)
      const listing = host ? this.listingToSend(host) : null
      if (listing) this.unconfirmed.set(id, listing)
    }
  }

  async refresh(): Promise<void> {
    await Promise.all([this.refreshList(), this.refreshDirectory()])
  }

  async refreshList(): Promise<void> {
    await this.load()
    const source = this.source
    if (!source) return
    if (this.listRead?.source === source && this.listRead.generation === this.listGeneration) {
      return this.listRead.promise
    }
    const generation = ++this.listGeneration
    const promise = this.readList(source, generation).finally(() => {
      if (this.listRead?.generation === generation) this.listRead = null
    })
    this.listRead = { source, generation, promise }
    return promise
  }

  private async readList(source: HostListSource, generation: number): Promise<void> {
    const listed = await source.read()
    if (generation !== this.listGeneration || source !== this.source) return
    if (!listed) {
      if (this.listStateValue === 'loading') {
        this.listStateValue = 'failed'
        this.rejoin()
      }
      return
    }
    this.listings = new Map(listed.map((listing) => [listing.id, listing]))
    this.listStateValue = 'ready'
    for (const [id, listing] of this.unconfirmed) {
      if (this.listings.has(id) || !this.credentials.get(id)?.token) this.unconfirmed.delete(id)
      else void this.send(listing)
    }
    this.forgetUnnamed()
    this.rejoin()
  }

  refreshDirectory(): Promise<void> {
    this.directoryRead ??= this.readDirectory().finally(() => { this.directoryRead = null })
    return this.directoryRead
  }

  private async readDirectory(): Promise<void> {
    await this.load()
    const reader = this.options.directory?.() ?? null
    const directory = reader ? await (this.options.startupDirectory?.() ?? reader.listDirectory()).catch(() => null) : null
    this.directorySignedInValue = !!directory
    if (!directory && reader && !reader.isSignedOut()) {
      if (this.directoryStateValue === 'loading') this.directoryStateValue = 'failed'
      this.rejoin()
      return
    }
    this.directory = directory
      ? { directoryUrl: directory.directoryUrl, hosts: directory.hosts, workspaces: directory.workspaces.map((workspace) => ({ ...workspace, directoryUrl: directory.directoryUrl })), sessionCloudSync: directory.sessionCloudSync }
      : null
    this.directoryStateValue = 'ready'
    this.forgetUnnamed()
    this.rejoin()
  }

  async pair(paired: KnownHost): Promise<PairOutcome> {
    await this.load()
    const address = pairedAddress(paired)
    const replaced = address
      ? this.joined.find((host) => host.id !== paired.id && !!this.credentials.get(host.id)?.token && pairedAddress(host) === address)
      : undefined
    if (replaced) await this.forget(replaced.id).catch(() => this.dropCredential(replaced))
    const credential = credentialOf(paired)
    await this.options.credentials.write(paired.id, credential)
    this.credentials.set(paired.id, credential)
    this.learned.delete(paired.id)
    const previous = this.find(paired.id)
    const listing = this.listingToSend(!paired.hasUserLabel && previous?.hasUserLabel
      ? { ...paired, label: previous.label, hasUserLabel: true }
      : paired)
    if (listing) this.unconfirmed.set(listing.id, listing)
    this.rejoin()
    const listError = listing ? await this.send(listing, !paired.hasUserLabel) : null
    return { host: this.find(paired.id) ?? paired, listError }
  }

  canRename(id: string): boolean {
    const host = this.find(id)
    if (!host || host.local || host.guest || id === this.deviceHostId) return false
    if (host.uplink?.kind === 'cloud') {
      const reader = this.options.directory?.() ?? null
      return !!reader && !reader.isSignedOut() && reader.renameHost !== undefined
    }
    return !!this.listings?.has(id)
  }

  async rename(id: string, name: string): Promise<void> {
    const label = name.trim()
    const current = this.find(id)
    if (current?.uplink?.kind === 'cloud') {
      if (!label || label.length > HOST_CLOUD_LABEL_MAX_LENGTH) {
        throw new Error(`Enter a host name with 1 to ${HOST_CLOUD_LABEL_MAX_LENGTH} characters.`)
      }
      const reader = this.options.directory?.() ?? null
      if (!reader || reader.isSignedOut() || !reader.renameHost) {
        throw new Error('Sign in to Solus Cloud to rename this cloud machine.')
      }
      if (current.label === label) return
      const cloudHostId = current.uplink.hostId
      const ok = await reader.renameHost(cloudHostId, label)
      if (!ok) throw new Error('Solus Cloud could not rename this machine. Try again.')
      if (this.directory) {
        this.directory = {
          ...this.directory,
          hosts: this.directory.hosts.map((entry) => (entry.hostId === cloudHostId ? { ...entry, label } : entry)),
        }
        this.rejoin()
      }
      void this.refreshDirectory()
      return
    }
    if (!label || label.length > HOST_LABEL_MAX_LENGTH) {
      throw new Error(`Enter a host name with 1 to ${HOST_LABEL_MAX_LENGTH} characters.`)
    }
    const source = this.source
    await this.writeListing(id, async () => {
      const listing = this.listings?.get(id)
      if (!source || this.source !== source || !listing || !this.canRename(id)) {
        throw new Error('This host is no longer on your saved list.')
      }
      if (listing.hasUserLabel && listing.label === label) return
      const saved = await source.rename(id, label)
      if (source !== this.source) return
      this.listGeneration += 1
      this.listings?.set(id, saved)
      const pending = this.unconfirmed.get(id)
      if (pending) this.unconfirmed.set(id, { ...pending, label, hasUserLabel: true })
      this.rejoin()
    })
  }

  async forget(id: string): Promise<void> {
    await this.load()
    const host = this.find(id)
    if (!this.source && (this.credentials.get(id)?.token || this.listings?.has(id))) {
      throw new Error('The host list is not read yet; forget the host again in a moment.')
    }
    const mayBeListed = this.listStateValue !== 'ready' || !!this.listings?.has(id) || this.unconfirmed.has(id)
    const source = this.source
    await this.writeListing(id, async () => {
      if (source !== this.source) return
      if (mayBeListed) await source?.remove(id)
      if (source !== this.source) return
      this.listGeneration += 1
      this.unconfirmed.delete(id)
      this.listings?.delete(id)
      this.learned.delete(id)
      if (host) this.announceForgotten(host)
      if (this.credentials.delete(id)) await this.options.credentials.remove(id)
      this.rejoin()
    })
  }

  sessionTokenOf(id: string): string {
    return this.credentials.get(id)?.token || this.pageHosts.get(id)?.sessionToken || ''
  }

  async renewToken(id: string, previous: string, token: string): Promise<void> {
    await this.load()
    const pageHost = this.pageHosts.get(id)
    if (pageHost && !this.credentials.has(id)) {
      if (pageHost.sessionToken === previous) this.addPageHost({ ...pageHost, sessionToken: token })
      return
    }
    const credential = this.credentials.get(id)
    if (!credential || credential.token !== previous || credential.token === token) return
    await this.writeCredential(id, { ...credential, token })
    this.rejoin()
  }

  touchLastConnected(id: string): void {
    if (!this.find(id)) return
    this.learn(id, { lastConnected: (this.options.now ?? Date.now)() })
    this.rejoin()
    this.sendListingOf(id)
  }

  stampOperatingSystem(id: string, os: HostOperatingSystem): void {
    const host = this.find(id)
    if (!host || host.os === os) return
    const pageHost = this.pageHosts.get(id)
    if (pageHost && !this.credentials.has(id)) {
      this.addPageHost({ ...pageHost, os })
      return
    }
    this.learn(id, { os })
    this.rejoin()
    this.sendListingOf(id)
  }

  applyAdvertised(id: string, advertised: AdvertisedHost): KnownHost | null {
    const host = this.find(id)
    if (!host) return null
    const routes = withReadRoutes(host.routes, advertised.routes, 'host', (this.options.now ?? Date.now)())
    const identityKey = host.identityKey ?? advertised.identityKey
    if (!routes && identityKey === host.identityKey) return null
    if (routes) this.keepRoutes(host, routes, 'host')
    if (identityKey !== host.identityKey) {
      const credential = this.credentials.get(id)
      if (credential) void this.writeCredential(id, { ...credential, identityKey })
      else this.learn(id, { identityKey })
    }
    this.rejoin()
    this.sendListingOf(id)
    return this.find(id) ?? null
  }

  applyForwarded(forwarded: readonly ForwardedHost[]): boolean {
    const byHostId = new Map(forwarded.map((host) => [host.hostId, host.route]))
    return this.applyRead('ssh', (host) => {
      const route = byHostId.get(host.hostId)
      return route ? [route] : []
    })
  }

  applyDiscovered(discovered: readonly DiscoveredServer[]): boolean {
    const found = new Map(discovered.map((server) => [server.hostId, server]))
    return this.applyRead('discovery', (host) => {
      const nearby = found.get(host.hostId)
      return nearby ? [routeForUrl(`http://${nearby.host}:${nearby.port}`, nearby.source === 'tailnet')] : null
    })
  }

  async changeRoutes(id: string, change: (holder: RouteHolder) => RouteHolder): Promise<KnownHost | null> {
    await this.load()
    const host = this.find(id)
    if (!host) return null
    const changed = change({ routes: host.routes, routeOrder: host.routeOrder, tokenPairedOverHttps: host.tokenPairedOverHttps, uplink: host.uplink })
    const credential = this.credentials.get(id) ?? { token: '', routes: [] }
    const next: HostCredential = { ...credential, routes: deviceRoutes(changed.routes) }
    if (changed.routeOrder) next.routeOrder = changed.routeOrder
    else delete next.routeOrder
    await this.writeCredential(id, next)
    this.rejoin()
    this.sendListingOf(id)
    return this.find(id) ?? null
  }

  private applyRead(source: RouteSource, incoming: (host: KnownHost) => HostRoute[] | null): boolean {
    const now = (this.options.now ?? Date.now)()
    let changed = false
    for (const host of this.joined) {
      const read = incoming(host)
      const routes = read ? withReadRoutes(host.routes, read, source, now) : null
      if (!routes) continue
      changed = true
      this.keepRoutes(host, routes, source)
    }
    if (!changed) return false
    this.rejoin()
    return true
  }

  private keepRoutes(host: KnownHost, routes: readonly HostRoute[], source: RouteSource): void {
    const credential = this.credentials.get(host.id)
    if (credential && DEVICE_ROUTE_SOURCES.has(source)) {
      void this.writeCredential(host.id, { ...credential, routes: deviceRoutes(routes) })
      return
    }
    const learned = this.learned.get(host.id)
    this.learn(host.id, { routes: { ...learned?.routes, [source]: routesFrom(routes, source) } })
  }

  private learn(id: string, facts: LearnedFacts): void {
    this.learned.set(id, { ...this.learned.get(id), ...facts })
  }

  private async writeCredential(id: string, credential: HostCredential): Promise<void> {
    this.credentials.set(id, credential)
    await this.options.credentials.write(id, credential).catch(() => {})
  }

  private sendListingOf(id: string): void {
    const host = this.find(id)
    const listing = host ? this.listingToSend(host) : null
    if (!listing || !this.credentials.get(id)?.token) return
    this.unconfirmed.set(id, listing)
    void this.send(listing, true)
  }

  private listingToSend(host: KnownHost): HostListing | null {
    return host.id === this.deviceHostId ? null : listingOf(host)
  }

  private send(listing: HostListing, keepUserLabel = false): Promise<Error | null> {
    const source = this.source
    return this.writeListing(listing.id, async () => {
      if (!source || source !== this.source) return new Error('The host list changed. Read it again to save the host.')
      const previous = this.listings?.get(listing.id)
      if (keepUserLabel && !previous && !this.unconfirmed.has(listing.id)) return null
      const next = keepUserLabel && previous?.hasUserLabel
        ? { ...listing, label: previous.label, hasUserLabel: true }
        : listing
      try {
        const saved = await source.put(next, keepUserLabel) ?? next
        if (source === this.source) this.keepSavedListing(listing, saved)
        return null
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error))
      }
    })
  }

  private keepSavedListing(sent: HostListing, saved: HostListing): void {
    this.listings?.set(saved.id, saved)
    const pending = this.unconfirmed.get(saved.id)
    if (!saved.hasUserLabel || (pending && pending !== sent) || saved.label === this.find(saved.id)?.label) return
    if (pending) this.unconfirmed.set(saved.id, { ...pending, label: saved.label, hasUserLabel: true })
    this.rejoin()
  }

  private async writeListing<T>(id: string, write: () => Promise<T>): Promise<T> {
    const previous = this.listingWrites.get(id)
    const pending = previous ? previous.then(write, write) : write()
    this.listingWrites.set(id, pending)
    try {
      return await pending
    } finally {
      if (this.listingWrites.get(id) === pending) this.listingWrites.delete(id)
    }
  }

  private forgetUnnamed(): void {
    if (this.listStateValue !== 'ready' || this.directoryStateValue !== 'ready' || !this.listings) return
    const named = new Set([...this.listings.keys(), ...this.unconfirmed.keys()])
    for (const host of this.directory?.hosts ?? []) named.add(host.hostId)
    if (this.deviceHostId) named.add(this.deviceHostId)
    for (const id of this.credentials.keys()) {
      if (named.has(id)) continue
      const host = this.find(id) ?? { id, label: id, sessionToken: '', hostId: id, lastConnected: 0, routes: [] }
      this.dropCredential(host)
    }
  }

  private dropCredential(host: KnownHost): void {
    this.announceForgotten(host)
    this.credentials.delete(host.id)
    this.learned.delete(host.id)
    void this.options.credentials.remove(host.id).catch(() => {})
  }

  private announceForgotten(host: KnownHost): void {
    for (const listener of this.forgottenListeners) listener(host)
  }

  private rejoin(): void {
    const listings = new Map(this.listings ?? [])
    for (const [id, listing] of this.unconfirmed) listings.set(id, listing)
    const answers: CatalogAnswers = {
      listings,
      listState: this.listStateValue,
      directory: this.directory,
      credentials: this.credentials,
      learned: this.learned,
      deviceHostId: this.deviceHostId,
      foundHostAnswers: this.foundHostAnswers,
    }
    const clientOrigin = this.options.clientOrigin?.() ?? globalThis.location?.origin ?? ''
    this.joined = joinHosts(answers, (this.options.now ?? Date.now)(), clientOrigin)
    const localHostIds = new Set([...this.pageHosts.values()].filter((host) => host.local).map((host) => host.hostId))
    this.found = foundHostsOf(answers, new Set(this.joined.map((host) => host.id)), clientOrigin).filter((host) => !localHostIds.has(host.hostId))
    const known = this.joined.filter((host) => !localHostIds.has(host.hostId))
    const knownIds = new Set(known.map((host) => host.id))
    this.joined = [...[...this.pageHosts.values()].filter((host) => !knownIds.has(host.id)), ...known]
    this.byId = new Map(this.joined.map((host) => [host.id, host]))
    this.cloudIds = new Set(this.joined.filter((host) => host.uplink?.kind === 'cloud').map((host) => host.id))
    for (const listener of this.listeners) listener()
  }
}

export const hostCatalog: HostCatalog = import.meta.hot
  ? (import.meta.hot.data.hostCatalog ??= browserHostCatalog())
  : browserHostCatalog()

function browserHostCatalog(): HostCatalog {
  return new HostCatalog({
    credentials: localStorageCredentials(),
    directory: () => uplinkAccountSource(),
    startupDirectory: takeStartupDirectoryRead,
  })
}

export function activeOrganizationId(): string | null {
  return windowOrganizationSelection.organizationIdIn(hostCatalog.workspaces())
}
