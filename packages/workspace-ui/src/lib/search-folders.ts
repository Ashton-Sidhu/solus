import type { SessionFolder } from '@solus/contracts/codebases'
import { isInsideHostPath, sameHostPath } from '@solus/contracts/host-path'
import type { RunConfig, Session } from '@solus/contracts/types'
import type { CodebaseHostMembers } from '../contexts/codebases/codebases.store.svelte'
import { codebaseOf, checkoutHost } from '../contexts/workspace/run-location'
import { hasSessionStarted } from './sessionUtils'

export function otherSearchFolders(
  sessionFolders: readonly SessionFolder[],
  hasStarted: boolean,
  draftCodebase: readonly CodebaseHostMembers[],
  serverId: string | undefined,
): string[] {
  if (hasStarted) return sessionFolders.filter((folder) => folder.granted).map((folder) => folder.path)
  const group = serverId ? draftCodebase.find((each) => each.serverId === serverId) : undefined
  if (!group) return []
  return group.roots.flatMap(({ root, found }) => [root.path, ...found.map((member) => member.path)])
}

export function otherSearchFoldersOfRun(
  run: Pick<RunConfig, 'location'> | null | undefined,
  session: Session | undefined,
  codebases: { membersOf(codebaseId: string): CodebaseHostMembers[] },
): string[] {
  const codebaseId = codebaseOf(run)
  return otherSearchFolders(
    session?.sessionFolders ?? [],
    hasSessionStarted(session),
    codebaseId ? codebases.membersOf(codebaseId) : [],
    run ? checkoutHost(run) : undefined,
  )
}

export function searchFolders(workingDirectory: string | undefined, otherFolders: readonly string[]): string[] {
  if (!workingDirectory) return []
  const folders = [workingDirectory]
  for (const folder of otherFolders) {
    if (!folders.some((each) => sameHostPath(each, folder))) folders.push(folder)
  }
  return folders
}

export function folderOfPath(folders: readonly string[], path: string): string | undefined {
  return folders.find((folder) => isInsideHostPath(folder, path))
}

export function searchScopeName(folderName: string, folderCount: number, codebaseName: string | undefined): string {
  return folderCount > 1 ? (codebaseName ?? `${folderCount} folders`) : folderName
}
