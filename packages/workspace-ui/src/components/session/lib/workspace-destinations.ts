import type { ProjectRef } from '../../../contexts/projects/project-catalog'
import type { SidebarSession } from './sidebar-rows'
import { hostPathKey, sameHostPath } from '@solus/contracts/host-path'
import type { FolderEntry } from '@solus/contracts/types'
import type { ProjectItem } from '../../../contexts/projects/project-items'

export function workspaceDestinations(
  items: readonly Pick<ProjectItem, 'name' | 'roots'>[],
  hostId: string | undefined,
  tracked: readonly Pick<FolderEntry, 'path' | 'folderName'>[],
  cwd: string,
  preferredPath?: string,
) {
  const destinations: { name: string; path: string }[] = []
  const namedPaths = new Set<string>()
  const current = hostPathKey(cwd)
  for (const item of items) {
    for (const root of item.roots) {
      if (root.hostId !== hostId || root.container) continue
      const key = hostPathKey(root.path)
      if (key === current) continue
      namedPaths.add(key)
      destinations.push({ name: item.name, path: root.path })
    }
  }
  for (const project of tracked) {
    const key = hostPathKey(project.path)
    if (key !== current && !namedPaths.has(key)) destinations.push({ name: project.folderName, path: project.path })
  }
  if (preferredPath) {
    const index = destinations.findIndex(({ path }) => sameHostPath(path, preferredPath))
    if (index > 0) destinations.unshift(...destinations.splice(index, 1))
  }
  return destinations
}

export function folderMovePath(
  row: Pick<SidebarSession, 'serverId' | 'groupKey' | 'projectKey'>,
  folderKey: string,
  checkouts: readonly ProjectRef[],
): string | null {
  if (row.groupKey === folderKey) return null
  const path = checkouts.find((checkout) => checkout.serverId === row.serverId)?.projectRoot
  return path && !sameHostPath(path, row.projectKey) ? path : null
}
