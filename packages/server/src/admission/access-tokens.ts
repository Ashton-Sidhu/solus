import { createPublicKey, verify as verifySignature, type KeyObject } from 'crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { RUN_TOKEN_TTL_SECONDS, hostRunAudience, runTokenClaimsSchema, type RunTokenClaims } from '@solus/contracts/service-runs'
import { ACCESS_TOKEN_TTL_SECONDS, accessTokenClaimsSchema, tokenAudiences, type AccessTokenClaims } from '@solus/contracts/uplink'
import { createLogger } from '../logger'

const log = createLogger('main', 'access-tokens')


export type TokenRejection =
  | 'malformed'
  | 'unknown-key'
  | 'bad-signature'
  | 'wrong-issuer'
  | 'wrong-audience'
  | 'expired'
  | 'not-yet-valid'
  | 'too-long-lived'
  | 'jwks-unavailable'
  | 'not-linked'
  | 'revoked'

export type TokenVerdict<Claims = AccessTokenClaims> =
  | { ok: true; claims: Claims }
  | { ok: false; reason: TokenRejection }

interface TokenRules<Claims> {
  schema: z.ZodType<Claims>
  audience: string
  lifeSeconds: number
}

type TimedClaims = Pick<AccessTokenClaims, 'iss' | 'aud' | 'iat' | 'exp'>

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface AccessTokenVerifierOptions {
  issuer: string
  jwksUrl: string
  audience: string
  cachePath?: string
  fetchImpl?: FetchLike
  now?: () => number
}

export const JWKS_REFRESH_MIN_INTERVAL_MS = 60_000
const IAT_SKEW_MS = 120_000
const TOKEN_LIFE_SLACK_SECONDS = 60

const headerSchema = z.object({ alg: z.literal('ES256'), kid: z.string().min(1) })
const jwkSchema = z.object({
  kid: z.string().min(1),
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().min(1),
  y: z.string().min(1),
})
const jwksSchema = z.object({ keys: z.array(z.unknown()) })
const cachedJwksSchema = z.object({ jwksUrl: z.string().min(1), keys: z.array(jwkSchema) })

function decodeJwtPart<T>(part: string, schema: z.ZodType<T>): T {
  return schema.parse(JSON.parse(Buffer.from(part, 'base64url').toString('utf8')))
}

export class AccessTokenVerifier {
  private readonly keys = new Map<string, KeyObject>()
  private lastRefreshAt = 0
  private refreshInFlight: Promise<void> | null = null

  constructor(private readonly options: AccessTokenVerifierOptions) {
    this.loadCachedKeys()
  }

  prewarm(): void {
    void this.refreshKeys(this.options.now?.() ?? Date.now())
  }

  get audience(): string {
    return this.options.audience
  }

  verify(token: string): Promise<TokenVerdict> {
    return this.check(token, { schema: accessTokenClaimsSchema, audience: this.options.audience, lifeSeconds: ACCESS_TOKEN_TTL_SECONDS })
  }

  verifyRun(token: string, hostId: string): Promise<TokenVerdict<RunTokenClaims>> {
    return this.check(token, { schema: runTokenClaimsSchema, audience: hostRunAudience(hostId), lifeSeconds: RUN_TOKEN_TTL_SECONDS })
  }

