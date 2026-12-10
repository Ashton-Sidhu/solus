import { basename } from 'node:path'
import type { Project } from '@solus/contracts/projects'
import type { IntegrationPlace, IntegrationPlaceKeys, IntegrationPlaceMember } from '@solus/contracts/integration-types'
import { recordScopeOf, type Principal } from '../admission/principal'
import { getHostId } from '../admission/auth'
import { getProject } from '../data/projects/projects'
import { repositoriesInside } from '../files/project-members'
import { resolveHomePath } from '../platform/paths'
import { resolveProjectKey, resolveProjectRoot } from '../project-config/project-config'


export function projectRootOf(projectPath: string): string {
  return resolveProjectRoot(resolveHomePath(projectPath))
}

async function memberFolders(project: Project): Promise<string[]> {
  const hostId = getHostId()
  const roots = project.roots.filter((root) => root.hostId === hostId)
  const folders = await Promise.all(roots.map((root) => root.container ? repositoriesInside(root.path).catch(() => []) : Promise.resolve([root.path])))
  return [...new Set(folders.flat())]
}

async function membersWithKeys(project: Project): Promise<IntegrationPlaceMember[]> {
  return (await memberFolders(project)).map((path) => ({ path, name: basename(path) || path, folderKey: resolveProjectKey(path) }))
}

export async function resolveIntegrationPlace(principal: Principal, place: IntegrationPlace): Promise<IntegrationPlaceKeys> {
  if ('projectPath' in place) {
    const root = projectRootOf(place.projectPath)
    return { kind: 'folder', path: root, name: basename(root) || root, folderKey: resolveProjectKey(root) }
  }
  const project = await getProject(recordScopeOf(principal), place.projectId)
  if (!project || project.deletedAt !== null) throw new Error('That project is not on this host.')
  return { kind: 'project', projectId: project.id, name: project.name, members: await membersWithKeys(project) }
}

export interface RunPlace {
  folderKey(): string | null
  project: { id: string; record: Project; memberFolderKeys(): Promise<ReadonlySet<string>> } | null
}

export async function runPlaceOf(principal: Principal, projectPath: string | null | undefined, projectId: string | null | undefined): Promise<RunPlace> {
  let folderKey: string | null | undefined
  const runFolderKey = () => (folderKey ??= projectPath ? resolveProjectKey(resolveHomePath(projectPath)) : null)
  const project = projectId ? await getProject(recordScopeOf(principal), projectId) : null
  if (!project || project.deletedAt !== null) return { folderKey: runFolderKey, project: null }
  let members: Promise<ReadonlySet<string>> | undefined
  return {
    folderKey: runFolderKey,
    project: { id: project.id, record: project, memberFolderKeys: () => (members ??= membersWithKeys(project).then((found) => new Set(found.map((member) => member.folderKey)))) },
  }
}
