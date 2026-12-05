import { z } from 'zod'
import type { FetchLike } from '../admission/access-tokens'
import { DelegationError, type DelegationScope, type Delegations } from '../sync/delegations'


export type AccountReadRefusalCode =
  | 'NOT_LINKED'
  | 'NO_DELEGATION'
  | 'UNREACHABLE'

export interface AccountReadRefusal {
  readonly refused: AccountReadRefusalCode
  readonly message: string
}

export interface AccountReadsDeps {
  origin: () => string | null
  delegations: () => Pick<Delegations, 'holders' | 'accessToken'> | null
  ownToken?: (userId: string) => string | null
  fetchImpl?: FetchLike
}

const REQUEST_TIMEOUT_MS = 15_000
const NOT_LINKED: AccountReadRefusal = { refused: 'NOT_LINKED', message: 'This host is not linked to Solus Cloud.' }
const OWN_TOKEN_MARGIN_MS = 60_000

const ownTokenClaimsSchema = z.object({ sub: z.string().min(1), exp: z.number() })

export class PresentedTokens {
  private readonly byUser = new Map<string, { token: string; expiresAt: number }>()

  constructor(private readonly now: () => number = Date.now) {}

  keep(token: string): void {
    const claims = ownTokenClaimsOf(token)
    if (!claims) return
    const expiresAt = claims.exp * 1000
    const held = this.byUser.get(claims.sub)
    if (!held || held.expiresAt < expiresAt) this.byUser.set(claims.sub, { token, expiresAt })
  }

  tokenFor(userId: string): string | null {
    const held = this.byUser.get(userId)
    if (!held) return null
    if (held.expiresAt - OWN_TOKEN_MARGIN_MS > this.now()) return held.token
    this.byUser.delete(userId)
    return null
  }
}

function ownTokenClaimsOf(token: string): z.infer<typeof ownTokenClaimsSchema> | null {
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const parsed = ownTokenClaimsSchema.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export class AccountReads {
  constructor(private readonly deps: AccountReadsDeps) {}

  async fetch(userId: string, scope: DelegationScope | null, path: string, init: RequestInit = {}): Promise<Response | AccountReadRefusal> {
    const origin = this.deps.origin()
    if (!origin) return NOT_LINKED
    const own = this.deps.ownToken?.(userId)
    const bearer = own ? { token: own } : await this.delegatedToken(userId, scope)
    if ('refused' in bearer) return bearer
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${bearer.token}`)
    try {
      return await (this.deps.fetchImpl ?? fetch)(new URL(path, origin).toString(), {
        ...init,
        headers,
        redirect: 'error',
        signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      return { refused: 'UNREACHABLE', message: `Solus Cloud is unreachable: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  private async delegatedToken(userId: string, scope: DelegationScope | null): Promise<{ token: string } | AccountReadRefusal> {
    const delegations = this.deps.delegations()
    if (!delegations) return NOT_LINKED
    const held = scope ?? scopeFor(delegations, userId)
    if (!held) return { refused: 'NO_DELEGATION', message: 'Reconnect to your host to authorize your account connections.' }
    try {
      return { token: await delegations.accessToken(userId, held, { kind: 'account' }) }
    } catch (error) {
      if (error instanceof DelegationError && error.code === 'ORGANIZATION_API_UNAVAILABLE') return { refused: 'UNREACHABLE', message: error.message }
      return { refused: 'NO_DELEGATION', message: error instanceof Error ? error.message : String(error) }
    }
  }

  connectionsUrl(): string | null {
    const origin = this.deps.origin()
    return origin ? new URL('/connections', origin).toString() : null
  }
}

function scopeFor(delegations: Pick<Delegations, 'holders'>, userId: string): DelegationScope | null {
  const held = delegations.holders().filter((holder) => holder.userId === userId)
  return held.find((holder) => holder.scope === 'personal')?.scope ?? held[0]?.scope ?? null
}


let installed: AccountReads | null = null

export function useAccountReads(reads: AccountReads | null): void {
  installed = reads
}

const NONE = new AccountReads({ origin: () => null, delegations: () => null })

export function accountReads(): AccountReads {
  return installed ?? NONE
}

export function accountConnectionsUrl(): string | null {
  return accountReads().connectionsUrl()
}
