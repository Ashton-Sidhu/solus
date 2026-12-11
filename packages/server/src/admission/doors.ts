import { hostPolicies } from '../host/policy/host-policy-store'
import { normalizeDisplayName, type AccessTokenClaims, type HandshakeCredential, type HostKind, type OrganizationRole } from '@solus/contracts/uplink'
import { cloudOrganizationId, machineKind } from '../host/machine-kind'
import type { ResolvedLinkShare } from '../sharing/share-manager'
import type { TokenVerdict } from './access-tokens'
import { isDeviceRevoked, verifySessionToken } from './auth'
import { GRANT_DEVICE_LABEL, GUEST_DEVICE_LABEL, type Principal } from './principal'


export type AdmissionRefusal =
  | 'device-revoked'
  | 'member-required'
  | 'organization-not-listed'
  | 'no-acting-host'
  | 'token-refused'
  | 'pairing-refused'
  | 'not-shared'
  | 'not-accepted'
  | 'personal-host'

export const PERSONAL_HOST_REFUSAL_MESSAGE = 'This is a personal host. Only its owner connects to it. Run organization work on a cloud machine of your organization.'

export function admissionRefusalMessage(reason: AdmissionRefusal): string {
  return reason === 'personal-host' ? PERSONAL_HOST_REFUSAL_MESSAGE : 'unauthorized'
}

export type Admission =
  | { ok: true; principal: Principal; actingHostId?: string }
  | { ok: false; reason: AdmissionRefusal }

export type AdmissionPlace = 'host' | 'api'

interface MemberStanding {
  id: string
  role: OrganizationRole
  teamIds: string[]
}

export const GUEST_VISIT_TTL_MS = 12 * 60 * 60 * 1000

export function principalForClaims(claims: AccessTokenClaims, organizationId: string | undefined, place: AdmissionPlace): Admission {
  const expiresAt = claims.exp * 1000
  const displayName = normalizeDisplayName(claims.displayName) ?? undefined
  if (claims.act) {
    const actingHostId = claims.act.host_id
    if (!actingHostId) return { ok: false, reason: 'no-acting-host' }
    if (isDeviceRevoked(actingHostId)) return { ok: false, reason: 'device-revoked' }
    if (claims.access !== 'org-member') {
      if (place === 'api') return { ok: false, reason: 'member-required' }
      if (organizationId) return { ok: false, reason: 'organization-not-listed' }
      return { ok: true, principal: grantOwner(claims.sub, actingHostId, expiresAt, displayName), actingHostId }
    }
    const named = !organizationId || organizationId === claims.organizationId
    return memberAdmission(claims, named ? { id: claims.organizationId, role: claims.organizationRole, teamIds: claims.teamIds } : undefined, place, actingHostId)
  }
  if (isDeviceRevoked(claims.grant_id)) return { ok: false, reason: 'device-revoked' }
  if (claims.access === 'org-member') return memberAdmission(claims, claims.organizations?.find((entry) => entry.id === organizationId), place)
  if (place === 'api') return { ok: false, reason: 'member-required' }
  return { ok: true, principal: grantOwner(claims.sub, claims.grant_id, expiresAt, displayName) }
}

function memberAdmission(claims: AccessTokenClaims, standing: MemberStanding | undefined, place: AdmissionPlace, actingHostId?: string): Admission {
  const hostKind: HostKind | null = place === 'api' ? 'api' : machineKind() === 'cloud' ? 'cloud' : null
  if (!hostKind) return { ok: false, reason: 'personal-host' }
  if (!standing || (hostKind === 'cloud' && standing.id !== cloudOrganizationId())) return { ok: false, reason: 'organization-not-listed' }
  if (!actingHostId) return { ok: true, principal: { ...member(claims, standing, claims.grant_id, hostKind), grantId: claims.grant_id } }
  return { ok: true, principal: member(claims, standing, actingHostId, hostKind), actingHostId }
}

