import type { ProjectFilesArchiveResult } from '@solus/contracts/rpc'
import { entryDisplayName, isFolderPath, parentDirectoryOf } from './file-tree-mutations'

const NAMED_MISSING_FILES = 3

/** A selected folder covers everything in it, so a selected row inside it adds nothing. */
export function topLevelPaths(paths: readonly string[]): string[] {
  const folders = new Set(paths.filter(isFolderPath))
  return paths.filter((path) => {
    const bare = isFolderPath(path) ? path.slice(0, -1) : path
    for (let parent = parentDirectoryOf(bare); parent; parent = parentDirectoryOf(parent.slice(0, -1))) {
      if (folders.has(parent)) return false
    }
    return true
  })
}

export function saveSelectionLabel(paths: readonly string[]): string {
  if (paths.length === 1) return isFolderPath(paths[0]) ? 'Save folder' : 'Save file'
  return `Save ${paths.length} ${paths.some(isFolderPath) ? 'items' : 'files'}`
}

export function missingFromArchive({ skipped, isTruncated }: Pick<ProjectFilesArchiveResult, 'skipped' | 'isTruncated'>): string | undefined {
  const reasons: string[] = []
  if (skipped.length) {
    const named = skipped.slice(0, NAMED_MISSING_FILES).map(entryDisplayName).join(', ')
    const unnamed = skipped.length - NAMED_MISSING_FILES
    const count = skipped.length === 1 ? '1 file' : `${skipped.length} files`
    reasons.push(`Could not read ${count}: ${named}${unnamed > 0 ? ` and ${unnamed} more` : ''}.`)
  }
  if (isTruncated) reasons.push('This checkout has more files than Solus can list, so a folder can lack some of its files.')
  return reasons.length ? reasons.join(' ') : undefined
}
