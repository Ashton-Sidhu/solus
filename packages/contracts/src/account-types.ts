import type { AccountIdentity } from './auth/clients'


export type AccountInvalidReason = 'revoked' | 'expired' | 'unreachable'

export type AccountState =
  | { kind: 'signed-out' }
  | { kind: 'signing-in'; authorizeUrl: string }
  | {
      kind: 'signed-in'
      identity: AccountIdentity
      consoleUrl: string
      signedInAt: number
      isStale: boolean
    }
  | { kind: 'invalid'; reason: AccountInvalidReason }
  | { kind: 'unavailable'; reason: 'encryption' }

export type SignInEnd = 'approved' | 'denied' | 'cancelled' | 'error'

export type DeviceSignInEnd = SignInEnd | 'expired'

export type CreateManagedHostOutcome =
  | { ok: true; hostId: string }
  | { ok: false; code: string | null; message: string | null }
