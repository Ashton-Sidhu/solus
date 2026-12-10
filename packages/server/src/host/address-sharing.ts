import type { HostAddressSharing, HostAddressSharingAnswer } from '@solus/contracts/host-account'
import type { HostAddress } from '@solus/contracts/host-addresses'
import { uplinkErrorBodySchema, type HostAddressRequest, type HostRegistration } from '@solus/contracts/uplink'
import type { FetchLike } from '../admission/access-tokens'
import { createLogger } from '../logger'

const log = createLogger('main', 'address-sharing')

const REQUEST_TIMEOUT_MS = 10_000
const RETRY_FIRST_MS = 30_000
const RETRY_MAX_MS = 10 * 60_000
const SHAREABLE_SOURCES: ReadonlySet<HostAddress['source']> = new Set(['tailscale-funnel', 'custom', 'tailscale-serve'])

export type HostAddressRead =
  | { state: 'found'; address: string; reach: 'internet' | 'tailnet' }
  | { state: 'none' }
  | { state: 'unknown' }

export function shareableAddressOf(addresses: readonly HostAddress[], mayReturn: boolean): HostAddressRead {
  const found = addresses.find((entry) => SHAREABLE_SOURCES.has(entry.source) && entry.origin.startsWith('https://'))
  if (found) return { state: 'found', address: new URL(found.origin).origin, reach: found.reach === 'tailnet' ? 'tailnet' : 'internet' }
  return { state: mayReturn ? 'unknown' : 'none' }
}

export interface AddressSharingDeps {
  answer(): HostAddressSharingAnswer
  saveAnswer(answer: HostAddressSharingAnswer): void
  readAddress(): Promise<HostAddressRead>
  registration(): HostRegistration | null
  controlToken(): Promise<string>
  onChanged(state: HostAddressSharing): void
  fetchImpl?: FetchLike
}

export class AddressSharing {
  private sent: string | null | undefined = undefined
  private error: string | null = null
  private work: Promise<void> = Promise.resolve()
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retryDelayMs = RETRY_FIRST_MS
  private isStopped = false

  constructor(private readonly deps: AddressSharingDeps) {}

  async current(): Promise<HostAddressSharing> {
    const read = await this.deps.readAddress()
    return {
      answer: this.deps.answer(),
      address: read.state === 'found' ? read.address : null,
      reach: read.state === 'found' ? read.reach : null,
      isRegistered: this.deps.registration() !== null,
      error: this.error,
    }
  }

  async set(shared: boolean): Promise<HostAddressSharing> {
    await this.inOrder(() => shared ? this.share() : this.withdraw())
    return this.announce()
  }

  follow(): void {
    void this.inOrder(() => this.reconcile())
      .then(() => this.announce())
      .catch((error) => log.warn('address_sharing_follow_failed', { error: messageOf(error) }))
  }

  registrationChanged(registration: HostRegistration | null): void {
    this.sent = undefined
    if (!registration && this.deps.answer() !== 'unasked') {
      this.error = null
      this.cancelRetry()
      this.deps.saveAnswer('unasked')
    }
    this.follow()
  }

  stop(): void {
    this.isStopped = true
    this.cancelRetry()
  }

  private inOrder(run: () => Promise<void>): Promise<void> {
    const next = this.work.then(run)
    this.work = next.catch(() => {})
    return next
  }

  private async share(): Promise<void> {
    if (!this.deps.registration()) throw new Error('Sign in to Solus on this computer first.')
    const read = await this.deps.readAddress()
    if (read.state !== 'found') throw new Error('This computer has no secure address. Turn on Tailscale HTTPS first.')
    await this.send(read.address)
    this.deps.saveAnswer('shared')
    this.settled()
  }

  private async withdraw(): Promise<void> {
    const wasShared = this.deps.answer() === 'shared'
    this.deps.saveAnswer('not-now')
    if (wasShared || this.sent) await this.reconcile()
  }

  private async reconcile(): Promise<void> {
    const answer = this.deps.answer()
    if (answer === 'unasked' || !this.deps.registration()) return
    const read = answer === 'shared' ? await this.deps.readAddress() : { state: 'none' as const }
    if (read.state === 'unknown') return
    try {
      await this.send(read.state === 'found' ? read.address : null)
      this.settled()
    } catch (error) {
      this.error = answer === 'shared'
        ? `Solus Cloud does not have the current address yet. ${messageOf(error)}`
        : `Solus Cloud did not confirm that it removed the address. Solus tries again. ${messageOf(error)}`
      this.scheduleRetry()
    }
  }

  private async send(address: string | null): Promise<void> {
    const registration = this.deps.registration()
    if (!registration || this.sent === address) return
    const body: HostAddressRequest = { address }
    const response = await (this.deps.fetchImpl ?? fetch)(`${registration.directoryUrl}/v1/hosts/${registration.hostId}/address`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${await this.deps.controlToken()}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }).catch((error) => { throw new Error(`Solus Cloud is not reachable: ${messageOf(error)}`) })
    if (!response.ok) {
      const refusal = uplinkErrorBodySchema.safeParse(await response.json().catch(() => ({})))
      throw new Error(`Solus Cloud did not take the address (${refusal.success ? refusal.data.error : response.status}).`)
    }
    this.sent = address
    log.info('host_address_sent', { hostId: registration.hostId, isShared: address !== null })
  }

  private async announce(): Promise<HostAddressSharing> {
    const state = await this.current()
    this.deps.onChanged(state)
    return state
  }

  private settled(): void {
    this.error = null
    this.retryDelayMs = RETRY_FIRST_MS
    this.cancelRetry()
  }

  private scheduleRetry(): void {
    if (this.isStopped) return
    this.cancelRetry()
    this.retryTimer = setTimeout(() => this.follow(), this.retryDelayMs)
    this.retryTimer.unref?.()
    this.retryDelayMs = Math.min(this.retryDelayMs * 2, RETRY_MAX_MS)
  }

  private cancelRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
