import { parseUserKey, userKey, type User } from '@solus/contracts/user'
import type { ShareList, ShareResource } from '@solus/contracts/sharing'
import type { PersonMention } from '@solus/contracts/mentions'
import type { PlanComment } from '@solus/contracts/types'
import { memberByKey, type OrganizationPeople } from '../../users/lib/organization-people'


export interface MentionScope {
  serverId: string
  organizationId: string
  resource: ShareResource
  title: string
  recentUserIds: readonly string[]
}

export type PersonStanding =
  | { kind: 'member'; user: User }
  | { kind: 'left' }
  | { kind: 'unknown' }

export function hasOrganization(scope: MentionScope | null): scope is MentionScope {
  return !!scope && scope.organizationId !== 'local'
}

export function scopeDirectory(
  scope: MentionScope | null,
  directory: OrganizationPeople | null | undefined,
): OrganizationPeople | null {
  if (!hasOrganization(scope) || !directory) return null
  return directory.organizationId === scope.organizationId ? directory : null
}

export function personStanding(userId: string, directory: OrganizationPeople | null): PersonStanding {
  if (!directory) return { kind: 'unknown' }
  const member = memberByKey(directory, userId)
  return member ? { kind: 'member', user: member } : { kind: 'left' }
}

export function mentionLabel(mention: PersonMention, standing: PersonStanding): string {
  return `@${standing.kind === 'member' ? standing.user.displayName : mention.name}`
}

export function mentionUser(mention: PersonMention, standing: PersonStanding): User | null {
  if (standing.kind === 'left') return null
  if (standing.kind === 'member') return standing.user
  return { id: parseUserKey(mention.userId), displayName: mention.name }
}

export function mentionCandidates(
  directory: OrganizationPeople | null,
  recentUserIds: readonly string[],
  query: string,
): User[] {
  if (!directory) return []
  const needle = query.trim().toLowerCase()
  const recency = new Map(recentUserIds.map((userId, index) => [userId, index]))
  return directory.members
    .filter((member) => !needle || matchesMember(member, needle))
    .sort((left, right) => {
      const leftRank = recency.get(userKey(left.id)) ?? Number.POSITIVE_INFINITY
      const rightRank = recency.get(userKey(right.id)) ?? Number.POSITIVE_INFINITY
      if (leftRank !== rightRank) return leftRank - rightRank
      return left.displayName.localeCompare(right.displayName)
    })
}

function matchesMember(member: User, needle: string): boolean {
  const name = member.displayName.toLowerCase()
  if (name.startsWith(needle)) return true
  if (name.split(/\s+/).some((word) => word.startsWith(needle))) return true
  return !!member.email?.toLowerCase().startsWith(needle)
}

export function mentionQuery(textBeforeCursor: string): string | null {
  const match = /(?:^|\s)@([^\s@[\]()][^@[\]()\n]{0,39})?$/.exec(textBeforeCursor)
  return match ? (match[1] ?? '') : null
}

export function personCanOpen(userId: string, list: ShareList | undefined, directory: OrganizationPeople | null): boolean | null {
  if (!directory || !list) return null
  const teamIds = new Set(directory.teams.filter((team) => team.memberUserIds.includes(userId)).map((team) => team.teamId))
  const isMember = !!memberByKey(directory, userId)
  return list.ownerKey === userId || list.entries.some(({ subject }) =>
    (subject.kind === 'user' && subject.id === userId)
    || (subject.kind === 'team' && teamIds.has(subject.id))
    || (subject.kind === 'organization' && isMember && subject.id === directory.organizationId))
}

export function recentCommentAuthors(comments: readonly PlanComment[]): string[] {
  const written: { userId: string; at: number }[] = []
  for (const comment of comments) {
    if (comment.author?.kind === 'user') written.push({ userId: userKey(comment.author.user.id), at: comment.createdAt ?? 0 })
    for (const reply of comment.replies ?? []) {
      if (reply.author?.kind === 'user') written.push({ userId: userKey(reply.author.user.id), at: reply.createdAt })
    }
  }
  written.sort((left, right) => right.at - left.at)
  return [...new Set(written.map((entry) => entry.userId))]
}
