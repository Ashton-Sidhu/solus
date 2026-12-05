import type { DiscoveredServer } from '@solus/contracts/types'
import { lookUpHost } from '../servers/lib/pairing-bridge'
import { hostOnboardingStore } from '../servers/host-onboarding.store.svelte'

class PageHostStore {
  address = $state<string | null>(null)
  target = $state<DiscoveredServer | null>(null)
  error = $state<string | null>(null)
  private isLookingUp = false

  setAddress(address: string | null): void {
    this.address = address
    this.target = null
    this.error = null
  }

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

  finish(): void {
    this.address = null
    this.error = null
  }
}

export const pageHostStore = new PageHostStore()
