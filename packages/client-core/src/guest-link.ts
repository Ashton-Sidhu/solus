import { dialableRoutes, type HostRoute } from '@solus/contracts/host-routes'
import { SHARE_LINK_UNKNOWN, shareLinkTargetSchema, type ShareLinkTarget } from '@solus/contracts/sharing'
import { z } from 'zod'


const GUEST_KEY = 'solus.guest'

export interface GuestIdentity {
  guestId: string
  displayName: string
}

const guestIdentitySchema = z.object({
  guestId: z.string().regex(/^[a-zA-Z0-9_-]{16,64}$/),
  displayName: z.string().max(80),
})

export function loadGuestIdentity(): GuestIdentity | null {
  try {
    const raw = localStorage.getItem(GUEST_KEY)
    if (!raw) return null
    const parsed = guestIdentitySchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function saveGuestIdentity(identity: GuestIdentity): void {
  localStorage.setItem(GUEST_KEY, JSON.stringify(identity))
}

export function newGuestId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')
}

const unknownLinkAnswerSchema = z.object({ error: z.object({ code: z.literal(SHARE_LINK_UNKNOWN) }) })

export type ShareLinkResolution =
  | { kind: 'resolved'; target: ShareLinkTarget }
  | { kind: 'unknown-link' }
  | { kind: 'no-door' }

export async function resolveShareLink(origin: string, secret: string, accessToken: string | null, fetchImpl: typeof fetch = fetch): Promise<ShareLinkResolution> {
  try {
    const headers = new Headers({ accept: 'application/json', 'content-type': 'application/json' })
    if (accessToken) headers.set('authorization', `Bearer ${accessToken}`)
    const response = await fetchImpl(`${origin}/auth/share-link`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ shareSecret: secret }),
      signal: AbortSignal.timeout(8_000),
    })
    const body: unknown = await response.json().catch(() => null)
    if (response.status === 404) return unknownLinkAnswerSchema.safeParse(body).success ? { kind: 'unknown-link' } : { kind: 'no-door' }
    if (!response.ok) return { kind: 'unknown-link' }
    const parsed = shareLinkTargetSchema.safeParse(body)
    return parsed.success ? { kind: 'resolved', target: parsed.data } : { kind: 'unknown-link' }
  } catch {
    return { kind: 'unknown-link' }
  }
}

export function guestRouteUrl(routes: HostRoute[], clientOrigin: string): string | null {
  return dialableRoutes(routes, clientOrigin)[0]?.url ?? null
}
