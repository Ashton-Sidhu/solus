import { nextUpdatedAt, rootHeldElsewhere, rootRefusal } from '@solus/client-core/projects'
import type { Project, ProjectRoot } from '@solus/contracts/projects'
import { getHostId } from '../../admission/auth'
import { LOCAL_ORGANIZATION_ID } from '../../admission/principal'
import { withUserScope } from '../../connection-credentials/acting-scope'
import { projectOrganizations, getProject, listProjects, keepOwnCheckouts, saveCheckouts, saveProject } from '../../data/projects/projects'
import { folderStateOf } from '../../files/project-members'
import { resolveRepositoryKey } from '../../git/git-helpers'
import { hostUserKey } from '../../host/host-user'
import { machineKind } from '../../host/machine-kind'
import { createLogger } from '../../logger'
import { listFolders } from '../../project-config/projects-manifest'

const log = createLogger('Projects', 'project-checkouts.ts')

export const keyOf = (repositoryKey: string): string => repositoryKey.toLowerCase()

export async function repositoryKeyAt(path: string): Promise<string | null> {
  if (await folderStateOf(path) !== 'git') return null
  const repositoryKey = await resolveRepositoryKey(path)
  return repositoryKey ? keyOf(repositoryKey) : null
}

export async function withKeysHere(roots: readonly ProjectRoot[], hostId: string): Promise<ProjectRoot[]> {
  return Promise.all(roots.map(async (root) => {
    if (root.repositoryKey || root.container || root.hostId !== hostId) return root
    const repositoryKey = await repositoryKeyAt(root.path)
    return repositoryKey ? { ...root, repositoryKey } : root
  }))
}

export class CheckoutFinder {
  private checkouts: Promise<Map<string, string[]>> | null = null

  constructor(private readonly isTaken: (path: string) => boolean, private readonly folderList: () => Promise<string[]>) {}

  async find(repositoryKey: string): Promise<string | null> {
    return (await this.listedCheckouts()).get(keyOf(repositoryKey))?.find((path) => !this.isTaken(path)) ?? null
  }

  private listedCheckouts(): Promise<Map<string, string[]>> {
    this.checkouts ??= (async () => {
      const found = new Map<string, string[]>()
      for (const folder of await this.folderList()) {
        const repositoryKey = await repositoryKeyAt(folder).catch(() => null)
        if (repositoryKey) found.set(repositoryKey, [...found.get(repositoryKey) ?? [], folder])
      }
      return found
    })()
    return this.checkouts
  }
}

async function withRootKeys(organizationId: string, project: Project, hostId: string): Promise<Project> {
  const roots = await withKeysHere(project.roots, hostId)
  if (roots.every((root, position) => root === project.roots[position])) return project
  if ((await getProject(organizationId, project.id))?.updatedAt !== project.updatedAt) return project
  return saveProject(organizationId, hostUserKey(), { ...project, roots, updatedAt: nextUpdatedAt(project, Date.now()) })
}

async function withFoundCheckouts(organizationId: string, project: Project, hostId: string, finder: CheckoutFinder): Promise<Project> {
  const roots = [...project.roots]
  const keysHere = new Set(roots.flatMap((root) => (root.hostId === hostId && root.repositoryKey ? [keyOf(root.repositoryKey)] : [])))
  for (const { repositoryKey, name } of project.details?.repositories ?? []) {
    if (keysHere.has(keyOf(repositoryKey))) continue
    const path = await finder.find(repositoryKey)
    const root = path ? { hostId, path, name, repositoryKey } : null
    if (root && !rootRefusal(roots, root)) roots.push(root)
  }
  if (roots.length === project.roots.length) return project
  const found = { ...project, roots }
  return await saveCheckouts(organizationId, found) ? found : project
}

async function settleOrganization(organizationId: string): Promise<void> {
  const hostId = getHostId()
  const projects = await listProjects(organizationId)
  const findsFolders = organizationId === LOCAL_ORGANIZATION_ID && machineKind() === 'personal'
  const isTaken = (path: string): boolean => !!rootHeldElsewhere(projects, null, { hostId, path })
  const finder = findsFolders ? new CheckoutFinder(isTaken, async () => (await listFolders()).map((project) => project.path)) : null
  for (const [index, project] of projects.entries()) {
    try {
      const keyed = await withRootKeys(organizationId, project, hostId)
      const settled = finder ? await withFoundCheckouts(organizationId, keyed, hostId, finder) : keyed
      if (settled === project) continue
      projects[index] = settled
      log.info('project_checkouts_found', { projectId: project.id, count: settled.roots.filter((root) => root.hostId === hostId).length })
    } catch (error) {
      log.warn('project_checkouts_not_found', { projectId: project.id, error: error instanceof Error ? error.message : String(error) })
    }
  }
}

export class ProjectCheckouts {
  private running: Promise<void> | null = null
  private isStale = false

  async start(): Promise<void> {
    await keepOwnCheckouts()
    await this.settle()
  }

  settle(): Promise<void> {
    this.isStale = true
    this.running ??= withUserScope(null, () => this.run()).finally(() => { this.running = null })
    return this.running
  }

  private async run(): Promise<void> {
    while (this.isStale) {
      this.isStale = false
      for (const organizationId of await projectOrganizations()) await settleOrganization(organizationId)
    }
  }
}
