import type { ProjectRef } from './project-catalog'


export interface RunOnHost {
  serverId: string
  online: boolean
  cloud: boolean
  hasManagedCompute: boolean
}

export type RunOnChoice =
  | { serverId: string; path: string }
  | { serverId: string; path: null }

export function chooseRunOnHost(
  checkoutsMostRecentFirst: readonly ProjectRef[],
  executionHosts: readonly RunOnHost[],
  preferredServerId?: string,
): RunOnChoice | null {
  const preferred = executionHosts.filter((host) => host.serverId === preferredServerId)
  if (preferred.length > 0) {
    const choice = chooseRunOnHost(checkoutsMostRecentFirst, preferred)
    if (choice) return choice
  }
  const online = new Set(executionHosts.filter((host) => host.online).map((host) => host.serverId))
  const checkout = checkoutsMostRecentFirst.find((entry) => online.has(entry.serverId))
  if (checkout) return { serverId: checkout.serverId, path: checkout.projectRoot }
  const cloudHost = executionHosts.find((host) => host.cloud && host.online)
    ?? executionHosts.find((host) => host.hasManagedCompute)
  return cloudHost ? { serverId: cloudHost.serverId, path: null } : null
}