export async function guestPrincipalFor(
  resolveShareSecret: (secret: string) => Promise<ResolvedLinkShare | null>,
  secret: string,
  guestId: string,
  displayName: string,
): Promise<Admission> {
  const share = await resolveShareSecret(secret)
  if (!share) return { ok: false, reason: 'not-shared' }
  const bound: Extract<Principal, { kind: 'guest' }>['share'] = { resource: share.resource, role: share.role, sharedByUserId: share.sharedByUserId, linkSecretHash: share.linkSecretHash }
  if (share.actions) bound.actions = share.actions
  return {
    ok: true,
    principal: {
      kind: 'guest',
      organizationId: share.organizationId,
      guestId,
      displayName: normalizeDisplayName(displayName) ?? 'Guest',
      deviceId: guestId,
      share: bound,
      expiresAt: Math.min(Date.now() + GUEST_VISIT_TTL_MS, share.expiresAt ?? Number.POSITIVE_INFINITY),
      deviceLabel: GUEST_DEVICE_LABEL,
    },
  }
}

export function pairedPrincipalFor(sessionToken: string): Admission {
  if (hostPolicies().hostSetting('remoteAccess')?.value === false) return { ok: false, reason: 'pairing-refused' }
  const paired = verifySessionToken(sessionToken)
  if (!paired) return { ok: false, reason: 'pairing-refused' }
  return { ok: true, principal: { kind: 'owner', via: 'local', deviceId: paired.deviceId, deviceLabel: paired.deviceLabel, expiresAt: null } }
}

export interface DoorOptions {
  place: AdmissionPlace
  pairingDisabled?: () => boolean
  verifyAccessToken?: (token: string) => Promise<TokenVerdict>
  resolveShareSecret?: (secret: string) => Promise<ResolvedLinkShare | null>
  onPersonToken?: (verdict: Extract<TokenVerdict, { ok: true }>, token: string, organizationId: string | undefined) => void
}

export interface Doors {
  admitCredential(credential: HandshakeCredential): Promise<Admission>
  admitBearer(bearer: string, organizationId: string | undefined): Promise<Admission>
}

export function createDoors(options: DoorOptions): Doors {
  const pairing = (token: string): Admission => options.pairingDisabled?.() ? { ok: false, reason: 'not-accepted' } : pairedPrincipalFor(token)
  const accessToken = async (token: string, organizationId: string | undefined, fromSocket: boolean): Promise<Admission> => {
    if (!options.verifyAccessToken) return { ok: false, reason: 'not-accepted' }
    const verdict = await options.verifyAccessToken(token)
    if (!verdict.ok) return { ok: false, reason: 'token-refused' }
    if (fromSocket && verdict.claims.act && options.place === 'api') return { ok: false, reason: 'not-accepted' }
    const admission = principalForClaims(verdict.claims, organizationId, options.place)
    if (admission.ok && !verdict.claims.act) options.onPersonToken?.(verdict, token, organizationId)
    return admission
  }
  return {
    admitCredential: async (credential) => {
      switch (credential.kind) {
        case 'access-token': return accessToken(credential.token, credential.organizationId, true)
        case 'session-token': return pairing(credential.token)
        case 'share-secret': return options.resolveShareSecret
          ? guestPrincipalFor(options.resolveShareSecret, credential.secret, credential.guestId, credential.displayName)
          : { ok: false, reason: 'not-accepted' }
      }
    },
    admitBearer: async (bearer, organizationId) => {
      if (!bearer || bearer.length > 16_384) return { ok: false, reason: 'not-accepted' }
      return !options.pairingDisabled?.() && !bearer.includes('.') ? pairedPrincipalFor(bearer) : accessToken(bearer, organizationId, false)
    },
  }
}

function grantOwner(userId: string, deviceId: string, expiresAt: number, displayName: string | undefined): Principal {
  const owner: Extract<Principal, { kind: 'owner'; via: 'grant' }> = { kind: 'owner', via: 'grant', userId, deviceId, expiresAt, deviceLabel: GRANT_DEVICE_LABEL }
  if (displayName) owner.displayName = displayName
  return owner
}

function member(claims: AccessTokenClaims, standing: MemberStanding, deviceId: string, hostKind: HostKind): Extract<Principal, { kind: 'org-member' }> {
  const principal: Extract<Principal, { kind: 'org-member' }> = {
    kind: 'org-member',
    userId: claims.sub,
    organizationId: standing.id,
    organizationRole: standing.role,
    teamIds: standing.teamIds,
    hostKind,
    displayName: normalizeDisplayName(claims.displayName) ?? 'Member',
    deviceId,
    expiresAt: claims.exp * 1000,
    deviceLabel: GRANT_DEVICE_LABEL,
  }
  if (claims.picture) principal.avatarUrl = claims.picture
  if (claims.email) principal.email = claims.email
  return principal
}
