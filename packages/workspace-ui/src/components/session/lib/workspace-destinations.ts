import { hostPathKey } from '@solus/contracts/host-path'
import type { ProjectEntry } from '@solus/contracts/types'
import type { ProjectItem } from '../../../contexts/project-list/project-list'

export function workspaceDestinations(
  items: readonly Pick<ProjectItem, 'name' | 'roots'>[],
  installationId: string | undefined,
  tracked: readonly Pick<ProjectEntry, 'path' | 'folderName'>[],
  cwd: string,
) {
  const destinations: { name: string; path: string }[] = []
  const namedPaths = new Set<string>()
  const current = hostPathKey(cwd)
  for (const item of items) {
    for (const root of item.roots) {
      if (root.installationId !== installationId || root.container) continue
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
  return destinations
}
