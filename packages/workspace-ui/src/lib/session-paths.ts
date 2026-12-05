import {
  hostPathFrom,
  hostPathKey,
  isAbsoluteHostPath,
  joinHostPath,
  normalizeHostPath,
  relativeHostPath,
} from '@solus/contracts/host-path'


export interface SessionFile<Folder> {
  sessionPath: string
  folder: Folder | null
  path: string
}

export function sessionPathIn(folder: { path: string }, workingDirectory: string, path: string): string {
  const prefix = hostPathFrom(workingDirectory, folder.path)
  return prefix ? `${prefix}/${path}` : path
}

export function locateSessionFile<Folder extends { path: string }>(
  path: string,
  workingDirectory: string,
  folders: readonly Folder[],
): SessionFile<Folder> {
  const unlocated = { sessionPath: path, folder: null, path }
  if (!workingDirectory || path.startsWith('~')) return unlocated
  const absolute = isAbsoluteHostPath(path) ? path : normalizeHostPath(joinHostPath(workingDirectory, path))
  let holder: Folder | null = null
  let held: string | null = null
  for (const folder of folders) {
    const inFolder = relativeHostPath(folder.path, absolute)
    if (inFolder === null || !inFolder) continue
    if (holder && hostPathKey(folder.path).length <= hostPathKey(holder.path).length) continue
    holder = folder
    held = inFolder
  }
  const fromWorkingDirectory = relativeHostPath(workingDirectory, absolute)
  if (!holder || held === null) return unlocated
  if (fromWorkingDirectory !== null && hostPathKey(workingDirectory).length > hostPathKey(holder.path).length) return unlocated
  return { sessionPath: sessionPathIn(holder, workingDirectory, held), folder: holder, path: held }
}
