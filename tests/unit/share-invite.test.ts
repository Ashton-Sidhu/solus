import { describe, expect, test } from 'bun:test'
import { organizationPeople } from '@solus/workspace-ui/components/users/lib/organization-people'
import {
  inviteField,
  inviteFieldNote,
  movedCandidate,
  noMatchMessage,
  shareDialogTitle,
  type InviteFieldFacts,
} from '../../packages/workspace-ui/src/components/sharing/lib/share-invite'

// docs/plans/multiplayer-sharing.md §4.1: the share dialog names what is shared,
// and its add-people field is there only when it can add somebody. The host
// shares with a member's account, a team, or the organization
// (`shareNamedSubjectSchema`), so the people come from the organization's
// directory; an email outside it names nobody the host knows.

const acme = (members: Array<{ userId: string; name: string; email?: string }>) => organizationPeople({
  organizationId: 'org1',
  name: 'Acme',
  members: members.map((member) => ({ ...member, role: 'member' as const })),
  teams: [],
})

const ready: InviteFieldFacts = {
  canShare: true,
  isSignedIn: true,
  organizationId: 'org1',
  organizationName: 'Acme Window',
  peopleLoaded: true,
  directory: acme([{ userId: 'alice', name: 'Alice' }, { userId: 'bob', name: 'Bob' }]),
  membersReachable: true,
}

describe('shareDialogTitle', () => {
  test('names the resource in quotes', () => {
    expect(shareDialogTitle('Fix the login bug', 'session')).toBe('Share “Fix the login bug”')
  })

  test('falls back to the kind when the title is blank, so the header is never empty', () => {
    expect(shareDialogTitle('   ', 'session')).toBe('Share session')
    expect(shareDialogTitle('', 'work')).toBe('Share work')
  })
})

describe('inviteField', () => {
  test('offers the field when the organization has someone else to add', () => {
    expect(inviteField(ready)).toEqual({ kind: 'ready', organizationName: 'Acme' })
  })

  test('a viewer gets no field and no note: they cannot change who has access', () => {
    const field = inviteField({ ...ready, canShare: false })
    expect(field.kind).toBe('hidden')
    expect(inviteFieldNote(field)).toBeNull()
  })

  test('signed out, there are no people to add, and the note says how to get them', () => {
    const field = inviteField({ ...ready, isSignedIn: false, organizationId: null, directory: null })
    expect(field.kind).toBe('signed-out')
    expect(inviteFieldNote(field)).toContain('Sign in')
  })

  test('an account in no organization has nobody to add by name', () => {
    const field = inviteField({ ...ready, organizationId: null, organizationName: null, directory: null })
    expect(field.kind).toBe('no-organization')
    expect(inviteFieldNote(field)).not.toBeNull()
  })

  test('a host members cannot reach refuses named rows, so the field is not offered', () => {
    const field = inviteField({ ...ready, membersReachable: false })
    expect(field).toEqual({ kind: 'unreachable', organizationName: 'Acme' })
    expect(inviteFieldNote(field)).toContain('Sign in to Solus Cloud in the desktop app')
  })

  test('while the people load, the field shows disabled, not a note', () => {
    const field = inviteField({ ...ready, peopleLoaded: false, directory: null })
    expect(field).toEqual({ kind: 'loading', organizationName: 'Acme Window' })
    expect(inviteFieldNote(field)).toBeNull()
  })

  test('a directory that failed to load says so instead of an empty field', () => {
    const field = inviteField({ ...ready, directory: null })
    expect(field.kind).toBe('failed')
    expect(inviteFieldNote(field)).toContain("Couldn't load")
  })

  test('an organization of one has nobody else, and points to inviting into the organization', () => {
    const field = inviteField({ ...ready, directory: acme([{ userId: 'alice', name: 'Alice' }]) })
    expect(field).toEqual({ kind: 'alone', organizationName: 'Acme', organizationId: 'org1' })
    expect(inviteFieldNote(field)).toBe('Nobody else is in Acme yet.')
  })
})

describe('noMatchMessage', () => {
  test('an email outside the organization is not invited by the host: it says where to invite them', () => {
    expect(noMatchMessage('carol@elsewhere.test', 'Acme')).toBe('Nobody in Acme has this email. Invite them to Acme on Solus Cloud first.')
  })

  test('a name that matches nobody says only that', () => {
    expect(noMatchMessage('carol', 'Acme')).toBe('Nobody in Acme matches.')
  })
})

describe('movedCandidate', () => {
  test('arrows wrap at both ends', () => {
    expect(movedCandidate(2, 3, 1)).toBe(0)
    expect(movedCandidate(0, 3, -1)).toBe(2)
    expect(movedCandidate(0, 3, 1)).toBe(1)
  })

  test('no suggestions, nothing highlighted', () => {
    expect(movedCandidate(0, 0, 1)).toBe(-1)
  })
})
