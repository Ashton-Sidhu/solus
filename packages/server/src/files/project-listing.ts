import type { ProjectFilesResult } from '@solus/contracts/types'
import { createLogger } from '../logger'
import { listLinkedCheckoutFolders } from './checkout-links'
import { getFinder } from './file-finder'
import { listFinderEntries } from './finder-entries'
import { compareFileNames } from './name-order'

const log = createLogger('main', 'project-listing')

function directoriesHoldingFiles(files: readonly string[]): Set<string> {
  const holders = new Set<string>()
  for (const file of files) {
    let slash = file.lastIndexOf('/')
    while (slash > 0) {
      const directory = file.slice(0, slash)
      if (holders.has(directory)) break
      holders.add(directory)
      // oxlint-disable-next-line solus/host-path-separators
      slash = directory.lastIndexOf('/')
    }
  }
  return holders
}

const PROJECT_FILES_MAX_ENTRIES = 25_000

function normalizeFinderRelativePath(input: string): string {
  return input.replaceAll('\\', '/').replace(/\/+$/, '')
}

export async function listIndexedProjectFiles(
  root: string,
  includeEmptyDirectories: boolean,
  includeLinkedDirectories: boolean,
): Promise<ProjectFilesResult> {
  const finder = await getFinder(root)
  if (!finder) {
    return { ok: false, root, error: 'Unable to index project files.' }
  }

  const result = await listFinderEntries(finder, PROJECT_FILES_MAX_ENTRIES + 2)
  if (!result.ok) {
    log.warn('project_files_mixed_search_failed', { root, error: result.error })
    return { ok: false, root, error: result.error }
  }

  const files: string[] = []
  const directories: string[] = []
  for (const entry of result.value.entries) {
    const relativePath = normalizeFinderRelativePath(entry.relativePath)
    if (!relativePath) continue
    if (entry.isDirectory) {
      if (includeEmptyDirectories || includeLinkedDirectories) directories.push(relativePath)
      continue
    }
    files.push(relativePath)
    if (files.length >= PROJECT_FILES_MAX_ENTRIES) {
      break
    }
  }

  files.sort(compareFileNames)

  const listing: ProjectFilesResult = {
    ok: true,
    root,
    files,
    truncated: result.value.totalMatched > PROJECT_FILES_MAX_ENTRIES,
    source: 'index',
  }
  if (includeEmptyDirectories) {
    const holders = directoriesHoldingFiles(files)
    listing.emptyDirectories = directories
      .filter(directory => !holders.has(directory))
      .map(directory => `${directory}/`)
      .sort(compareFileNames)
  }
  if (includeLinkedDirectories) {
    const linked = await listLinkedCheckoutFolders(root, ['', ...directories], PROJECT_FILES_MAX_ENTRIES - files.length)
    listing.linkedDirectories = linked.linkedDirectories
    listing.files.push(...linked.files)
    const holders = directoriesHoldingFiles(linked.files)
    listing.emptyDirectories = [...(listing.emptyDirectories ?? []), ...linked.folders.filter(folder => !holders.has(folder.slice(0, -1)))]
    listing.truncated ||= linked.truncated
  }
  return listing
}
