import { join } from 'path'
import { hostPathBaseName, relativeHostPath, sameHostPath, trimTrailingSeparators } from '@solus/contracts/host-path'
import type { FileMatch } from '@solus/contracts/types'
import { createLogger } from '../logger'
import { isInsideRoot } from '../paths'
import { getFinder } from './file-finder'

const log = createLogger('main', 'file-search')

export const FILE_SEARCH_PAGE_SIZE = 25

export const WORKING_DIRECTORY_BOOST = 0.1

interface RankedMatch {
  match: FileMatch
  score: number
}

export function searchRoots(roots: readonly string[]): string[] {
  const kept: string[] = []
  for (const [index, root] of roots.entries()) {
    if (kept.some((other) => sameHostPath(other, root))) continue
    if (index > 0 && roots.some((other) => !sameHostPath(other, root) && isInsideRoot(other, root))) continue
    kept.push(root)
  }
  return kept
}

export async function searchFileRoots(query: string, roots: readonly string[]): Promise<FileMatch[]> {
  const workingDirectory = roots[0]
  if (!workingDirectory) return []
  const ranked = await Promise.all(searchRoots(roots).map((root) => searchRoot(query, root, workingDirectory)))
  const seen = new Set<string>()
  return ranked
    .flat()
    .sort((a, b) => b.score - a.score)
    .filter(({ match }) => !seen.has(match.path) && seen.add(match.path))
    .slice(0, FILE_SEARCH_PAGE_SIZE)
    .map(({ match }) => match)
}

async function searchRoot(query: string, root: string, workingDirectory: string): Promise<RankedMatch[]> {
  const finder = await getFinder(root)
  if (!finder) return []
  const result = finder.mixedSearch(query, { pageSize: FILE_SEARCH_PAGE_SIZE })
  if (!result.ok) {
    log.warn('search_files_mixed_search_failed', { query, root, error: result.error })
    return []
  }
  const isWorkingDirectory = sameHostPath(root, workingDirectory)
  const folderName = hostPathBaseName(root)
  return result.value.items.map((entry, index) => {
    const relativePath =
      entry.type === 'directory' && (
        entry.item.relativePath === '' ||
        entry.item.relativePath === '.' ||
        entry.item.relativePath === '/'
      )
        ? trimTrailingSeparators(entry.item.dirName)
        : entry.item.relativePath
    const path = trimTrailingSeparators(join(root, relativePath))
    const total = result.value.scores[index]?.total ?? 0
    const inRoot = relativeHostPath(root, path) || hostPathBaseName(path)
    const match: FileMatch = isWorkingDirectory
      ? { path, display: displayFromWorkingDirectory(workingDirectory, path), isDir: entry.type === 'directory' }
      : { path, display: path, label: `${folderName}/${inRoot}`, isDir: entry.type === 'directory' }
    return { match, score: isWorkingDirectory ? total + Math.abs(total) * WORKING_DIRECTORY_BOOST : total }
  })
}

export function displayFromWorkingDirectory(workingDirectory: string, path: string): string {
  return relativeHostPath(workingDirectory, path) || (sameHostPath(workingDirectory, path) ? hostPathBaseName(path) : path)
}
