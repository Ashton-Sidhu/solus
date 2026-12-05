import { mergeRoutes, routeForUrl } from '@solus/contracts/host-routes'
import type { DiscoveredServer, HostOperatingSystem } from '@solus/contracts/types'
import type { AdvertisedHost } from '@solus/client-core/host-link'
import { HostCatalog, type AnswerState, type HostDirectoryReader, type PairOutcome } from '@solus/client-core/host-catalog'
import { decodeCredentials, encodeCredentials, type HostCredential, type HostCredentialStorage } from '@solus/client-core/host-credentials'
import type { HostListSource } from '@solus/client-core/host-list-source'
import type { KnownHost } from '@solus/client-core/known-host'
import type { KnownWorkspace } from '@solus/client-core/workspace-registry'
import { withoutRoute, withRouteMoved, withUserRoute } from '@solus/client-core/host-route-control'
import { Listeners } from '../../lib/listeners'
import type { KeyValueStore, SecretStore } from '../../platform/ports'


const CREDENTIALS_KEY = 'solus.mobile.hostCredentials'
const RETIRED_HOSTS_KEY = 'solus.mobile.hosts.v1'
const tokenKey = (hostId: string) => `solus.mobile.hostToken.${hostId}`

export function keychainCredentials(storage: KeyValueStore, secrets: SecretStore): HostCredentialStorage {
  const readRecords = (): Map<string, HostCredential> => {
    const raw = storage.getItem(CREDENTIALS_KEY)
    if (!raw) return new Map()
    const decoded = decodeCredentials(raw)
    if (decoded) return decoded
    storage.removeItem(CREDENTIALS_KEY)
    return new Map()
  }
  const writeRecords = (records: ReadonlyMap<string, HostCredential>): void => {
    if (records.size === 0) storage.removeItem(CREDENTIALS_KEY)
    else storage.setItem(CREDENTIALS_KEY, encodeCredentials(records))
  }
  return {
    read: async () => {
      storage.removeItem(RETIRED_HOSTS_KEY)
      const credentials = readRecords()
      await Promise.all([...credentials].map(async ([hostId, credential]) => {
        credential.token = (await secrets.get(tokenKey(hostId))) ?? ''
      }))
      return credentials
    },
    write: async (hostId, credential) => {
      if (credential.token) await secrets.set(tokenKey(hostId), credential.token)
      else await secrets.delete(tokenKey(hostId))
      const records = readRecords()
      records.set(hostId, { ...credential, token: '' })
      writeRecords(records)
    },
    remove: async (hostId) => {
      const records = readRecords()
      if (records.delete(hostId)) writeRecords(records)
      await secrets.delete(tokenKey(hostId))
    },
  }
}

export type HostRemovedListener = (hostId: string) => void

export interface PairedHostInput {
  id: string
  label: string
  hasUserLabel?: boolean
  url: string
  os?: HostOperatingSystem
  identityKey?: string
  onTailnet?: boolean
  ownerPairedAt?: number
}

export function automaticPairingSkipKey(hostId: string): string {
  return `nearby.skip.${hostId}`
}

export class HostRegistry {
  private readonly catalog: HostCatalog
  readonly changes = new Listeners()
  private readonly removedListeners = new Set<HostRemovedListener>()
  private shownIds = new Set<string>()

  constructor(private readonly storage: KeyValueStore, secrets: SecretStore, directory: () => HostDirectoryReader | null) {
    this.catalog = new HostCatalog({ credentials: keychainCredentials(storage, secrets), directory, clientOrigin: () => '' })
    this.catalog.onForgotten((host) => {
      this.shownIds.delete(host.id)
      this.announceRemoved(host.id)
    })
    this.catalog.onChange(() => {
      const shown = new Set(this.catalog.hosts().map((host) => host.id))
      for (const hostId of this.shownIds) if (!shown.has(hostId)) this.announceRemoved(hostId)
      this.shownIds = shown
      this.changes.notify()
    })
  }

  load(): Promise<void> {
    return this.catalog.load()
  }

  hosts = (): readonly KnownHost[] => this.catalog.hosts()

  skipsAutomaticPairing(hostId: string): boolean {
    return Boolean(this.storage.getItem(automaticPairingSkipKey(hostId)))
  }

  host(hostId: string): KnownHost | undefined {
    return this.catalog.find(hostId)
  }

  canRename(hostId: string): boolean {
    return this.catalog.canRename(hostId)
  }

  rename(hostId: string, label: string): Promise<void> {
    return this.catalog.rename(hostId, label)
  }

  credential(hostId: string): string {
    return this.catalog.find(hostId)?.sessionToken ?? ''
  }

  listState = (): AnswerState => this.catalog.listState()

  directoryState = (): AnswerState => this.catalog.directoryState()

  workspaces(): readonly KnownWorkspace[] {
    return this.catalog.workspaces()
  }

  useListSource(source: HostListSource | null): Promise<void> {
    return this.catalog.useListSource(source)
  }

  refreshList(): Promise<void> {
    return this.catalog.refreshList()
  }

  refreshDirectory(): Promise<void> {
    return this.catalog.refreshDirectory()
  }

  onHostRemoved(listener: HostRemovedListener): () => void {
    this.removedListeners.add(listener)
    return () => { this.removedListeners.delete(listener) }
  }

  savePaired(input: PairedHostInput, sessionToken: string): Promise<PairOutcome> {
    const now = Date.now()
    const host: KnownHost = {
      id: input.id,
      label: input.label,
      sessionToken,
      installationId: input.id,
      routes: mergeRoutes([], [routeForUrl(input.url, input.onTailnet)], 'pairing', now),
      lastConnected: now,
    }
    if (input.hasUserLabel) host.hasUserLabel = true
    if (input.os) host.os = input.os
    if (input.identityKey) host.identityKey = input.identityKey
    if (input.url.startsWith('https:')) host.tokenPairedOverHttps = true
    if (input.ownerPairedAt !== undefined) host.ownerPairedAt = input.ownerPairedAt
    return this.catalog.pair(host)
  }

  updateCredential(hostId: string, previous: string, sessionToken: string): Promise<void> {
    return this.catalog.renewToken(hostId, previous, sessionToken)
  }

  touch(hostId: string, os?: HostOperatingSystem): void {
    this.catalog.touchLastConnected(hostId)
    if (os) this.catalog.stampOperatingSystem(hostId, os)
  }

  applyNearby(discovered: readonly DiscoveredServer[]): void {
    this.catalog.applyDiscovered(discovered)
  }

  applyAdvertised(hostId: string, advertised: AdvertisedHost): void {
    this.catalog.applyAdvertised(hostId, advertised)
  }

  async addRoute(hostId: string, url: string): Promise<void> {
    await this.catalog.changeRoutes(hostId, (holder) => withUserRoute(holder, url, Date.now()))
  }

  async moveRoute(hostId: string, url: string, step: -1 | 1): Promise<void> {
    await this.catalog.changeRoutes(hostId, (holder) => withRouteMoved(holder, url, step))
  }

  async removeRoute(hostId: string, url: string): Promise<void> {
    await this.catalog.changeRoutes(hostId, (holder) => withoutRoute(holder, url))
  }

  forget(hostId: string): Promise<void> {
    return this.catalog.forget(hostId)
  }

  private announceRemoved(hostId: string): void {
    for (const listener of Array.from(this.removedListeners)) listener(hostId)
  }
}
