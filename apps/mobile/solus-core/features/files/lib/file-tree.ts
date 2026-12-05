import { hostPathBaseName, isAbsoluteHostPath, relativeHostPath } from '@solus/contracts/host-path'


export interface FolderListing {
  folders: string[]
  files: string[]
}

export type FileTree = ReadonlyMap<string, FolderListing>

const EMPTY: FolderListing = { folders: [], files: [] }

export function buildFileTree(files: readonly string[], emptyDirectories: readonly string[] = []): FileTree {
  const folders = new Map<string, Set<string>>()
  const names = new Map<string, Set<string>>()
  const folder = (path: string) => {
    let entry = folders.get(path)
    if (!entry) {
      entry = new Set()
      folders.set(path, entry)
      names.set(path, new Set())
    }
    return entry
  }
  const addFolders = (segments: readonly string[]) => {
    folder('')
    for (let i = 0; i < segments.length; i++) {
      const parent = segments.slice(0, i).join('/')
      folder(parent).add(segments[i]!)
      folder(segments.slice(0, i + 1).join('/'))
    }
  }
  for (const path of files) {
    const segments = path.split('/').filter(Boolean)
    const name = segments.pop()
    if (!name) continue
    addFolders(segments)
    names.get(segments.join('/'))!.add(name)
  }
  for (const path of emptyDirectories) addFolders(path.split('/').filter(Boolean))
  folder('')

  const tree = new Map<string, FolderListing>()
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
  for (const [path, children] of folders) {
    tree.set(path, { folders: Array.from(children).sort(byName), files: Array.from(names.get(path) ?? []).sort(byName) })
  }
  return tree
}

export function folderListing(tree: FileTree, folderPath: string): FolderListing {
  return tree.get(folderPath) ?? EMPTY
}

export function childPath(folderPath: string, name: string): string {
  return folderPath ? `${folderPath}/${name}` : name
}

export function linkedFolderPath(linkPath: string, projectPath: string): string | null {
  if (!/[\\/]$/.test(linkPath) || linkPath.startsWith('~')) return null
  let relative: string | null = linkPath.replaceAll('\\', '/')
  if (isAbsoluteHostPath(linkPath)) relative = projectPath ? relativeHostPath(projectPath, linkPath) : null
  if (relative === null) return null
  const segments: string[] = []
  for (const segment of relative.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment !== '..') segments.push(segment)
    else if (segments.pop() === undefined) return null
  }
  return segments.join('/')
}

export function folderTitle(folderPath: string, projectName: string): string {
  return folderPath ? hostPathBaseName(folderPath) : projectName
}

export function fileSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const tenthsOfKilobyte = Math.round(bytes / 102.4)
  if (tenthsOfKilobyte < 10240) return `${(tenthsOfKilobyte / 10).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export interface FileTreeRow {
  kind: 'folder' | 'file'
  name: string
  path: string
  depth: number
  childCount: number
}

export function visibleTreeRows(tree: FileTree, rootPath: string, expanded: ReadonlySet<string>, query = ''): FileTreeRow[] {
  const words = query.toLowerCase().split(/[\s/\\._-]+/).filter(Boolean)
  const matches = (path: string) => {
    const lower = path.toLowerCase()
    return words.every((word) => lower.includes(word))
  }
  const rows: FileTreeRow[] = []
  const walk = (folderPath: string, depth: number): boolean => {
    const listing = folderListing(tree, folderPath)
    let found = false
    for (const name of listing.folders) {
      const path = childPath(folderPath, name)
      const row: FileTreeRow = { kind: 'folder', name, path, depth, childCount: childCount(tree, path) }
      if (words.length === 0) {
        rows.push(row)
        if (expanded.has(path)) walk(path, depth + 1)
        continue
      }
      const at = rows.length
      rows.push(row)
      const inside = walk(path, depth + 1)
      if (inside || matches(path)) found = true
      else rows.length = at
    }
    for (const name of listing.files) {
      const path = childPath(folderPath, name)
      if (words.length > 0 && !matches(path)) continue
      rows.push({ kind: 'file', name, path, depth, childCount: 0 })
      found = true
    }
    return found
  }
  walk(rootPath, 0)
  return rows
}

function childCount(tree: FileTree, folderPath: string): number {
  const listing = folderListing(tree, folderPath)
  return listing.folders.length + listing.files.length
}
