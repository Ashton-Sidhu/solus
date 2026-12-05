import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { serversStore } from '../connections/servers.store.svelte'
import { projectsStore, type ProjectsStore } from '../projects/projects.store.svelte'
import { hostHasManagedCompute } from '../../components/servers/lib/managed-host'
import { cloneUrlForRepoKey } from '../../components/servers/run-on'

type CheckoutApi = Pick<HostApi, 'listProjects' | 'setupCloneProject' | 'trackRecentProject'>

export interface CheckoutHost {
  reach(serverId: string): Promise<boolean>
  api(serverId: string): CheckoutApi
  projects: Pick<ProjectsStore, 'loadProjectsFor' | 'addProject'>
}

export const liveCheckoutHost: CheckoutHost = {
  reach: (serverId) => hostHasManagedCompute(serversStore.hostFor(serverId))
    ? serversStore.startManagedHost(serverId, { timeoutMs: 300_000 })
    : serversStore.connectNow(serverId, { timeoutMs: 30_000 }),
  api: (serverId) => serverConnections.apiFor(serverId),
  projects: projectsStore,
}

export type CheckoutStep = 'reaching' | 'cloning'

export async function ensureRepositoryCheckout(
  serverId: string,
  repositoryKey: string,
  onStep: (step: CheckoutStep) => void,
  host: CheckoutHost = liveCheckoutHost,
): Promise<string> {
  onStep('reaching')
  if (!await host.reach(serverId)) {
    throw new Error('Solus could not reach this machine. Try again, or choose another machine.')
  }
  const api = host.api(serverId)
  const known = await host.projects.loadProjectsFor(serverId, api, { force: true })
  const existing = known.find((project) => project.repositoryKey === repositoryKey)?.path
  if (existing) return existing
  const cloneUrl = cloneUrlForRepoKey(repositoryKey)
  if (!cloneUrl) throw new Error(`${repositoryKey} does not name a repository Solus can clone.`)
  onStep('cloning')
  const { path } = await api.setupCloneProject({ cloneUrl, partialClone: true })
  host.projects.addProject(serverId, api, path)
  return path
}
