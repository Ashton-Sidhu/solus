import { z } from 'zod'
import { ACCESS_TOKEN_TTL_SECONDS, ACCOUNT_AUDIENCE, SOLUS_API_AUDIENCE, hostAudience } from '../uplink'

export const SOLUS_CLIENT_IDS = {
  desktop: 'solus-desktop',
  mobile: 'solus-mobile',
  web: 'solus-web',
  cli: 'solus-cli',
} as const

export type SolusClientId = (typeof SOLUS_CLIENT_IDS)[keyof typeof SOLUS_CLIENT_IDS]

export const SIGN_IN_SCOPES = ['openid', 'profile', 'email', 'offline_access'] as const

export { ACCESS_TOKEN_TTL_SECONDS }

export type TokenResource =
  | { kind: 'host'; hostId: string }
  | { kind: 'api' }
  | { kind: 'account' }

export type ConnectionTokenResource = Exclude<TokenResource, { kind: 'account' }>

export function tokenResourceUri(resource: TokenResource): string {
  switch (resource.kind) {
    case 'host':
      return hostAudience(resource.hostId)
    case 'api':
      return SOLUS_API_AUDIENCE
    case 'account':
      return ACCOUNT_AUDIENCE
  }
}

export interface AccountIdentity {
  sub: string
  email: string
  emailVerified: boolean
  name: string | null
  picture: string | null
}

export const identityClaimsSchema = z
  .object({
    sub: z.string().min(1),
    email: z.string().min(1),
    email_verified: z.boolean(),
    name: z.string().nullish(),
    picture: z.string().nullish(),
  })
  .transform(
    (claims): AccountIdentity => ({
      sub: claims.sub,
      email: claims.email,
      emailVerified: claims.email_verified,
      name: claims.name || null,
      picture: claims.picture || null,
    }),
  )
