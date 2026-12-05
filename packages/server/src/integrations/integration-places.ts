import { basename } from 'node:path'
import type { Codebase } from '@solus/contracts/codebases'
import type { IntegrationPlace, IntegrationPlaceKeys, IntegrationPlaceMember } from '@solus/contracts/integration-types'
import { recordScopeOf, type Principal } from '../admission/principal'
import { getInstallationId } from '../admission/auth'
import { getCodebase } from '../data/codebases/codebases'
import { repositoriesInside } from '../files/codebase-members'
import { resolveHomePath } from '../platform/paths'
import { resolveProjectKey, resolveProjectRoot } from '../project-config/project-config'


export function projectRootOf(projectPath: string): string {
  return resolveProjectRoot(resolveHomePath(projectPath))
}

async function memberFolders(codebase: Codebase): Promise<string[]> {
  const installationId = getInstallationId()
  const roots = codebase.roots.filter((root) => root.installationId === installationId)
  const folders = await Promise.all(roots.map((root) => root.container ? repositoriesInside(root.path).catch(() => []) : Promise.resolve([root.path])))
  return [...new Set(folders.flat())]
}

async function membersWithKeys(codebase: Codebase): Promise<IntegrationPlaceMember[]> {
  return (await memberFolders(codebase)).map((path) => ({ path, name: basename(path) || path, projectKey: resolveProjectKey(path) }))
}

export async function resolveIntegrationPlace(principal: Principal, place: IntegrationPlace): Promise<IntegrationPlaceKeys> {
  if ('projectPath' in place) {
    const root = projectRootOf(place.projectPath)
    return { kind: 'project', path: root, name: basename(root) || root, projectKey: resolveProjectKey(root) }
  }
  const codebase = await getCodebase(recordScopeOf(principal), place.codebaseId)
  if (!codebase || codebase.deletedAt !== null) throw new Error('That codebase is not on this host.')
  return { kind: 'codebase', codebaseId: codebase.id, name: codebase.name, members: await membersWithKeys(codebase) }
}

export interface RunPlace {
  projectKey(): string | null
  codebase: { id: string; record: Codebase; memberProjectKeys(): Promise<ReadonlySet<string>> } | null
}

export async function runPlaceOf(principal: Principal, projectPath: string | null | undefined, codebaseId: string | null | undefined): Promise<RunPlace> {
  let projectKey: string | null | undefined
  const runProjectKey = () => (projectKey ??= projectPath ? resolveProjectKey(resolveHomePath(projectPath)) : null)
  const codebase = codebaseId ? await getCodebase(recordScopeOf(principal), codebaseId) : null
  if (!codebase || codebase.deletedAt !== null) return { projectKey: runProjectKey, codebase: null }
  let members: Promise<ReadonlySet<string>> | undefined
  return {
    projectKey: runProjectKey,
    codebase: { id: codebase.id, record: codebase, memberProjectKeys: () => (members ??= membersWithKeys(codebase).then((found) => new Set(found.map((member) => member.projectKey)))) },
  }
}
