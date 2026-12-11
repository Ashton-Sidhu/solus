import type { MemberFolderState, ProjectFolderSuggestion } from '@solus/contracts/projects'
import type { ProjectHostFolders } from '../../projects/projects'

export interface ProjectFolderRow {
  readonly key: string
  readonly hostId: string
  readonly path: string
  readonly name: string
  readonly state: MemberFolderState | null
  readonly isFound: boolean
  readonly otherHost: { readonly label: string | null } | null
}

export interface ProjectFolderSection {
  readonly rows: readonly ProjectFolderRow[]
  readonly suggestions: readonly ProjectFolderSuggestion[]
  readonly isLoading: boolean
}

function shownName(name: string, path: string): string {
  return name.trim() || path
}

function hostRows(host: ProjectHostFolders, isOwn: boolean): ProjectFolderRow[] {
  const otherHost = isOwn ? null : { label: host.label }
  const row = (path: string, name: string, state: MemberFolderState | null, isFound: boolean): ProjectFolderRow => ({
    key: `${host.hostId}\n${path}`,
    hostId: host.hostId,
    path,
    name: shownName(name, path),
    state,
    isFound,
    otherHost,
  })
  return host.roots.flatMap(({ root, member, found }) => [
    row(root.path, root.name, member?.state ?? null, false),
    ...found.map((repository) => row(repository.path, repository.name, repository.state, true)),
  ])
}

export function projectFolderSection(hosts: readonly ProjectHostFolders[], hostId: string): ProjectFolderSection {
  const own = hosts.find((host) => host.hostId === hostId)
  const ownRows = own ? hostRows(own, true) : []
  const shownPaths = new Set(ownRows.map((row) => row.path))
  const suggestions: ProjectFolderSuggestion[] = []
  for (const { suggestions: found } of own?.roots ?? []) {
    for (const suggestion of found) {
      if (shownPaths.has(suggestion.path)) continue
      shownPaths.add(suggestion.path)
      suggestions.push({ path: suggestion.path, name: shownName(suggestion.name, suggestion.path) })
    }
  }
  return {
    rows: [...ownRows, ...hosts.filter((host) => host !== own).flatMap((host) => hostRows(host, false))],
    suggestions,
    isLoading: own?.state === 'loading',
  }
}
