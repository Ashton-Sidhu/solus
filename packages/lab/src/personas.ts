import type { HostKind, OrganizationRole } from '@solus/contracts/uplink'

export type Persona =
  | { id: string; kind: 'host-owner'; userId: string; displayName: string }
  | { id: string; kind: 'org-member'; userId: string; displayName: string; organizationId: string; organizationRole: OrganizationRole; teamIds: string[] }
  | { id: string; kind: 'guest'; guestId: string; displayName: string }

export const ORGANIZATION_ID = 'org-lab'
export const OTHER_ORGANIZATION_ID = 'org-elsewhere'
export const TEAM_A = 'team-a'

export const PERSONAS = {
  alice: { id: 'alice', kind: 'org-member', userId: 'user-alice', displayName: 'Alice', organizationId: ORGANIZATION_ID, organizationRole: 'owner', teamIds: [] },
  bob: { id: 'bob', kind: 'org-member', userId: 'user-bob', displayName: 'Bob', organizationId: ORGANIZATION_ID, organizationRole: 'member', teamIds: [] },
  cara: { id: 'cara', kind: 'org-member', userId: 'user-cara', displayName: 'Cara', organizationId: ORGANIZATION_ID, organizationRole: 'member', teamIds: [TEAM_A] },
  dan: { id: 'dan', kind: 'org-member', userId: 'user-dan', displayName: 'Dan', organizationId: ORGANIZATION_ID, organizationRole: 'member', teamIds: [] },
  maya: { id: 'maya', kind: 'guest', guestId: 'guest-maya-0123456789', displayName: 'Maya' },
  carol: { id: 'carol', kind: 'org-member', userId: 'user-carol', displayName: 'Carol', organizationId: OTHER_ORGANIZATION_ID, organizationRole: 'owner', teamIds: [] },
} as const satisfies Record<string, Persona>

export type PersonaId = keyof typeof PERSONAS

const PERSONA_TABLE = new Map<string, Persona>(Object.values(PERSONAS).map((persona) => [persona.id, persona]))

export function personaForHost(id: string, hostKind: HostKind): Persona {
  const persona = PERSONA_TABLE.get(id)
  if (!persona) throw new Error(`Unknown persona "${id}"`)
  if (hostKind === 'personal' && id === 'alice' && persona.kind === 'org-member') {
    return { id: 'alice', kind: 'host-owner', userId: persona.userId, displayName: persona.displayName }
  }
  return persona
}
