import type { ProjectRef } from '../../../contexts/projects/project-catalog'
import type { SidebarSession } from './sidebar-rows'
import { sameHostPath } from '@solus/contracts/host-path'

export function folderMovePath(
  row: Pick<SidebarSession, 'serverId' | 'groupKey' | 'projectKey'>,
  folderKey: string,
  checkouts: readonly ProjectRef[],
): string | null {
  if (row.groupKey === folderKey) return null
  const path = checkouts.find((checkout) => checkout.serverId === row.serverId)?.projectRoot
  return path && !sameHostPath(path, row.projectKey) ? path : null
}
