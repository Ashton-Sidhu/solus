import { parseUserKey, type UserId } from '@solus/contracts/user'
import type { Principal } from '../admission/principal'
import { createLogger } from '../logger'
import type { HostStanding } from './organizations'
import { isHostUserKey } from './host-user'

const log = createLogger('main', 'departed-members')


export function hasLeftOrganization(standing: HostStanding | null, organizationId: string, userId: string): boolean {
  if (!standing || isHostUserKey(userId) || userId === standing.owner?.userId) return false
  const members = standing.organizations.find((entry) => entry.organizationId === organizationId)?.memberUserIds
  return members !== undefined && !members.includes(userId)
}

export function isDepartedPrincipal(standing: HostStanding | null, principal: Principal): boolean {
  return principal.kind === 'org-member' && hasLeftOrganization(standing, principal.organizationId, principal.userId)
}

export function departedSeatUsers(standing: HostStanding | null, seatUserIds: readonly string[]): string[] {
  if (!standing) return []
  const shared = standing.organizations.filter((entry) => entry.shared)
  if (!shared.length || shared.some((entry) => !entry.memberUserIds)) return []
  const members = new Set(shared.flatMap((entry) => entry.memberUserIds ?? []))
  const owner = standing.owner?.userId
  return seatUserIds.filter((userId) => userId !== owner && !members.has(userId))
}

export interface DepartedMemberDeps {
  seats: { memberUserIds(): string[]; remove(userId: UserId): Promise<number> }
  disconnectWhere: (predicate: (principal: Principal) => boolean, reason: string) => number
}

export async function removeDepartedMembers(standing: HostStanding | null, deps: DepartedMemberDeps): Promise<{ seatUserIds: string[]; socketsClosed: number }> {
  const socketsClosed = deps.disconnectWhere((principal) => isDepartedPrincipal(standing, principal), 'member-removed')
  const seatUserIds = departedSeatUsers(standing, deps.seats.memberUserIds())
  for (const userId of seatUserIds) await deps.seats.remove(parseUserKey(userId))
  if (socketsClosed || seatUserIds.length) log.info('departed_members_removed', { seatUserIds, socketsClosed })
  return { seatUserIds, socketsClosed }
}
