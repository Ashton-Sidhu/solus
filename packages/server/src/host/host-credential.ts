import { join } from 'path'
import { z } from 'zod'
import {
  CLIENT_ASSERTION_TYPE,
  CONTROL_AUDIENCE,
  HOST_CONTROL_SCOPE,
  hostPublicJwkSchema,
  type HostPublicJwk,
} from '@solus/contracts/uplink'
import type { FetchLike } from '../admission/access-tokens'
import { solusDir } from '../platform/paths'
import { secretStore } from '../platform/secrets'

export interface HostCredential {
  readonly clientId: string
  readonly tokenEndpoint: string
  assertion(audience: string): Promise<string>
  hostAccessToken(): Promise<string>
}

export const privateJwkSchema = z.object({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().min(1),
  y: z.string().min(1),
  d: z.string().min(1),
})
export type PrivateJwk = z.infer<typeof privateJwkSchema>

export class HostCredentialError extends Error {
  constructor(readonly code: 'refused' | 'unreachable', message: string) {
    super(message)
    this.name = 'HostCredentialError'
  }
}

const ECDSA_P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const
const ASSERTION_LIFE_SECONDS = 150
const RENEWAL_MARGIN_MS = 60_000
const REQUEST_TIMEOUT_MS = 15_000

export async function generateHostKey(): Promise<{ privateJwk: PrivateJwk; publicJwk: HostPublicJwk }> {
  const pair = await crypto.subtle.generateKey(ECDSA_P256, true, ['sign', 'verify'])
  const privateJwk = privateJwkSchema.parse(await crypto.subtle.exportKey('jwk', pair.privateKey))
  return { privateJwk, publicJwk: publicJwkOf(privateJwk) }
}

export function publicJwkOf(privateJwk: PrivateJwk): HostPublicJwk {
  const { kty, crv, x, y } = privateJwk
  return hostPublicJwkSchema.parse({ kty, crv, x, y })
}

const tokenAnswerSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() })
const oauthErrorSchema = z.object({ error: z.string(), error_description: z.string().optional() })

function isClockRefusal(description: string | undefined): boolean {
  return !!description && /^client assertion (has expired|exp is too far in the future|iat is too far in the past)/.test(description)
}

function base64url(bytes: Uint8Array | string): string {
  return Buffer.from(bytes).toString('base64url')
}

export function clientCredential(input: {
  clientId: string
  privateJwk: PrivateJwk
  tokenEndpoint: string
  fetchImpl?: FetchLike
  now?: () => number
}): HostCredential {
  const now = input.now ?? Date.now
  const signingKey = crypto.subtle.importKey('jwk', input.privateJwk, ECDSA_P256, false, ['sign'])
  let held: { token: string; expiresAt: number } | null = null
  let fetching: Promise<string> | null = null

  const assertion = async (audience: string): Promise<string> => {
    const issuedAt = Math.floor(now() / 1000)
    const header = base64url(JSON.stringify({ alg: 'ES256', typ: 'JWT' }))
    const payload = base64url(JSON.stringify({
      iss: input.clientId,
      sub: input.clientId,
      aud: audience,
      jti: crypto.randomUUID(),
      iat: issuedAt,
      exp: issuedAt + ASSERTION_LIFE_SECONDS,
    }))
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await signingKey, new TextEncoder().encode(`${header}.${payload}`))
    return `${header}.${payload}.${base64url(new Uint8Array(signature))}`
  }

  const fetchControlToken = async (): Promise<string> => {
    const fetchImpl: FetchLike = input.fetchImpl ?? fetch
    let response: Response
    try {
      response = await fetchImpl(input.tokenEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          resource: CONTROL_AUDIENCE,
          scope: HOST_CONTROL_SCOPE,
          client_id: input.clientId,
          client_assertion_type: CLIENT_ASSERTION_TYPE,
          client_assertion: await assertion(input.tokenEndpoint),
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      throw new HostCredentialError('unreachable', `Solus is not reachable: ${error instanceof Error ? error.message : String(error)}`)
    }
    const body: unknown = await response.json().catch(() => null)
    const answer = tokenAnswerSchema.safeParse(body)
    if (response.ok && answer.success) {
      held = { token: answer.data.access_token, expiresAt: now() + answer.data.expires_in * 1000 }
      return answer.data.access_token
    }
    const refusal = oauthErrorSchema.safeParse(body)
    if (refusal.success && isClockRefusal(refusal.data.error_description)) {
      throw new HostCredentialError('unreachable', `Solus cloud refused the time on this host’s clock: ${refusal.data.error_description}. Check the clock.`)
    }
    if (refusal.success && (refusal.data.error === 'invalid_client' || refusal.data.error === 'unauthorized_client')) {
      throw new HostCredentialError('refused', refusal.data.error_description ?? 'Solus does not accept this host’s key.')
    }
    throw new HostCredentialError('unreachable', `Solus could not issue this host’s token (${response.status}).`)
  }

  return {
    clientId: input.clientId,
    tokenEndpoint: input.tokenEndpoint,
    assertion,
    hostAccessToken: () => {
      if (held && held.expiresAt - now() > RENEWAL_MARGIN_MS) return Promise.resolve(held.token)
      fetching ??= fetchControlToken().finally(() => { fetching = null })
      return fetching
    },
  }
}


const SECRET_KEY = 'host-credential'
export const HOST_KEY_FILE = 'host-credential.bin'

const storedKeySchema = z.object({
  version: z.literal(1),
  clientId: z.string().min(1),
  generation: z.number().int().nonnegative(),
  privateJwk: privateJwkSchema,
})
export type StoredHostKey = z.infer<typeof storedKeySchema>

export function loadHostKey(dir: string = solusDir()): StoredHostKey | null {
  return secretStore().loadJson(SECRET_KEY, electronPath(dir), storedKeySchema)
}

export function saveHostKey(key: Omit<StoredHostKey, 'version'>): void {
  secretStore().saveJson(SECRET_KEY, electronPath(), { version: 1, ...key })
}

export function forgetHostKey(): void {
  secretStore().remove(SECRET_KEY, electronPath())
}

function electronPath(dir: string = solusDir()): string {
  return join(dir, HOST_KEY_FILE)
}
