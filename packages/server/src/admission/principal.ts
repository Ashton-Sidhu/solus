import { z } from 'zod'
import { administersOrganization, hostKindSchema, organizationRoleSchema, type AccessTokenClaims, type HostKind, type OrganizationRole } from '@solus/contracts/uplink'
import { shareResourceSchema, shareRoleSchema, type ShareResource, type ShareRole } from '@solus/contracts/sharing'
import { sessionActionLeafSchema, type SessionActionLeaf } from '@solus/contracts/permissions'
import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import { LOCAL_ORGANIZATION_ID, cloudOrganizationId, machineKind } from '../host/machine-kind'

export type Principal =
  | { kind: 'owner'; via: 'local'; deviceId: string | null; deviceLabel: string; expiresAt: null }
  | {
      kind: 'owner'
      via: 'grant'
      userId: string
      deviceId: string
      expiresAt: number
      deviceLabel: string
      displayName?: string
    }
  | {
      kind: 'org-member'
      userId: string
      organizationId: string
      organizationRole: OrganizationRole
      teamIds: string[]
      hostKind: HostKind
      displayName: string
      avatarUrl?: string
      email?: string
      deviceId: string
      grantId?: string
      expiresAt: number
      deviceLabel: string
    }
  | {
      kind: 'guest'
      accountUserId?: string
      organizationId?: string
      guestId: string
      displayName: string
      deviceId: string
      share: { resource: ShareResource; role: ShareRole; actions?: readonly SessionActionLeaf[]; sharedByUserId: string; linkSecretHash: string }
      expiresAt: number
      deviceLabel: string
    }
  | {
      kind: 'runner'
      hostId: string
      organizationId: string
      ownerUserId: string
      deviceId: string
      expiresAt: number
      deviceLabel: string
    }
  | { kind: 'system' }

export type PrincipalKind = Principal['kind']

export const INTERNAL_PRINCIPAL: Principal = { kind: 'system' }

export const principalSchema: z.ZodType<Principal> = z.union([
  z.object({ kind: z.literal('owner'), via: z.literal('local'), deviceId: z.string().nullable(), deviceLabel: z.string(), expiresAt: z.null() }),
  z.object({
    kind: z.literal('owner'),
    via: z.literal('grant'),
    userId: z.string(),
    deviceId: z.string(),
    expiresAt: z.number(),
    deviceLabel: z.string(),
    displayName: z.string().optional(),
  }),
  z.object({
    kind: z.literal('org-member'),
    userId: z.string(),
    organizationId: z.string(),
    organizationRole: organizationRoleSchema,
    teamIds: z.array(z.string()),
    hostKind: hostKindSchema,
    displayName: z.string(),
    avatarUrl: z.string().optional(),
    email: z.string().optional(),
    deviceId: z.string(),
    grantId: z.string().optional(),
    expiresAt: z.number(),
    deviceLabel: z.string(),
  }),
  z.object({
    kind: z.literal('guest'),
    accountUserId: z.string().min(1).optional(),
    organizationId: z.string().min(1).optional(),
    guestId: z.string(),
    displayName: z.string(),
    deviceId: z.string(),
    share: z.object({
      resource: shareResourceSchema,
      role: shareRoleSchema,
      actions: z.array(sessionActionLeafSchema).optional(),
      sharedByUserId: z.string(),
      linkSecretHash: z.string(),
    }),
    expiresAt: z.number(),
    deviceLabel: z.string(),
  }),
  z.object({
    kind: z.literal('runner'),
    hostId: z.string(),
    organizationId: z.string(),
    ownerUserId: z.string(),
    deviceId: z.string(),
    expiresAt: z.number(),
    deviceLabel: z.string(),
  }),
  z.object({ kind: z.literal('system') }),
])

export const CREDENTIAL_FREE_PRINCIPAL: Principal = Object.freeze({ kind: 'owner', via: 'local', deviceId: null, deviceLabel: 'Web', expiresAt: null })

export const GRANT_DEVICE_LABEL = 'Solus cloud'
export const GUEST_DEVICE_LABEL = 'Guest link'
export const RUNNER_DEVICE_LABEL = 'Runner'

