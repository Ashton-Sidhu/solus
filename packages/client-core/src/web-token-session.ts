import type { AccountState } from '@solus/contracts/account-types'
import type { AccountIdentity, TokenResource } from '@solus/contracts/auth/clients'
import { WEB_TOKENS_PATH, webTokensResponseSchema, type WebTokensRequest, type WebTokensResponse } from '@solus/contracts/uplink'
import type { ResourceRefusal } from './oauth-session'


const RENEW_LEAD_MS = 60_000
const REQUEST_TIMEOUT_MS = 15_000
export const WEB_SIGN_OUT_CHANNEL = 'solus:web-sign-out'

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export type SignOutChannel = Pick<BroadcastChannel, 'postMessage' | 'addEventListener'>

export interface WebTokenSessionDeps {
  origin: string
  identity: AccountIdentity
  signedInAt: number
  fetch: FetchLike
  now: () => number
  onSignedOut(): void
  channel: SignOutChannel | null
}

interface HeldToken {
  token: string
  expiresAt: number
}

interface InFlight {
  hostIds: ReadonlySet<string>
  done: Promise<void>
}

export class WebTokenSession {
  private current: AccountState
  private servers: HeldToken | null = null
  private readonly hosts = new Map<string, HeldToken>()
  private readonly refusals = new Map<string, ResourceRefusal>()
  private inFlight: InFlight | null = null
  private readonly listeners = new Set<(state: AccountState) => void>()

  constructor(private readonly deps: WebTokenSessionDeps) {
    this.current = this.signedIn(false)
    deps.channel?.addEventListener('message', () => this.endSession({ kind: 'signed-out' }))
  }

  state(): AccountState {
    return this.current
  }

  onChange(listener: (state: AccountState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  start(hostIds: readonly string[]): void {
    void this.send(hostIds)
  }

  async accessToken(resource: TokenResource, options: { refused?: string } = {}): Promise<string | null> {
    const hostId = resource.kind === 'host' ? resource.hostId : null
    if (options.refused) {
      if (hostId && this.hosts.get(hostId)?.token === options.refused) this.hosts.delete(hostId)
      if (!hostId && this.servers?.token === options.refused) this.servers = null
    }
    for (;;) {
      const held = this.held(hostId)
      if (held) return held
      if (this.current.kind !== 'signed-in') return null
      const running = this.inFlight
      if (!running) return this.send(hostId ? [hostId] : []).then(() => this.held(hostId))
      await running.done
      if (!hostId || running.hostIds.has(hostId)) return this.held(hostId)
    }
  }

  refusal(resource: TokenResource): ResourceRefusal | null {
    return resource.kind === 'host' ? this.refusals.get(resource.hostId) ?? null : null
  }

  async signOut(): Promise<boolean> {
    let isConfirmed = false
    try {
      const response = await this.deps.fetch(`${this.deps.origin}/api/auth/sign-out`, {
        method: 'POST',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      isConfirmed = response.ok
    } catch {}
    this.clear()
    this.setState({ kind: 'signed-out' })
    this.deps.channel?.postMessage('signed-out')
    return isConfirmed
  }

  private held(hostId: string | null): string | null {
    const token = hostId ? this.hosts.get(hostId) : this.servers
    return token && token.expiresAt - RENEW_LEAD_MS > this.deps.now() ? token.token : null
  }

  private send(hostIds: readonly string[]): Promise<void> {
    const done = this.request([...new Set(hostIds)]).finally(() => {
      if (this.inFlight?.done === done) this.inFlight = null
    })
    this.inFlight = { hostIds: new Set(hostIds), done }
    return done
  }

  private async request(hostIds: string[]): Promise<void> {
    if (this.current.kind !== 'signed-in') return
    const body: WebTokensRequest = { hostIds }
    let response: Response
    try {
      response = await this.deps.fetch(`${this.deps.origin}${WEB_TOKENS_PATH}`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      this.markStale(true)
      return
    }
    if (response.status === 401) {
      this.endSession({ kind: 'invalid', reason: 'revoked' })
      this.deps.channel?.postMessage('signed-out')
      return
    }
    const answer = response.ok ? webTokensResponseSchema.safeParse(await response.json().catch(() => null)) : null
    if (!answer?.success) {
      this.markStale(true)
      return
    }
    this.apply(answer.data)
  }

  private apply(answer: WebTokensResponse): void {
    if (this.current.kind !== 'signed-in') return
    this.servers = answer.serversToken
    for (const host of answer.hosts) {
      if ('refused' in host) {
        this.hosts.delete(host.hostId)
        this.refusals.set(host.hostId, { status: host.refused === 'unavailable' ? 503 : 400, code: host.refused, description: null, rule: host.refused })
      } else {
        this.hosts.set(host.hostId, { token: host.token, expiresAt: host.expiresAt })
        this.refusals.delete(host.hostId)
      }
    }
    this.markStale(false)
  }

  private endSession(state: AccountState): void {
    if (this.current.kind !== 'signed-in') return
    this.clear()
    this.setState(state)
    this.deps.onSignedOut()
  }

  private clear(): void {
    this.servers = null
    this.hosts.clear()
    this.refusals.clear()
  }

  private markStale(isStale: boolean): void {
    if (this.current.kind !== 'signed-in' || this.current.isStale === isStale) return
    this.setState(this.signedIn(isStale))
  }

  private signedIn(isStale: boolean): AccountState {
    return { kind: 'signed-in', identity: this.deps.identity, consoleUrl: this.deps.origin, signedInAt: this.deps.signedInAt, isStale }
  }

  private setState(state: AccountState): void {
    this.current = state
    for (const listener of this.listeners) listener(state)
  }
}
