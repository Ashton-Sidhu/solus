import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { localApi } from '@solus/client-core/local-api'
import { seatProviderSchema, type AntigravityBrowserSignIn, type AntigravityCredential, type SeatConnectStartResult, type SeatProvider, type SeatStatus } from '@solus/contracts/seats'
import { AGENT_LABELS, type AgentId } from '@solus/contracts/types'
import { sharesStore } from '../sharing/shares.store.svelte'
import { isLoopbackHostname } from '@solus/contracts/integration-types'
import { hosts } from '../hosts/hosts.svelte'
import { toasts } from '../../lib/toasts'
import { seatNeeded } from './seat-need'
import { agentProfileStore } from './agent-profile.store.svelte'


export interface SeatRequest {
  serverId: string
  sessionId: string
  provider: SeatProvider
  requested?: boolean
  completed?: boolean
  refused?: boolean
}

export class SeatConnectCancelled extends Error {
  constructor() {
    super('Sign-in was cancelled.')
    this.name = 'SeatConnectCancelled'
  }
}

function seatKey(serverId: string, provider: SeatProvider): string {
  return `${serverId}|${provider}`
}

export function seatProviderOf(provider: AgentId | null | undefined): SeatProvider | null {
  const parsed = seatProviderSchema.safeParse(provider)
  return parsed.success ? parsed.data : null
}

class SeatsStore {
  readonly seats = new SvelteMap<string, SeatStatus[]>()
  readonly hasSeats = new SvelteMap<string, boolean>()
  readonly verifications = new SvelteMap<string, SeatConnectStartResult>()
  readonly errors = new SvelteMap<string, string>()
  required = $state<SeatRequest | null>(null)
  busy = $state<string | null>(null)
  private readonly loads = new Map<string, Promise<void>>()
  private readonly settleWaiters = new Map<string, Array<(state: SeatStatus['state'], error?: string) => void>>()
  private stopListening: (() => void) | null = null

  statusFor(serverId: string, provider: SeatProvider): SeatStatus | undefined {
    return this.seats.get(serverId)?.find((seat) => seat.provider === provider)
  }

  browserOnHost(serverId: string): boolean {
    const device = hosts.device
    const target = serverConnections.resolveId(serverId)
    if (device) return device.id === target
    return isLoopbackHostname(globalThis.location.hostname) && serverConnections.deviceHostId() === target
  }

  verificationFor(serverId: string, provider: SeatProvider): SeatConnectStartResult | undefined {
    return this.verifications.get(seatKey(serverId, provider))
  }

  errorFor(serverId: string, provider: SeatProvider): string | undefined {
    return this.errors.get(seatKey(serverId, provider))
  }

  isBusy(serverId: string, provider: SeatProvider): boolean {
    return this.busy === seatKey(serverId, provider)
  }

  needsSeat(serverId: string, provider: SeatProvider): boolean {
    return seatNeeded(this.hasSeats.get(serverId), this.seats.get(serverId), provider)
  }

  async refreshFor(serverId: string): Promise<void> {
    if (!this.hasSeats.has(serverId)) return this.ensure(serverId)
    if (this.hasSeats.get(serverId)) await this.load(serverId)
  }

  async ensure(serverId: string): Promise<void> {
    if (this.hasSeats.has(serverId)) return
    const inFlight = this.loads.get(serverId)
    if (inFlight) return inFlight
    const load = (async () => {
      const identity = await sharesStore.identityFor(serverId).catch(() => null)
      agentProfileStore.noteHost(serverId, identity?.principal ?? null)
      const eligible = identity?.principal === 'org-member'
      this.hasSeats.set(serverId, eligible)
      if (eligible) await this.load(serverId)
    })().finally(() => { this.loads.delete(serverId) })
    this.loads.set(serverId, load)
    return load
  }

  async load(serverId: string): Promise<void> {
    try {
      const seats = await serverConnections.apiFor(serverId).seatList()
      this.seats.set(serverId, seats)
      for (const seat of seats) {
        if (seat.state === 'connecting') continue
        const key = seatKey(serverId, seat.provider)
        if (this.verifications.delete(key)) {
          for (const settle of this.settleWaiters.get(key)?.splice(0) ?? []) settle(seat.state, seat.error)
        }
      }
    } catch {
    }
  }

