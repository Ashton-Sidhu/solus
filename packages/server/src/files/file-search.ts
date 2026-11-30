import { join } from 'path'
import { hostPathBaseName, relativeHostPath, sameHostPath, trimTrailingSeparators } from '@solus/contracts/host-path'
import type { FileMatch } from '@solus/contracts/types'
import { createLogger } from '../logger'
import { isInsideRoot } from '../paths'
import { getFinder } from './file-finder'

const log = createLogger('main', 'file-search')

/** A small page: results render ranked by match score, and a large page buries good matches in noise. */
export const FILE_SEARCH_PAGE_SIZE = 25

/**
 * A match in the working directory ranks a little higher than the same match
 * in another folder of the session: about one folder level of fff's distance
 * penalty, never more than a better match. The boost is a fraction of the
 * score's size, so it also lifts a negative score.
 */
export const WORKING_DIRECTORY_BOOST = 0.1

interface RankedMatch {
  match: FileMatch
  score: number
}

/**
 * The roots to index: each root once, and no other root inside another root:
 * a member inside a container is in the container's index already. The
 * working directory (`roots[0]`) always stays, also inside a container root:
 * its matches are boosted, so they win when the same file comes twice.
 */
export function searchRoots(roots: readonly string[]): string[] {
  const kept: string[] = []
  for (const [index, root] of roots.entries()) {
    if (kept.some((other) => sameHostPath(other, root))) continue
    if (index > 0 && roots.some((other) => !sameHostPath(other, root) && isInsideRoot(other, root))) continue
    kept.push(root)
  }
  return kept
}

/**
 * Search the file index of each root and merge the matches by score.
 * `roots[0]` is the working directory: its matches get a boost, and its paths
 * show relative to it. A match in another root shows as `<folder>/<path>` and
 * keeps its absolute path in `display`, so a mention resolves from any
 * checkout of the session.
 */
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

/** Relative to the working directory, so an `@` mention resolves in the session's own checkout. */
export function displayFromWorkingDirectory(workingDirectory: string, path: string): string {
  return relativeHostPath(workingDirectory, path) || (sameHostPath(workingDirectory, path) ? hostPathBaseName(path) : path)
}
