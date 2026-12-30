import { hostPathBaseName, hostPathKey } from '@solus/contracts/host-path'
import type { Project } from '@solus/contracts/projects'
import type { FolderEntry } from '@solus/contracts/types'
import { exactNameMatchesFirst } from './exact-name-match'
import { byPickerOrder, type PickerOrderEntry } from './project-picker-order'

function projectDestinationSearch(query: string) {
  const terms = query.normalize().toLowerCase().split(/\s+/).filter(Boolean)
  return (name: string, path: string): boolean => {
    const text = `${name} ${path}`.normalize().toLowerCase()
    return terms.every((term) => text.includes(term))
  }
}

export interface WorkspaceDestination<T> {
  name: string
  path: string
  /** Null for a folder that no listed project holds. */
  project: T | null
}

interface DestinationSources<T> {
  projects: readonly T[]
  folders: readonly Pick<FolderEntry, 'path' | 'folderName' | 'lastUsedAt' | 'addedAt'>[]
  hostId: string | undefined
  cwd?: string
  pinnedIds: readonly string[]
  lastUsedAt(project: T): number
}

/** Pickable folders on one host, optionally excluding the current workspace. */
export function workspaceDestinations<T extends Pick<Project, 'id' | 'name' | 'roots'>>({
  projects, folders, hostId, cwd, pinnedIds, lastUsedAt,
}: DestinationSources<T>): WorkspaceDestination<T>[] {
  const byPath = new Map<string, { order: PickerOrderEntry; destination: WorkspaceDestination<T> }>()
  const current = cwd === undefined ? undefined : hostPathKey(cwd)
  for (const project of projects) {
    const order = { key: project.id, name: project.name, lastUsed: lastUsedAt(project) }
    for (const root of project.roots) {
      if (root.hostId !== hostId || root.container) continue
      const key = hostPathKey(root.path)
      if (key === current) continue
      const existing = byPath.get(key)
      if (!existing) byPath.set(key, { order, destination: { name: project.name, path: root.path, project } })
      else if (existing.destination.name !== project.name) existing.destination.name += ` · ${project.name}`
    }
  }
  for (const folder of folders) {
    const key = hostPathKey(folder.path)
    if (key === current || byPath.has(key)) continue
    const order = { key, name: folder.folderName, lastUsed: Date.parse(folder.lastUsedAt) || Date.parse(folder.addedAt) || 0 }
    byPath.set(key, { order, destination: { name: folder.folderName, path: folder.path, project: null } })
  }
  const compare = byPickerOrder(pinnedIds)
  return [...byPath.values()].sort((a, b) => compare(a.order, b.order)).map(({ destination }) => destination)
}

export function searchDestinations<T>(destinations: readonly WorkspaceDestination<T>[], query: string): WorkspaceDestination<T>[] {
  const matches = projectDestinationSearch(query)
  return exactNameMatchesFirst(
    destinations.filter(({ name, path }) => matches(name, path)),
    query,
    ({ name, path }) => [name, hostPathBaseName(path)],
  )
}
