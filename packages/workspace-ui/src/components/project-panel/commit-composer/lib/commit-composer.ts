import type { ChangedFileStat } from '@solus/contracts/git-types'

export function orderedSelection(files: ChangedFileStat[], selected: ReadonlySet<string>): ChangedFileStat[] {
  return files.filter((file) => selected.has(file.path))
}

export function filterFiles(files: ChangedFileStat[], query: string): ChangedFileStat[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return files
  return files.filter((file) => {
    const path = file.path.toLowerCase()
    return terms.every((term) => path.includes(term))
  })
}

export function splitPath(path: string): { folders: string; name: string } {
  const cut = path.lastIndexOf('/')
  return cut === -1 ? { folders: '', name: path } : { folders: path.slice(0, cut + 1), name: path.slice(cut + 1) }
}

export const STATUS_TONE_CLASS = {
  A: 'text-(--solus-status-complete)',
  M: 'text-(--solus-accent)',
  D: 'text-(--solus-status-error)',
  R: 'text-(--solus-status-running)',
} satisfies Record<ChangedFileStat['status'], string>
