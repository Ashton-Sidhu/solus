import { SvelteMap } from 'svelte/reactivity'
import { cloudAccount, type CloudAccount, type CloudAgentSeat } from '@solus/client-core/cloud-account'
import type { SeatSignInStart } from '@solus/contracts/vault'
import { serverConnections } from '@solus/client-core/server-connections'
import { localApi } from '@solus/client-core/local-api'
import type { SeatProvider } from '@solus/contracts/seats'

/**
 * One agent's sign-in from this page (cloud onboarding), run in the person's login
 * sandbox. `waiting`: the provider's page is open; `codeSent` once its code went back.
 */
export type CloudSeatSignIn =
  | { step: 'starting' }
  | { step: 'waiting'; start: SeatSignInStart; codeSent: boolean }
  | { step: 'failed'; message: string }

/** As long as the login sandbox keeps a sign-in open. */
const SIGN_IN_LIMIT_MS = 15 * 60_000

/** Cloud connections belong to the account, even when no execution host is online. */
export class CloudAgentSeatsStore {
  seats = $state<CloudAgentSeat[] | null>(null)
  error = $state<string | null>(null)
  /** The sign-ins this page started, by provider; none once a sign-in ends well or is cancelled. */
  readonly signIns = new SvelteMap<SeatProvider, CloudSeatSignIn>()
  private pending: Promise<void> | null = null
  /** Each running sign-in's stop, and the window its provider page is in. */
  private readonly running = new Map<SeatProvider, { stop: AbortController; window: Window | null }>()
  private readonly readListeners = new Set<(seats: CloudAgentSeat[]) => void>()

  connected(provider: SeatProvider): boolean | null {
    return this.seats === null ? null : this.seats.some((seat) => seat.provider === provider && seat.connected)
  }

  async refresh(): Promise<void> {
    if (this.pending) return this.pending
    const account = cloudAccount()
    if (!account) {
      this.seats = null
      return
    }
    this.pending = (async () => {
      const seats = await account.readAgentSeats()
      if (cloudAccount() !== account) return
      if (seats !== null) {
        this.seats = seats
        this.error = null
        for (const listener of this.readListeners) listener(seats)
      } else {
        this.error = 'Could not check your cloud agent connections. Try again.'
      }
    })().finally(() => { this.pending = null })
    return this.pending
  }

  /** Called with each answer the account gives. */
  onRead(listener: (seats: CloudAgentSeat[]) => void): () => void {
    this.readListeners.add(listener)
    return () => { this.readListeners.delete(listener) }
  }

  /** Connection changes happen on the account page; returning to this view rechecks them. */
  watch(): () => void {
    void this.refresh()
    const onFocus = () => void this.refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }

  connect(): void {
    const url = cloudAccount()?.connectionsUrl
    if (url) void localApi.openExternal(url)
  }

  /**
   * Signs one agent in on this page. `popup` is the window the click opened before
   * the address was known (a browser blocks one opened later); it is sent to the
   * provider's page, and closed when the sign-in ends. The seat shows connected the
   * moment the server says so: the login is already in the vault then.
   */
  async signIn(provider: SeatProvider, popup: Window | null): Promise<void> {
    const account = cloudAccount()
    this.cancelSignIn(provider)
    if (!account) {
      popup?.close()
      return
    }
    const stop = new AbortController()
    this.running.set(provider, { stop, window: popup })
    this.signIns.set(provider, { step: 'starting' })
    const started = await account.startSeatSignIn(provider)
    if (stop.signal.aborted) return
    if (!started.ok) return this.failSignIn(provider, started.message)
    if (popup && !popup.closed) popup.location.href = started.value.verificationUrl
    this.signIns.set(provider, { step: 'waiting', start: started.value, codeSent: false })
    await this.waitForSignIn(provider, account, stop.signal)
  }

  /** The code the provider's page showed (Claude Code, Antigravity), for the sign-in waiting on it. */
  async sendSignInCode(provider: SeatProvider, code: string): Promise<void> {
    const signIn = this.signIns.get(provider)
    const account = cloudAccount()
    if (signIn?.step !== 'waiting' || signIn.codeSent || !code.trim() || !account) return
    this.signIns.set(provider, { ...signIn, codeSent: true })
    const sent = await account.sendSeatSignInCode(provider, code.trim())
    if (!sent.ok && this.signIns.get(provider)?.step === 'waiting') this.failSignIn(provider, sent.message)
  }

  /** The window the provider's page is in now, after the person opened it again. */
  useSignInWindow(provider: SeatProvider, popup: Window | null): void {
    const running = this.running.get(provider)
    if (running) running.window = popup
  }

  cancelSignIn(provider: SeatProvider): void {
    const running = this.running.get(provider)
    running?.stop.abort()
    running?.window?.close()
    this.running.delete(provider)
    this.signIns.delete(provider)
  }

  private async waitForSignIn(provider: SeatProvider, account: CloudAccount, signal: AbortSignal): Promise<void> {
    const deadline = Date.now() + SIGN_IN_LIMIT_MS
    while (!signal.aborted) {
      // The server holds each call until the sign-in ends or about 20 seconds pass.
      const outcome = await account.waitSeatSignIn(provider, signal)
      if (signal.aborted) return
      if (!outcome.ok) return this.failSignIn(provider, outcome.message)
      if (outcome.value.state === 'failed') return this.failSignIn(provider, outcome.value.message)
      if (outcome.value.state === 'connected') {
        this.markConnected(provider)
        this.cancelSignIn(provider)
        void this.refresh()
        return
      }
      if (Date.now() > deadline) return this.failSignIn(provider, 'The sign-in took too long. Start it again.')
    }
  }

  private failSignIn(provider: SeatProvider, message: string): void {
    const running = this.running.get(provider)
    running?.window?.close()
    this.running.delete(provider)
    this.signIns.set(provider, { step: 'failed', message })
  }

  /** The vault has the login: the row says so now, before the list is read again. */
  private markConnected(provider: SeatProvider): void {
    const seat = this.seats?.find((each) => each.provider === provider)
    if (seat) seat.connected = true
    else if (this.seats) this.seats.push({ provider, connected: true, updatedAt: Date.now() })
    else this.seats = [{ provider, connected: true, updatedAt: Date.now() }]
  }
}

/** Only cloud machines receive the account vault's logins; personal machines keep their own. */
export function usesCloudAgentSeats(serverId: string): boolean {
  return cloudAccount() !== null && serverConnections.connectionFor(serverId)?.target.uplink?.kind === 'cloud'
}

export const cloudAgentSeatsStore = new CloudAgentSeatsStore()
