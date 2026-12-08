import type { HostPairing, HostPairingsSnapshot } from '@solus/contracts/host-pairing'
import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import { permissionsAllow } from '@solus/contracts/permissions'
import type { HostApi } from './host-api'
import type { HostEventSubscriber } from './host-event-subscriber'
import type { KnownHost } from './known-host'
import { answersAsSavedHost } from './host-link'
import { pairServer, withPairingTimeout } from './pairing'

type PairingCandidate = HostPairing | NonNullable<HostPairingsSnapshot['introductions']>[number]

function pairingVersion(candidate: PairingCandidate): string {
  return 'pairedAt' in candidate ? `paired:${candidate.pairedAt}` : `introduced:${candidate.introducedAt}`
}

export class HostPairingFollower {
  private dirty = false
  private running: Promise<void> | null = null
  private disposed = false
  private readonly failedPairings = new Map<string, string>()
  private readonly unsubscribe: () => void
  private current: HostPairingsSnapshot | null = null
  private generation = 0
  private readonly listeners = new Set<() => void>()

  constructor(private readonly options: {
    api: Pick<HostApi, 'hostsListPaired' | 'hostsPairClient'>
    serverInfo(): Promise<Pick<ConnectionsServerInfo, 'principal' | 'permissions' | 'installationId'>>
    events: Pick<HostEventSubscriber, 'subscribe'>
    hosts(): readonly KnownHost[]
    save(host: KnownHost): Promise<{ listError: Error | null }>
    forget(hostId: string): Promise<void>
    isRefused(hostId: string): boolean
    pairingInProgress?: Set<string>
    allowsAutomaticIntroduction?(hostId: string): boolean
    deviceLabel(): string
    onError?(message: string): void
    fetchImpl?: typeof fetch
    healthNonce?: () => string
  }) {
    this.unsubscribe = options.events.subscribe('host.listChanged', () => this.refresh())
  }

  snapshot = (): HostPairingsSnapshot | null => this.current

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  clear(): void {
    this.generation++
    if (!this.current) return
    this.current = null
    for (const listener of this.listeners) listener()
  }