  listen(): () => void {
    if (this.stopListening) return this.stopListening
    this.stopListening = subscribeAllHosts('host.seatChanged', (serverId, event) => {
      const key = seatKey(serverId, event.provider)
      if (event.error) this.errors.set(key, event.error)
      else if (event.state === 'connected' || event.state === 'connecting') this.errors.delete(key)
      const required = this.required
      if (required?.requested && required.serverId === serverId && required.provider === event.provider && event.state === 'connected') required.completed = true
      if (event.state !== 'connecting') {
        this.verifications.delete(key)
        for (const settle of this.settleWaiters.get(key)?.splice(0) ?? []) settle(event.state, event.error)
      }
      void this.load(serverId)
    })
    const stopReconnects = serverConnections.onReadinessChange((serverId, readiness) => {
      if (readiness === 'ready' && [...this.verifications.keys()].some((key) => key.startsWith(`${serverId}|`))) void this.load(serverId)
    })
    const stopEvents = this.stopListening
    this.stopListening = () => { stopEvents(); stopReconnects() }
    return () => {
      this.stopListening?.()
      this.stopListening = null
    }
  }

  async connect(serverId: string, provider: SeatProvider, antigravity?: AntigravityBrowserSignIn, browserOnHost = this.browserOnHost(serverId)): Promise<void> {
    const key = seatKey(serverId, provider)
    await this.run(key, async () => {
      this.errors.delete(key)
      const verification = await serverConnections.apiFor(serverId).seatConnectStart(antigravity ? { provider, antigravity } : browserOnHost ? { provider, browserOnHost } : { provider })
      this.verifications.set(key, verification)
      await this.load(serverId)
      void localApi.openExternal(verification.verificationUrl)
    })
  }

  async connectAndWait(serverId: string, provider: SeatProvider): Promise<void> {
    const key = seatKey(serverId, provider)
    const settled = new Promise<{ state: SeatStatus['state']; error?: string }>((resolve) => {
      const waiters = this.settleWaiters.get(key) ?? []
      waiters.push((state, error) => resolve({ state, error }))
      this.settleWaiters.set(key, waiters)
    })
    await this.connect(serverId, provider)
    if (this.errors.has(key) && !this.verifications.has(key)) throw new Error(this.errors.get(key))
    const outcome = await settled
    if (outcome.state === 'connected') return
    if (outcome.error?.toLowerCase().includes('cancelled')) throw new SeatConnectCancelled()
    throw new Error(outcome.error ?? `${AGENT_LABELS[provider]} did not sign in.`)
  }

  async submitCode(serverId: string, provider: SeatProvider, code: string): Promise<void> {
    await serverConnections.apiFor(serverId).seatConnectSubmitCode({ provider, code })
  }

  async cancel(serverId: string, provider: SeatProvider): Promise<void> {
    const key = seatKey(serverId, provider)
    await this.run(key, async () => {
      await serverConnections.apiFor(serverId).seatConnectCancel({ provider })
      this.verifications.delete(key)
      await this.load(serverId)
    })
  }

  async connectToken(serverId: string, provider: SeatProvider, token: string, antigravity?: AntigravityCredential): Promise<void> {
    const key = seatKey(serverId, provider)
    await this.run(key, async () => {
      this.errors.delete(key)
      await serverConnections.apiFor(serverId).seatConnectToken(antigravity ? { provider, token, antigravity } : { provider, token })
      this.verifications.delete(key)
      await this.load(serverId)
    })
  }

  async disconnect(serverId: string, provider: SeatProvider): Promise<void> {
    const key = seatKey(serverId, provider)
    await this.run(key, async () => {
      await serverConnections.apiFor(serverId).seatDisconnect({ provider })
      this.verifications.delete(key)
      await this.load(serverId)
    })
  }

  noteRefusal(serverId: string, sessionId: string, provider: SeatProvider): void {
    this.required = { serverId, sessionId, provider }
    this.hasSeats.set(serverId, true)
    void this.load(serverId)
  }

  requestSignIn(serverId: string, sessionId: string, provider: SeatProvider): void {
    this.required = { serverId, sessionId, provider, requested: true }
    void this.load(serverId)
  }

  noteLoginRefused(serverId: string, sessionId: string, provider: SeatProvider): void {
    this.required = { serverId, sessionId, provider, requested: true, refused: true }
    void this.load(serverId)
  }

  visibleFor(serverId: string | undefined, sessionId: string): boolean {
    const required = this.required
    return required !== null && required.serverId === serverId && required.sessionId === sessionId
  }

  dismiss(): void {
    this.required = null
  }

  private async run(key: string, change: () => Promise<void>): Promise<void> {
    if (this.busy) return
    this.busy = key
    try {
      await change()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not change the seat'
      this.errors.set(key, message)
      toasts.error(message)
    } finally {
      this.busy = null
    }
  }
}

export const seatsStore = new SeatsStore()
