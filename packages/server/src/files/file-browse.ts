import { readdir } from 'fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'path'
import type { FileMatch } from '@solus/contracts/types'
import { expandHome } from './host-path'
import { compareFileNames } from './name-order'

export interface BrowseTarget {
  root: string
  directory: string
  needle: string
}

/** The folder that a path-like query lists, or null when the query is a search term. It can be anywhere on the host. */
export function browseTargetOf(query: string, cwd: string): BrowseTarget | null {
  const isPath = isAbsolute(query) || query === '~' || query.startsWith('~/')
    || query.startsWith('./') || query.startsWith('../')
  if (query && !isPath) return null

  const root = resolve(expandHome(cwd))
  const target = query ? resolve(root, query.startsWith('~') ? expandHome(query) : query) : root
  const entersFolder = !query || query === '~' || query.endsWith('/') || query.endsWith(sep)
  const directory = entersFolder ? target : dirname(target)
  const needle = entersFolder ? '' : basename(target).toLocaleLowerCase()
  return { root, directory, needle }
}

export async function browseFolder({ root, directory, needle }: BrowseTarget): Promise<FileMatch[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  return entries
    .filter(entry => !entry.name.startsWith('.') && entry.name.toLocaleLowerCase().includes(needle))
    .sort((left, right) => Number(right.isDirectory()) - Number(left.isDirectory())
      || compareFileNames(left.name, right.name))
    .map(entry => {
      const path = join(directory, entry.name)
      const rel = relative(root, path)
      const display = rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : path
      return { path, display, isDir: entry.isDirectory() }
    })
}