  refresh(retryIntroductions = false): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (retryIntroductions) {
      for (const [id, version] of this.failedPairings) {
        if (version.startsWith('introduced:')) this.failedPairings.delete(id)
      }
    }
    this.dirty = true
    if (this.running) return this.running
    this.running = this.read().catch(() => {
      this.report('Could not update paired hosts. Solus will try again when the connection changes.')
    }).finally(() => {
      this.running = null
      if (this.dirty && !this.disposed) void this.refresh()
    })
    return this.running
  }

  async pairAgain(installationId: string): Promise<boolean> {
    await this.running
    if (this.disposed) return false
    const generation = this.generation
    const self = await this.ownerInstallationId().catch(() => null)
    if (!self || self === installationId) return false
    const snapshot = await this.options.api.hostsListPaired().catch(() => null)
    const pairing = snapshot?.hosts.find(({ listing }) => listing.installationId === installationId)
      ?? snapshot?.introductions?.find(({ listing }) => listing.installationId === installationId)
    return !!pairing && !this.disposed && generation === this.generation && this.pair(pairing)
  }

  dispose(): void { this.disposed = true; this.unsubscribe(); this.clear(); this.listeners.clear() }

  private async read(): Promise<void> {
    this.dirty = false
    const generation = this.generation
    const self = await this.ownerInstallationId()
    if (!self) { this.clear(); return }
    const snapshot = await this.options.api.hostsListPaired()
    if (this.disposed || generation !== this.generation) return
    this.current = snapshot
    for (const listener of this.listeners) listener()
    for (const installationId of snapshot.forgotten) {
      const saved = this.savedHost(installationId)
      if (saved && installationId !== self) {
        try { await this.options.forget(saved.id) }
        catch { this.report(`Could not remove ${saved.label} from your host list. Other hosts can still pair.`) }
      }
      if (this.disposed || generation !== this.generation) return
    }
    for (const pairing of [...snapshot.hosts, ...(snapshot.introductions ?? [])]) {
      if (this.disposed || generation !== this.generation) return
      const id = pairing.listing.installationId
      if (id !== self && this.canPairAutomatically(pairing)) await this.pair(pairing, true)
    }
  }

  private async ownerInstallationId(): Promise<string | null> {
    const info = await this.options.serverInfo()
    return info.principal === 'local-owner' && permissionsAllow(info.permissions, 'host.local.reach') ? info.installationId : null
  }

  private savedHost(installationId: string): KnownHost | undefined {
    return this.options.hosts().find((host) => host.id === installationId)
  }

  private canPairAutomatically(pairing: PairingCandidate): boolean {
    const id = pairing.listing.installationId
    if (this.failedPairings.get(id) === pairingVersion(pairing)) return false
    if ('introducedAt' in pairing && this.options.allowsAutomaticIntroduction?.(id) === false) return false
    return this.needsPairing(pairing)
  }

  private needsPairing(pairing: PairingCandidate): boolean {
    const id = pairing.listing.installationId
    if (this.options.hosts().some((host) => host.local && host.installationId === id)) return false
    const saved = this.savedHost(id)
    if (!saved?.sessionToken) return true
    return 'pairedAt' in pairing && this.options.isRefused(saved.id) && (saved.ownerPairedAt ?? 0) < pairing.pairedAt
  }

  private async pair(pairing: PairingCandidate, automatic = false): Promise<boolean> {
    const { listing } = pairing
    const id = listing.installationId
    const inProgress = this.options.pairingInProgress
    if (inProgress?.has(id)) return false
    inProgress?.add(id)
    const generation = this.generation
    const isCurrent = () => !this.disposed && generation === this.generation
    const canRedeem = automatic && 'introducedAt' in pairing
      ? () => isCurrent() && this.canPairAutomatically(pairing)
      : isCurrent
    try {
      const paired = await this.redeemCode(listing, canRedeem)
      if (!paired || !isCurrent()) return false
      const current = await this.options.api.hostsListPaired()
      const candidates = 'pairedAt' in pairing ? current.hosts : current.introductions ?? []
      if (!canRedeem() || !candidates.some((host) => host.listing.installationId === id && pairingVersion(host) === pairingVersion(pairing))) return false
      if ('pairedAt' in pairing) paired.ownerPairedAt = pairing.pairedAt
      const { listError } = await this.options.save(paired)
      this.failedPairings.delete(id)
      if (listError) this.report(`${listing.label} is paired on this device, but its host list could not be saved. Solus will try again.`)
      return true
    } catch {
      if (!isCurrent()) return false
      this.failedPairings.set(id, pairingVersion(pairing))
      this.report(`Could not pair this device with ${listing.label}. Connect to its network and choose Pair again.`)
      return false
    } finally {
      inProgress?.delete(id)
    }
  }

  private async redeemCode(listing: PairingCandidate['listing'], isCurrent: () => boolean): Promise<KnownHost | null> {
    const credential = await this.options.api.hostsPairClient(listing.installationId)
    if (!isCurrent()) return null
    const fetchImpl: typeof fetch = (input, init) => withPairingTimeout((signal) => (this.options.fetchImpl ?? fetch)(input, { ...init, redirect: 'error', signal }))
    const verified = await withPairingTimeout((signal) => answersAsSavedHost(fetchImpl, { url: credential.url }, listing, signal, this.options.healthNonce))
    if (!verified) throw new Error('The remote host did not prove its identity.')
    if (!isCurrent()) return null
    const replaced = this.savedHost(listing.installationId)?.sessionToken || undefined
    const paired = await pairServer({ url: credential.url, pairToken: credential.code, deviceLabel: this.options.deviceLabel(), serverLabel: listing.hasUserLabel ? listing.label : undefined, reportedName: listing.label, replacesSessionToken: replaced, fetchImpl })
    if (paired.installationId !== listing.installationId || paired.server.identityKey !== listing.identityKey) throw new Error('A different host answered the client pairing request.')
    return paired.server
  }

  private report(message: string): void {
    if (this.disposed) return
    if (this.options.onError) this.options.onError(message)
    else console.warn('[solus:pairing]', message)
  }
}