export function runnerPrincipalFor(runner: { hostId: string; organizationId: string; ownerUserId: string; expiresAt: number }): Extract<Principal, { kind: 'runner' }> {
  return {
    kind: 'runner',
    hostId: runner.hostId,
    organizationId: runner.organizationId,
    ownerUserId: runner.ownerUserId,
    deviceId: runner.hostId,
    expiresAt: runner.expiresAt,
    deviceLabel: RUNNER_DEVICE_LABEL,
  }
}

export function wirePrincipalKind(principal: Principal): ConnectionsServerInfo['principal'] {
  if (principal.kind !== 'owner') return principal.kind
  return principal.via === 'local' ? 'local-owner' : 'remote-owner'
}

export function isHostOwner(principal: Principal): principal is Extract<Principal, { kind: 'owner' }> {
  return principal.kind === 'owner'
}

export function readsWholeDisk(principal: Principal): boolean {
  if (principal.kind === 'system') return true
  return isHostOwner(principal) && isAnyOrganization(recordScopeOf(principal))
}

export function isHostAdmin(principal: Principal): boolean {
  if (isHostOwner(principal)) return true
  return isOrganizationSpace(principal) && administersOrganization(principal.organizationRole)
}

export function isOrganizationSpace(principal: Principal): principal is Extract<Principal, { kind: 'org-member' }> {
  return principal.kind === 'org-member' && (principal.hostKind === 'cloud' || principal.hostKind === 'api')
}

export { LOCAL_ORGANIZATION_ID }

export interface AnyOrganization { readonly kind: 'any-organization' }
export const ANY_ORGANIZATION: AnyOrganization = Object.freeze({ kind: 'any-organization' })
export type RecordScope = string | AnyOrganization

export function isAnyOrganization(scope: RecordScope): scope is AnyOrganization {
  return scope === ANY_ORGANIZATION
}

export function recordScopeOf(principal: Principal): RecordScope {
  switch (principal.kind) {
    case 'owner':
      return principal.via === 'local' && machineKind() === 'cloud' ? LOCAL_ORGANIZATION_ID : ANY_ORGANIZATION
    case 'system':
      return ANY_ORGANIZATION
    case 'org-member':
      return principal.organizationId
    case 'guest':
      return principal.organizationId ?? LOCAL_ORGANIZATION_ID
    case 'runner':
      return principal.organizationId
  }
}

export function organizationForNew(principal: Principal): string {
  switch (principal.kind) {
    case 'owner':
    case 'system':
      return cloudOrganizationId() ?? LOCAL_ORGANIZATION_ID
    case 'org-member':
      return principal.organizationId
    case 'guest':
      return principal.organizationId ?? LOCAL_ORGANIZATION_ID
    case 'runner':
      return principal.organizationId
  }
}

export function scopeAdmits(scope: RecordScope, organizationId: string): boolean {
  return isAnyOrganization(scope) || scope === organizationId
}

/** What decides which records a connection reads, apart from its device. Owners read everything, so theirs is null. */
export function standingOf(principal: Principal): string | null {
  switch (principal.kind) {
    case 'org-member':
      return JSON.stringify([principal.kind, principal.userId, principal.organizationId, principal.organizationRole, principal.teamIds.toSorted()])
    case 'guest':
      return JSON.stringify([principal.kind, principal.guestId, principal.share.resource.kind, principal.share.resource.id, principal.share.role, principal.share.actions ?? null, principal.share.linkSecretHash])
    case 'runner':
      return JSON.stringify([principal.kind, principal.hostId, principal.organizationId])
    case 'owner':
    case 'system':
      return null
  }
}

export function principalExpiresAt(principal: Principal): number | null {
  return principal.kind === 'system' ? null : principal.expiresAt
}

export function renewalExpiry(principal: Principal, claims: AccessTokenClaims): number | null {
  if (claims.act) return null
  if (principal.kind === 'owner' && principal.via === 'grant') {
    return claims.sub === principal.userId && claims.access === 'owner' ? claims.exp * 1000 : null
  }
  if (principal.kind !== 'org-member' || claims.sub !== principal.userId || claims.access !== 'org-member') return null
  const listed = claims.organizations?.find((entry) => entry.id === principal.organizationId)
  if (!listed || listed.role !== principal.organizationRole) return null
  const sameTeams = [...listed.teamIds].sort().join('\n') === [...principal.teamIds].sort().join('\n')
  return sameTeams ? claims.exp * 1000 : null
}