  private async check<Claims extends TimedClaims>(token: string, { schema, audience, lifeSeconds }: TokenRules<Claims>): Promise<TokenVerdict<Claims>> {
    const now = this.options.now?.() ?? Date.now()
    const parts = token.split('.')
    if (parts.length !== 3) return { ok: false, reason: 'malformed' }
    const [headerPart, payloadPart, signaturePart] = parts
    let header: z.infer<typeof headerSchema>
    let claims: Claims
    try {
      header = decodeJwtPart(headerPart, headerSchema)
      claims = decodeJwtPart(payloadPart, schema)
    } catch {
      return { ok: false, reason: 'malformed' }
    }

    const key = await this.keyFor(header.kid, now)
    if (!key) return { ok: false, reason: this.keys.size === 0 ? 'jwks-unavailable' : 'unknown-key' }

    const signed = Buffer.from(`${headerPart}.${payloadPart}`)
    const signature = Buffer.from(signaturePart, 'base64url')
    let valid = false
    try {
      valid = verifySignature('sha256', signed, { key, dsaEncoding: 'ieee-p1363' }, signature)
    } catch {
      valid = false
    }
    if (!valid) return { ok: false, reason: 'bad-signature' }

    if (claims.iss !== this.options.issuer) return { ok: false, reason: 'wrong-issuer' }
    if (!tokenAudiences(claims).includes(audience)) return { ok: false, reason: 'wrong-audience' }
    if (claims.exp * 1000 <= now) return { ok: false, reason: 'expired' }
    if (claims.iat * 1000 > now + IAT_SKEW_MS) return { ok: false, reason: 'not-yet-valid' }
    if (claims.exp - claims.iat > lifeSeconds + TOKEN_LIFE_SLACK_SECONDS) return { ok: false, reason: 'too-long-lived' }
    return { ok: true, claims }
  }

  private async keyFor(kid: string, now: number): Promise<KeyObject | null> {
    const cached = this.keys.get(kid)
    if (cached) return cached
    if (now - this.lastRefreshAt >= JWKS_REFRESH_MIN_INTERVAL_MS || this.lastRefreshAt === 0) {
      await this.refreshKeys(now)
    }
    return this.keys.get(kid) ?? null
  }

  private refreshKeys(now: number): Promise<void> {
    if (this.refreshInFlight) return this.refreshInFlight
    this.refreshInFlight = (async () => {
      const fetchImpl: FetchLike = this.options.fetchImpl ?? fetch
      try {
        const response = await fetchImpl(this.options.jwksUrl, { signal: AbortSignal.timeout(5_000) })
        if (!response.ok) throw new Error(`JWKS answered ${response.status}`)
        const body = jwksSchema.parse(await response.json())
        const next = new Map<string, KeyObject>()
        const validJwks: z.infer<typeof jwkSchema>[] = []
        for (const candidate of body.keys) {
          const jwk = jwkSchema.safeParse(candidate)
          if (!jwk.success) continue
          validJwks.push(jwk.data)
          next.set(jwk.data.kid, createPublicKey({ key: jwk.data, format: 'jwk' }))
        }
        if (next.size > 0) {
          this.keys.clear()
          for (const [kid, key] of next) this.keys.set(kid, key)
          this.saveCachedKeys(validJwks)
        }
        this.lastRefreshAt = now
        log.info('access_token_jwks_refreshed', { keys: this.keys.size })
      } catch (err) {
        this.lastRefreshAt = now
        log.warn('access_token_jwks_refresh_failed', { error: err instanceof Error ? err.message : String(err) })
      } finally {
        this.refreshInFlight = null
      }
    })()
    return this.refreshInFlight
  }

  private loadCachedKeys(): void {
    const cachePath = this.options.cachePath
    if (!cachePath || !existsSync(cachePath)) return
    try {
      const parsed = cachedJwksSchema.safeParse(JSON.parse(readFileSync(cachePath, 'utf8')))
      if (!parsed.success || parsed.data.jwksUrl !== this.options.jwksUrl) return
      for (const jwk of parsed.data.keys) {
        this.keys.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }))
      }
    } catch {
    }
  }

  private saveCachedKeys(keys: readonly z.infer<typeof jwkSchema>[]): void {
    const cachePath = this.options.cachePath
    if (!cachePath) return
    try {
      mkdirSync(dirname(cachePath), { recursive: true })
      const tmp = `${cachePath}.tmp`
      writeFileSync(tmp, JSON.stringify({ jwksUrl: this.options.jwksUrl, keys }), { mode: 0o600 })
      renameSync(tmp, cachePath)
    } catch {
    }
  }
}
