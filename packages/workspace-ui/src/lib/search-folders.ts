import type { SessionFolder } from '@solus/contracts/codebases'
import { isInsideHostPath, sameHostPath } from '@solus/contracts/host-path'
import type { RunConfig, Session } from '@solus/contracts/types'
import type { CodebaseHostMembers } from '../contexts/codebases/codebases.store.svelte'
import { codebaseOf, checkoutHost } from '../contexts/workspace/run-location'
import { hasSessionStarted } from './sessionUtils'

/**
 * The folders that a search of a session reads besides its working directory,
 * all on the run host: the composer's `@` and `#` menus, Find files, and Find
 * in files (`docs/composer-search-scope.md`). A started session has the
 * folders its host resolved: the members of its codebase there (or their
 * worktrees) and its attached folders, each one granted to the agent. A draft
 * has no folders yet, so it searches the roots of its codebase on the run host
 * and the repositories that host found in them: a file search indexes a
 * container root once, and a pull request read needs each repository. A
 * folder on another host is never here: each host indexes only its own disk.
 */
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

/** `otherSearchFolders` for a run and its session, with the codebase members this client read. */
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

/** The folders a search reads: the working directory first, then each other folder once. */
export function searchFolders(workingDirectory: string | undefined, otherFolders: readonly string[]): string[] {
  if (!workingDirectory) return []
  const folders = [workingDirectory]
  for (const folder of otherFolders) {
    if (!folders.some((each) => sameHostPath(each, folder))) folders.push(folder)
  }
  return folders
}

/** The folder a result opens in: the first of `folders` (the working directory first) that holds `path`. */
export function folderOfPath(folders: readonly string[], path: string): string | undefined {
  return folders.find((folder) => isInsideHostPath(folder, path))
}

/** What a search box names: the codebase when the search reads more than one folder, else the one folder. */
export function searchScopeName(folderName: string, folderCount: number, codebaseName: string | undefined): string {
  return folderCount > 1 ? (codebaseName ?? `${folderCount} folders`) : folderName
}
