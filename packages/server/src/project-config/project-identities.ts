import type { ProjectIdentity } from '@solus/contracts/types'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import { runAsync } from '../git/exec'
import { listProjects } from './projects-manifest'

export async function listProjectIdentities(): Promise<ProjectIdentity[]> {
  const projects = await listProjects()
  const identities = await Promise.all(projects.map(async (project): Promise<ProjectIdentity | null> => {
    const origin = await runAsync('git', ['remote', 'get-url', 'origin'], project.path).catch(() => null)
    const repoKey = origin ? repositoryKeyFromRemoteUrl(origin) : null
    return repoKey ? { path: project.path, folderName: project.folderName, repoKey } : null
  }))
  return identities.filter((identity): identity is ProjectIdentity => identity !== null)
}
