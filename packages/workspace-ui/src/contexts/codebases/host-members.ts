import type { CodebaseMember } from '@solus/contracts/codebases'
import { sameHostPath } from '@solus/contracts/host-path'
import type { CodebaseHostMembers } from './codebases.store.svelte'

export interface HostMemberRead {
  members: CodebaseMember[]
  isRead: boolean
}

export function membersOnHost(groups: readonly CodebaseHostMembers[], serverId: string): HostMemberRead {
  const group = groups.find((each) => each.serverId === serverId)
  if (!group) return { members: [], isRead: false }
  const members = group.roots.flatMap((root) => (root.member ? [root.member, ...root.found] : root.found))
  return { members, isRead: group.state === 'ready' || group.isStale }
}

export function memberAt(members: readonly CodebaseMember[], path: string | null | undefined): CodebaseMember | null {
  if (!path) return null
  return members.find((member) => sameHostPath(member.path, path)) ?? null
}
