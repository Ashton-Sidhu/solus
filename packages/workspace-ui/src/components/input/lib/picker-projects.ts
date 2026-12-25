import { exactNameMatchesFirst } from '@solus/client-core/exact-name-match'
import type { ProjectIconSource } from '@solus/client-core/project-icon'
import type { Project } from '@solus/contracts/projects'
import { matchesSearch } from '../../../lib/search-match'
import type { ProjectItem } from '../../../contexts/projects/project-items'
import type { LogicalProject } from '../../../contexts/projects/project-catalog'
import type { ProjectChipOption } from './project-choice'
import type { FolderChipOption } from './folder-chip-options'

export type PickerRow =
  | { kind: 'project'; key: string; option: ProjectChipOption }
  | { kind: 'folder'; key: string; option: FolderChipOption }
  | { kind: 'not-here'; key: string; projectId: string; name: string; icon: ProjectIconSource }

export interface PickerRowSources {
  projectOption(project: Project): ProjectChipOption | null
  folderOption(folder: LogicalProject): FolderChipOption | null
  lastUsedAt(item: ProjectItem): number
}

function rowOf(item: ProjectItem, sources: PickerRowSources): PickerRow | null {
  if (item.saved) {
    const option = sources.projectOption(item.saved)
    return option ? { kind: 'project', key: item.id, option: { ...option, name: item.name, icon: item } } : null
  }
  if (item.folder) {
    const option = sources.folderOption(item.folder)
    return option ? { kind: 'folder', key: item.id, option } : null
  }
  return { kind: 'not-here', key: item.id, projectId: item.id, name: item.name, icon: item }
}

function rowName(row: PickerRow): string {
  if (row.kind === 'project') return row.option.name
  if (row.kind === 'folder') return `${row.option.label} ${row.option.key}`
  return row.name
}

function rowNames(row: PickerRow): string[] {
  if (row.kind === 'project') return [row.option.name, ...row.option.roots.map((root) => root.name)]
  if (row.kind === 'folder') return [row.option.label]
  return [row.name]
}

function searchRows(rows: readonly PickerRow[], query: string): PickerRow[] {
  return exactNameMatchesFirst(rows.filter((row) => matchesSearch(rowName(row), query)), query, rowNames)
}

export function pickerRows(
  yours: readonly ProjectItem[],
  pinnedIds: readonly string[],
  sources: PickerRowSources,
  currentFolder: FolderChipOption | null,
  query: string,
): PickerRow[] {
  const byId = new Map(yours.map((item) => [item.id, item]))
  const pinned = new Set(pinnedIds)
  const lastUsed = new Map(yours.map((item) => [item.id, sources.lastUsedAt(item)]))
  const recent = yours.filter((item) => !pinned.has(item.id)).sort((a, b) => (lastUsed.get(b.id) ?? 0) - (lastUsed.get(a.id) ?? 0))
  const ordered = [...pinnedIds.flatMap((id) => byId.get(id) ?? []), ...recent]
  const rows = ordered.flatMap((item) => rowOf(item, sources) ?? [])
  if (currentFolder && !rows.some((row) => row.kind === 'folder' && row.option.key === currentFolder.key)) {
    rows.unshift({ kind: 'folder', key: `current:${currentFolder.key}`, option: currentFolder })
  }
  return searchRows(rows, query)
}

export function folderPickerRows(options: readonly FolderChipOption[], query: string): PickerRow[] {
  return searchRows(options.map((option): PickerRow => ({ kind: 'folder', key: option.key, option })), query)
}
