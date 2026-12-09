import type { AccessRevocation } from '@solus/contracts/access-revocation'
import type { AccessTokenClaims } from '@solus/contracts/uplink'
import type { TokenVerdict } from './access-tokens'
import type { Principal } from './principal'

export const REVOCATION_HELD_MS = 8 * 60 * 60 * 1000

interface HeldRevocation {
  revocation: AccessRevocation
  revokedAt: number
}

function personOf(principal: Principal): string | null {
  switch (principal.kind) {
    case 'org-member': return principal.userId
    case 'runner': return principal.ownerUserId
    case 'owner': return principal.via === 'grant' ? principal.userId : null
    case 'guest': return principal.accountUserId ?? null
    case 'system': return null
  }
}

export function revocationNames(revocation: AccessRevocation, principal: Principal): boolean {
  if (personOf(principal) !== revocation.userId) return false
  switch (revocation.kind) {
    case 'user-deleted': return true
    case 'membership-ended': return (principal.kind === 'org-member' || principal.kind === 'runner') && principal.organizationId === revocation.organizationId
    case 'device-signed-out': return principal.kind === 'org-member' && principal.grantId === revocation.grantId
  }
}

function claimsAfter(revocation: AccessRevocation, claims: AccessTokenClaims): AccessTokenClaims | null {
  if (claims.sub !== revocation.userId) return claims
  switch (revocation.kind) {
    case 'user-deleted': return null
    case 'device-signed-out': return !claims.act && claims.grant_id === revocation.grantId ? null : claims
    case 'membership-ended': {
      if (claims.act) return claims.access === 'org-member' && claims.organizationId === revocation.organizationId ? null : claims
      if (!claims.organizations?.some((entry) => entry.id === revocation.organizationId)) return claims
      return { ...claims, organizations: claims.organizations.filter((entry) => entry.id !== revocation.organizationId) }
    }
  }
}

export class Revocations {
  private held: HeldRevocation[] = []

  constructor(private readonly now: () => number = Date.now) {}

  add(revocation: AccessRevocation): void {
    const now = this.now()
    this.held = this.held.filter((entry) => now - entry.revokedAt < REVOCATION_HELD_MS)
    this.held.push({ revocation, revokedAt: now })
  }

  admit(verdict: TokenVerdict): TokenVerdict {
    if (!verdict.ok) return verdict
    let claims: AccessTokenClaims | null = verdict.claims
    for (const entry of this.held) {
      if (claims.iat * 1000 > entry.revokedAt) continue
      claims = claimsAfter(entry.revocation, claims)
      if (!claims) return { ok: false, reason: 'revoked' }
    }
    return { ok: true, claims }
  }
}
