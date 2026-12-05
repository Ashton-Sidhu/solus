
export type FileTreeEntryKind = 'file' | 'folder'

let collator: Intl.Collator | null = null

function compareTreePaths(left: string, right: string): number {
  collator ??= new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  return collator.compare(left, right)
}

export function canonicalTreePath(path: string, isFolder: boolean): string {
  if (!isFolder || path.endsWith('/')) return path
  return `${path}/`
}

export function isFolderPath(path: string): boolean {
  return path.endsWith('/')
}

export function entryDisplayName(path: string): string {
  const bare = path.endsWith('/') ? path.slice(0, -1) : path
  const slash = bare.lastIndexOf('/')
  return slash === -1 ? bare : bare.slice(slash + 1)
}

export function parentDirectoryOf(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? '' : path.slice(0, slash + 1)
}

export function creationDirectoryFor(path: string, isFolder: boolean): string {
  return isFolder ? canonicalTreePath(path, true) : parentDirectoryOf(path)
}

export function placeholderEntryPath(
  directory: string,
  kind: FileTreeEntryKind,
  takenPaths: ReadonlySet<string>,
): string {
  const base = kind === 'folder' ? 'untitled folder' : 'untitled'
  const suffix = kind === 'folder' ? '/' : ''
  let candidate = `${directory}${base}${suffix}`
  let attempt = 2
  while (takenPaths.has(candidate)) {
    candidate = `${directory}${base} ${attempt}${suffix}`
    attempt += 1
  }
  return candidate
}

export function addTreePath(paths: string[], path: string): void {
  if (paths.includes(path)) return
  let index = 0
  while (index < paths.length && compareTreePaths(paths[index], path) < 0) index += 1
  paths.splice(index, 0, path)
}

export function removeTreePath(paths: string[], path: string): void {
  const folder = isFolderPath(path)
  for (let index = paths.length - 1; index >= 0; index -= 1) {
    const current = paths[index]
    if (current === path || (folder && current.startsWith(path))) paths.splice(index, 1)
  }
}

export function renameTreePath(
  paths: string[],
  fromPath: string,
  toPath: string,
): { from: string; to: string }[] {
  const folder = isFolderPath(fromPath)
  const moved: { from: string; to: string }[] = []
  for (const current of paths) {
    if (current === fromPath) moved.push({ from: current, to: toPath })
    else if (folder && current.startsWith(fromPath)) {
      moved.push({ from: current, to: `${toPath}${current.slice(fromPath.length)}` })
    }
  }
  removeTreePath(paths, fromPath)
  for (const entry of moved) addTreePath(paths, entry.to)
  return moved
}
