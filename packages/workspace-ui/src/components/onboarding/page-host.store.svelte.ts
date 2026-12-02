import type { DiscoveredServer } from '@solus/contracts/types'
import { lookUpHost } from '../servers/lib/pairing-bridge'
import { hostOnboardingStore } from '../servers/host-onboarding.store.svelte'

/**
 * The web client of a host: the server that served this page (one-page-onboarding
 * decision 13). Most pages connect to it with no step. When it asks for a code, the
 * host step pairs it here, with the order of everywhere else (`hostOnboardingStore`):
 * without a code, then SSH where a paired server can run it, then a code.
 */
class PageHostStore {
  /** The page's origin when its server asks this browser to pair; null when nothing is to pair. */
  address = $state<string | null>(null)
  /** The page's server as pairing names it; null until its health answered. */
  target = $state<DiscoveredServer | null>(null)
  /** Why looking up the page's server failed; null while looking up or after success. */
  error = $state<string | null>(null)
  private isLookingUp = false

  /** The web boot passes the page's address when its server is not connected. */
  setAddress(address: string | null): void {
    this.address = address
    this.target = null
    this.error = null
  }

  /** Reads the page's server and starts its pairing in the host step. Nothing to do when no address waits. */
  async startPairing(): Promise<void> {
    const address = this.address
    if (!address || this.isLookingUp || hostOnboardingStore.pairingTarget) return
    this.isLookingUp = true
    this.error = null
    try {
      const url = new URL(address)
      const host = await lookUpHost(address, AbortSignal.timeout(5_000))
      if (this.address !== address) return
      const target: DiscoveredServer = {
        host: url.hostname,
        port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80),
        name: host.name,
        installationId: host.installationId ?? '',
        source: 'lan',
      }
      if (host.os) target.os = host.os
      this.target = target
      hostOnboardingStore.openForDiscovered(target, { isEmbedded: true })
    } catch (err) {
      if (this.address !== address) return
      this.error = err instanceof Error && err.message ? err.message : 'Solus could not reach this server. Check that it is running and try again.'
    } finally {
      this.isLookingUp = false
    }
  }

  /** The page's server is paired and connected: nothing more waits here. */
  finish(): void {
    this.address = null
    this.error = null
  }
}

export const pageHostStore = new PageHostStore()
