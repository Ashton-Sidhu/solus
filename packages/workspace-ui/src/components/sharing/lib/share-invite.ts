import type { ShareResourceKind } from '@solus/contracts/sharing'
import type { OrganizationPeople } from '../../users/lib/organization-people'

/**
 * The share dialog's header (docs/plans/multiplayer-sharing.md §4.1): its title,
 * and whether the field that adds a person by name can be used now. A host
 * shares with a person by their account, a team, or the organization
 * (`shareNamedSubjectSchema`); the people come from the organization's
 * directory. An email outside the organization names nobody the host knows, so
 * the field only finds members: an invitation into the organization is made on
 * Solus Cloud.
 */

/** "Share “Fix the login bug”", or "Share session" when the resource has no title. */
export function shareDialogTitle(title: string, kind: ShareResourceKind): string {
  const name = title.trim()
  return name ? `Share “${name}”` : `Share ${kind}`
}

/**
 * What the add-people row shows. `ready` and `loading` show the field; every
 * other state replaces it with one line that says why, so the header never
 * holds an empty band and never offers a field that cannot add anybody.
 */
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
  /** The reader may change who has access (owner or editor). */
  canShare: boolean
  isSignedIn: boolean
  /** The organization the account works in; null with none. */
  organizationId: string | null
  organizationName: string | null
  /** The organization's people have answered, or failed to. */
  peopleLoaded: boolean
  directory: OrganizationPeople | null
  /** A member can reach the host that holds the resource (host-sharing.md §4.3). */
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
  // The reader is a member too: one member is only them.
  if (facts.directory.members.length <= 1) return { kind: 'alone', organizationName, organizationId: facts.organizationId }
  return { kind: 'ready', organizationName }
}

/** The line that replaces the field when it cannot add anybody; null while the field shows. */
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

/** What the field says under it when a search finds nobody to add. */
export function noMatchMessage(query: string, organizationName: string): string {
  return looksLikeEmail(query)
    ? `Nobody in ${organizationName} has this email. Invite them to ${organizationName} on Solus Cloud first.`
    : `Nobody in ${organizationName} matches.`
}

function looksLikeEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim())
}

/** The highlighted suggestion after an arrow key: it wraps at both ends; -1 with none. */
export function movedCandidate(index: number, count: number, step: 1 | -1): number {
  if (count === 0) return -1
  if (index < 0) return step === 1 ? 0 : count - 1
  return (index + step + count) % count
}
