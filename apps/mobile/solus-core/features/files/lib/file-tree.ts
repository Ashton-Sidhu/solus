import { sameItems } from '@solus/client-core/keep-equal'
import type { DirectoryEntry } from '@solus/contracts/types'


export interface CheckoutIndex {
  readonly files: readonly string[]
  readonly emptyDirectories: readonly string[]
  readonly truncated: boolean
}

export interface IndexMatch {
  readonly path: string
  readonly isDir: boolean
}

export interface IndexSearch {
  readonly matches: readonly IndexMatch[]
  readonly truncated: boolean
}

export interface TreeRow {
  readonly path: string
  readonly name: string
  readonly isDir: boolean
  readonly depth: number
}

interface LoweredIndex {
  readonly files: readonly string[]
  readonly emptyDirectories: readonly string[]
}

const loweredIndexes = new WeakMap<CheckoutIndex, LoweredIndex>()

function lowered(index: CheckoutIndex): LoweredIndex {
  let held = loweredIndexes.get(index)
  if (!held) {
    held = { files: index.files.map((path) => path.toLowerCase()), emptyDirectories: index.emptyDirectories.map((path) => path.toLowerCase()) }
    loweredIndexes.set(index, held)
  }
  return held
}

const heldSearches = new WeakMap<CheckoutIndex, { query: string; limit: number; found: IndexSearch }>()

export function searchIndex(index: CheckoutIndex, query: string, limit: number): IndexSearch {
  const held = heldSearches.get(index)
  if (held && held.query === query && held.limit === limit) return held.found
  const found = scanIndex(index, query, limit)
  heldSearches.set(index, { query, limit, found })
  return found
}

function scanIndex(index: CheckoutIndex, query: string, limit: number): IndexSearch {
  const needle = query.toLowerCase()
  const lower = lowered(index)
  const matches: IndexMatch[] = []
  const groups = [
    { isDir: false, paths: index.files, lower: lower.files },
    { isDir: true, paths: index.emptyDirectories, lower: lower.emptyDirectories },
  ]
  for (const group of groups) {
    for (let at = 0; at < group.paths.length; at++) {
      if (!group.lower[at]!.includes(needle)) continue
      if (matches.length === limit) return { matches, truncated: true }
      matches.push({ isDir: group.isDir, path: group.paths[at]!.replace(/\/$/, '') })
    }
  }
  return { matches, truncated: index.truncated }
}

function childPath(directoryPath: string, name: string): string {
  return directoryPath ? `${directoryPath}/${name}` : name
}

export function ancestorPaths(path: string): string[] {
  const names = path.split('/').filter(Boolean)
  return names.slice(1).map((_, at) => names.slice(0, at + 1).join('/'))
}

const nameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function byKindThenName(left: { isDir: boolean; name: string }, right: { isDir: boolean; name: string }): number {
  if (left.isDir !== right.isDir) return left.isDir ? -1 : 1
  return nameOrder.compare(left.name, right.name)
}

const orderedListings = new WeakMap<readonly DirectoryEntry[], readonly DirectoryEntry[]>()

function orderedListing(entries: readonly DirectoryEntry[]): readonly DirectoryEntry[] {
  let held = orderedListings.get(entries)
  if (!held) {
    held = [...entries].sort(byKindThenName)
    orderedListings.set(entries, held)
  }
  return held
}

const listedKinds = new WeakMap<readonly DirectoryEntry[], ReadonlyMap<string, boolean>>()

function listedKind(entries: readonly DirectoryEntry[], name: string): boolean | undefined {
  let held = listedKinds.get(entries)
  if (!held) {
    held = new Map(entries.map((entry) => [entry.name, entry.isDir]))
    listedKinds.set(entries, held)
  }
  return held.get(name)
}

export function rowKeeper(held: readonly TreeRow[]): (row: TreeRow) => TreeRow {
  const byPath = new Map(held.map((row) => [row.path, row]))
  return (row) => {
    const prior = byPath.get(row.path)
    return prior && prior.isDir === row.isDir && prior.depth === row.depth && prior.name === row.name ? prior : row
  }
}

export function listedTreeRows(
  listingOf: (directoryPath: string) => readonly DirectoryEntry[] | null,
  expanded: ReadonlySet<string>,
  held: readonly TreeRow[],
): readonly TreeRow[] {
  const keep = rowKeeper(held)
  const rows: TreeRow[] = []
  const walk = (directoryPath: string, depth: number) => {
    const listing = listingOf(directoryPath)
    if (!listing) return
    for (const entry of orderedListing(listing)) {
      const path = childPath(directoryPath, entry.name)
      rows.push(keep({ path, name: entry.name, isDir: entry.isDir, depth }))
      if (entry.isDir && expanded.has(path)) walk(path, depth + 1)
    }
  }
  walk('', 0)
  return sameItems(rows, held) ? held : rows
}

interface MatchNode {
  name: string
  path: string
  isDir: boolean
  children: Map<string, MatchNode>
}

export function matchedTreeRows(matches: readonly IndexMatch[], held: readonly TreeRow[]): readonly TreeRow[] {
  const root: MatchNode = { name: '', path: '', isDir: true, children: new Map() }
  for (const match of matches) {
    const names = match.path.split('/').filter(Boolean)
    let node = root
    for (let at = 0; at < names.length; at++) {
      const name = names[at]!
      const isLeaf = at === names.length - 1
      let child = node.children.get(name)
      if (!child) {
        child = { name, path: childPath(node.path, name), isDir: isLeaf ? match.isDir : true, children: new Map() }
        node.children.set(name, child)
      } else if (isLeaf) {
        child.isDir = match.isDir
      }
      node = child
    }
  }
  const keep = rowKeeper(held)
  const rows: TreeRow[] = []
  const walk = (node: MatchNode, depth: number) => {
    for (const child of [...node.children.values()].sort(byKindThenName)) {
      rows.push(keep({ path: child.path, name: child.name, isDir: child.isDir, depth }))
      if (child.isDir) walk(child, depth + 1)
    }
  }
  walk(root, 0)
  return sameItems(rows, held) ? held : rows
}

export function goneFromListings(
  path: string,
  isDir: boolean,
  listingOf: (directoryPath: string) => readonly DirectoryEntry[] | null,
): boolean {
  const names = path.split('/').filter(Boolean)
  let directoryPath = ''
  for (let at = 0; at < names.length; at++) {
    const listing = listingOf(directoryPath)
    const name = names[at]!
    if (listing) {
      const kind = listedKind(listing, name)
      if (kind === undefined) return true
      if (!kind && (isDir || at < names.length - 1)) return true
    }
    directoryPath = childPath(directoryPath, name)
  }
  return false
}

export function fileSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const tenthsOfKilobyte = Math.round(bytes / 102.4)
  if (tenthsOfKilobyte < 10240) return `${(tenthsOfKilobyte / 10).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
