import type { ShareResourceKind } from '@solus/contracts/sharing'
import type { OrganizationPeople } from '../../users/lib/organization-people'


export function shareDialogTitle(title: string, kind: ShareResourceKind): string {
  const name = title.trim()
  return name ? `Share “${name}”` : `Share ${kind}`
}

export type InviteField =
  | { kind: 'hidden' }
  | { kind: 'signed-out' }
  | { kind: 'no-organization' }
  | { kind: 'unreachable'; organizationName: string }
  | { kind: 'loading'; organizationName: string }
  | { kind: 'failed'; organizationName: string }
  | { kind: 'alone'; organizationName: string; organizationId: string }
  | { kind: 'ready'; organizationName: string }

export interface InviteFieldFacts {
  canShare: boolean
  isSignedIn: boolean
  organizationId: string | null
  organizationName: string | null
  peopleLoaded: boolean
  directory: OrganizationPeople | null
  membersReachable: boolean
}

export function inviteField(facts: InviteFieldFacts): InviteField {
  if (!facts.canShare) return { kind: 'hidden' }
  if (!facts.isSignedIn) return { kind: 'signed-out' }
  if (!facts.organizationId) return { kind: 'no-organization' }
  const organizationName = facts.directory?.name ?? facts.organizationName ?? 'your organization'
  if (!facts.membersReachable) return { kind: 'unreachable', organizationName }
  if (!facts.peopleLoaded) return { kind: 'loading', organizationName }
  if (!facts.directory) return { kind: 'failed', organizationName }
  if (facts.directory.members.length <= 1) return { kind: 'alone', organizationName, organizationId: facts.organizationId }
  return { kind: 'ready', organizationName }
}

export function inviteFieldNote(field: InviteField): string | null {
  switch (field.kind) {
    case 'hidden':
    case 'loading':
    case 'ready':
      return null
    case 'signed-out': return 'Sign in to share with people, a team, or your organization.'
    case 'no-organization': return 'Join an organization on Solus Cloud to share with people by name.'
    case 'unreachable': return `Sign in to Solus Cloud in the desktop app on this computer to share with people in ${field.organizationName}.`
    case 'failed': return `Couldn't load the people in ${field.organizationName}.`
    case 'alone': return `Nobody else is in ${field.organizationName} yet.`
  }
}

export function noMatchMessage(query: string, organizationName: string): string {
  return looksLikeEmail(query)
    ? `Nobody in ${organizationName} has this email. Invite them to ${organizationName} on Solus Cloud first.`
    : `Nobody in ${organizationName} matches.`
}

function looksLikeEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim())
}

export function movedCandidate(index: number, count: number, step: 1 | -1): number {
  if (count === 0) return -1
  if (index < 0) return step === 1 ? 0 : count - 1
  return (index + step + count) % count
}
