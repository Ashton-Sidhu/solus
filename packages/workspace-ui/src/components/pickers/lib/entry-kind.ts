import type { DirectoryEntry } from '@solus/contracts/types'

export function entryKindLabel(entry: DirectoryEntry): string {
  if (!entry.isDir) return 'File'
  if (entry.isProject) return 'Project'
  if (entry.isRepo) return 'Git repository'
  return 'Folder'
}

export function entryCountLabel(count: number, includesFiles: boolean): string {
  const noun = includesFiles ? 'item' : 'folder'
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}
