import { hostPathFrom, hostPathKey, isAbsoluteHostPath, joinHostPath, normalizeHostPath } from '@solus/contracts/host-path'

function fileKey(cwd: string, path: string): string {
  return hostPathKey(normalizeHostPath(isAbsoluteHostPath(path) ? path : joinHostPath(cwd, path)))
}

export function changedFileIndex(cwd: string, paths: readonly string[]): Map<string, string> {
  const index = new Map<string, string>()
  for (const path of paths) {
    const relative = isAbsoluteHostPath(path) ? hostPathFrom(cwd, normalizeHostPath(path)) : normalizeHostPath(path)
    index.set(fileKey(cwd, path), relative.replaceAll('\\', '/'))
  }
  return index
}

export function linkedChange(cwd: string, path: string, changes: ReadonlyMap<string, string>): string | undefined {
  if (!cwd || cwd === '~' || !path || /[\\/]$/.test(path)) return
  return changes.get(fileKey(cwd, path))
}
