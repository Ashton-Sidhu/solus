import { hostPathKey, sameHostPath } from '@solus/contracts/host-path'
import type { Project } from '@solus/contracts/projects'
import type { FolderEntry } from '@solus/contracts/types'

export function projectDestinationSearch(query: string) {
  const terms = query.normalize().toLowerCase().split(/\s+/).filter(Boolean)
  return (name: string, path: string): boolean => {
    const text = `${name} ${path}`.normalize().toLowerCase()
    return terms.every((term) => text.includes(term))
  }
}

export function workspaceDestinations(
  items: readonly Pick<Project, 'name' | 'roots'>[],
  hostId: string | undefined,
  tracked: readonly Pick<FolderEntry, 'path' | 'folderName'>[],
  cwd: string,
  preferredPath?: string,
) {
  const byPath = new Map<string, { name: string; path: string }>()
  const current = hostPathKey(cwd)
  for (const item of items) {
    for (const root of item.roots) {
      if (root.hostId !== hostId || root.container) continue
      const key = hostPathKey(root.path)
      if (key === current) continue
      const existing = byPath.get(key)
      if (!existing) byPath.set(key, { name: item.name, path: root.path })
      else if (existing.name !== item.name) existing.name += ` · ${item.name}`
    }
  }
  for (const project of tracked) {
    const key = hostPathKey(project.path)
    if (key !== current && !byPath.has(key)) byPath.set(key, { name: project.folderName, path: project.path })
  }
  const destinations = [...byPath.values()]
  if (preferredPath) {
    const index = destinations.findIndex(({ path }) => sameHostPath(path, preferredPath))
    if (index > 0) destinations.unshift(...destinations.splice(index, 1))
  }
  return destinations
}
