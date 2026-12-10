import type { ProjectMemberFolder } from '@solus/contracts/projects'
import { sameHostPath } from '@solus/contracts/host-path'
import type { ProjectHostFolders } from './project-copies.svelte'

export interface HostMemberRead {
  members: ProjectMemberFolder[]
  isRead: boolean
}

export function membersOnHost(groups: readonly ProjectHostFolders[], serverId: string): HostMemberRead {
  const group = groups.find((each) => each.serverId === serverId)
  if (!group) return { members: [], isRead: false }
  const members = group.roots.flatMap((root) => (root.member ? [root.member, ...root.found] : root.found))
  return { members, isRead: group.state === 'ready' || group.isStale }
}

export function memberAt(members: readonly ProjectMemberFolder[], path: string | null | undefined): ProjectMemberFolder | null {
  if (!path) return null
  return members.find((member) => sameHostPath(member.path, path)) ?? null
}
