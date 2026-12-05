import type { DirectoryMember, DirectoryTeam, OrganizationDirectory } from '@solus/contracts/uplink'
import { userKey, type User } from '@solus/contracts/user'

export interface OrganizationPeople {
  organizationId: string
  name: string
  members: User[]
  teams: DirectoryTeam[]
}

export function memberUser(member: DirectoryMember): User {
  const user: User = { id: { kind: 'account', accountId: member.userId }, displayName: member.name }
  if (member.email) user.email = member.email
  if (member.image) user.avatarUrl = member.image
  return user
}

export function organizationPeople(directory: OrganizationDirectory): OrganizationPeople {
  return {
    organizationId: directory.organizationId,
    name: directory.name,
    members: directory.members.map(memberUser),
    teams: directory.teams,
  }
}

export function memberByKey(people: OrganizationPeople | null, key: string): User | undefined {
  return people?.members.find((member) => userKey(member.id) === key)
}
