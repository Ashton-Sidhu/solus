import { codebaseMark, type CodebaseMark } from '@solus/contracts/codebase-badge'
import type { Codebase } from '@solus/contracts/codebases'
import { matchesSearch } from '../../../lib/search-match'
import type { ProjectItem } from '../../../contexts/project-list/project-list'
import type { LogicalProject } from '../../../contexts/projects/project-catalog'
import type { CodebaseChipOption } from './codebase-choice'
import type { ProjectChipOption } from './project-chip-options'

export type PickerRow =
  | { kind: 'codebase'; key: string; option: CodebaseChipOption }
  | { kind: 'folder'; key: string; option: ProjectChipOption }
  | { kind: 'not-here'; key: string; projectId: string; name: string; mark: CodebaseMark }

export interface PickerRowSources {
  codebaseOption(codebase: Codebase): CodebaseChipOption | null
  folderOption(folder: LogicalProject): ProjectChipOption | null
  lastUsedAt(item: ProjectItem): number
}

function rowOf(item: ProjectItem, sources: PickerRowSources): PickerRow | null {
  if (item.codebase) {
    const option = sources.codebaseOption(item.codebase)
    return option ? { kind: 'codebase', key: item.id, option: { ...option, name: item.name, mark: codebaseMark(item) } } : null
  }
  if (item.folder) {
    const option = sources.folderOption(item.folder)
    return option ? { kind: 'folder', key: item.id, option } : null
  }
  return { kind: 'not-here', key: item.id, projectId: item.id, name: item.name, mark: codebaseMark(item) }
}

function rowName(row: PickerRow): string {
  if (row.kind === 'codebase') return row.option.name
  if (row.kind === 'folder') return `${row.option.label} ${row.option.key}`
  return row.name
}

export function pickerRows(
  yours: readonly ProjectItem[],
  pinnedIds: readonly string[],
  sources: PickerRowSources,
  currentFolder: ProjectChipOption | null,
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
  return rows.filter((row) => matchesSearch(rowName(row), query))
}

export function folderPickerRows(options: readonly ProjectChipOption[], query: string): PickerRow[] {
  return options
    .map((option): PickerRow => ({ kind: 'folder', key: option.key, option }))
    .filter((row) => matchesSearch(rowName(row), query))
}
