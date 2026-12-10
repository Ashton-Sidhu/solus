import type { SessionFolder } from '@solus/contracts/projects'
import { isInsideHostPath, sameHostPath } from '@solus/contracts/host-path'
import type { RunConfig, Session } from '@solus/contracts/types'
import type { ProjectHostFolders } from '../contexts/projects/project-copies.svelte'
import { projectIdOf, checkoutHost } from '../contexts/workspace/run-location'
import { hasSessionStarted } from './sessionUtils'

export function otherSearchFolders(
  sessionFolders: readonly SessionFolder[],
  hasStarted: boolean,
  draftProject: readonly ProjectHostFolders[],
  serverId: string | undefined,
): string[] {
  if (hasStarted) return sessionFolders.filter((folder) => folder.granted).map((folder) => folder.path)
  const group = serverId ? draftProject.find((each) => each.serverId === serverId) : undefined
  if (!group) return []
  return group.roots.flatMap(({ root, found }) => [root.path, ...found.map((member) => member.path)])
}

export function otherSearchFoldersOfRun(
  run: Pick<RunConfig, 'location'> | null | undefined,
  session: Session | undefined,
  projects: { membersOf(projectId: string): ProjectHostFolders[] },
): string[] {
  const projectId = projectIdOf(run)
  return otherSearchFolders(
    session?.sessionFolders ?? [],
    hasSessionStarted(session),
    projectId ? projects.membersOf(projectId) : [],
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

export function searchScopeName(folderName: string, folderCount: number, projectName: string | undefined): string {
  return folderCount > 1 ? (projectName ?? `${folderCount} folders`) : folderName
}
