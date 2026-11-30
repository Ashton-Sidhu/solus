import { basename } from 'node:path'
import type { Codebase } from '@solus/contracts/codebases'
import type { IntegrationPlace, IntegrationPlaceKeys, IntegrationPlaceMember } from '@solus/contracts/integration-types'
import { recordScopeOf, type Principal } from '../admission/principal'
import { getInstallationId } from '../admission/auth'
import { getCodebase } from '../data/codebases/codebases'
import { repositoriesInside } from '../files/codebase-members'
import { resolveHomePath } from '../platform/paths'
import { resolveProjectKey, resolveProjectRoot } from '../project-config/project-config'

/**
 * The places where an MCP server is available and on
 * (docs/plans/project-mcp-servers.md decision 11): a project, by the key of its
 * root on this host, or a codebase, by its id, with the project keys of its
 * members on this host. Clients do not compute a key: they ask the host
 * (`integrationPlace`), and a run reads its place here.
 */

/** The project root of a folder a client gave: `~` and a worktree resolve on this host. */
export function projectRootOf(projectPath: string): string {
  return resolveProjectRoot(resolveHomePath(projectPath))
}

/**
 * The folders of a codebase's members on this host: each root that is a
 * project, and each repository inside a container root. It reads the folders
 * only, with no Git process, so a run can read it at each start.
 */
async function memberFolders(codebase: Codebase): Promise<string[]> {
  const installationId = getInstallationId()
  const roots = codebase.roots.filter((root) => root.installationId === installationId)
  const folders = await Promise.all(roots.map((root) => root.container ? repositoriesInside(root.path).catch(() => []) : Promise.resolve([root.path])))
  return [...new Set(folders.flat())]
}

/** The member projects of a codebase on this host, each with its key. */
async function membersWithKeys(codebase: Codebase): Promise<IntegrationPlaceMember[]> {
  return (await memberFolders(codebase)).map((path) => ({ path, name: basename(path) || path, projectKey: resolveProjectKey(path) }))
}

/** The keys of a place on this host. A codebase that the person does not read is refused. */
export async function resolveIntegrationPlace(principal: Principal, place: IntegrationPlace): Promise<IntegrationPlaceKeys> {
  if ('projectPath' in place) {
    const root = projectRootOf(place.projectPath)
    return { kind: 'project', path: root, name: basename(root) || root, projectKey: resolveProjectKey(root) }
  }
  const codebase = await getCodebase(recordScopeOf(principal), place.codebaseId)
  if (!codebase || codebase.deletedAt !== null) throw new Error('That codebase is not on this host.')
  return { kind: 'codebase', codebaseId: codebase.id, name: codebase.name, members: await membersWithKeys(codebase) }
}

/**
 * Where a run is, as the join rule reads it (decision 9). A run of a session
 * in a codebase follows the codebase; another run follows its project. Each
 * key is read only when a server needs it: a project key asks Git for the root.
 */
export interface RunPlace {
  /** The key of the run's project; null for a run with no folder. */
  projectKey(): string | null
  /** The codebase of the run's session, or null. */
  codebase: { id: string; memberProjectKeys(): Promise<ReadonlySet<string>> } | null
}

/**
 * The place of a run in `projectPath`, the run's working directory, for a
 * session in the codebase `codebaseId`. A codebase that the person no longer
 * reads leaves the run with its project.
 */
export async function runPlaceOf(principal: Principal, projectPath: string | null | undefined, codebaseId: string | null | undefined): Promise<RunPlace> {
  let projectKey: string | null | undefined
  const runProjectKey = () => (projectKey ??= projectPath ? resolveProjectKey(resolveHomePath(projectPath)) : null)
  const codebase = codebaseId ? await getCodebase(recordScopeOf(principal), codebaseId) : null
  if (!codebase || codebase.deletedAt !== null) return { projectKey: runProjectKey, codebase: null }
  let members: Promise<ReadonlySet<string>> | undefined
  return {
    projectKey: runProjectKey,
    codebase: { id: codebase.id, memberProjectKeys: () => (members ??= membersWithKeys(codebase).then((found) => new Set(found.map((member) => member.projectKey)))) },
  }
}
