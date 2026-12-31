import { hostPathBaseName, sameHostPath } from '@solus/contracts/host-path'
import { foldersStore, serversStore } from '../../../contexts'
import { hosts } from '../../../contexts/hosts/hosts.svelte'

export interface ProjectCheckout {
  serverId: string
  path: string
  place: string
}

export function hostPlace(serverId: string): string {
  const name = hosts.get(serverId).name ?? serverId
  const address = serversStore.sameNameAddress(serverId)
  return address ? `${name} (${address})` : name
}

export function projectCheckouts(serverId: string, path: string): ProjectCheckout[] {
  const found = [{ serverId, path }]
  for (const checkout of foldersStore.checkoutsOf(foldersStore.projectKeyFor(serverId, path))) {
    // The web client also lists its own host under a boot connection that is not a known server.
    const isListed = serversStore.executionServers.some((server) => server.id === checkout.serverId)
    if (!isListed || serversStore.readinessFor(checkout.serverId).readiness !== 'ready') continue
    if (found.some((known) => known.serverId === checkout.serverId && sameHostPath(known.path, checkout.projectRoot))) continue
    found.push({ serverId: checkout.serverId, path: checkout.projectRoot })
  }
  return found.map((checkout) => {
    const siblings = found.filter((other) => other !== checkout && other.serverId === checkout.serverId)
    const host = hostPlace(checkout.serverId)
    if (siblings.length === 0) return { ...checkout, place: host }
    const folder = hostPathBaseName(checkout.path)
    const isFolderUnique = siblings.every((other) => hostPathBaseName(other.path) !== folder)
    return { ...checkout, place: `${host} · ${isFolderUnique ? folder : checkout.path}` }
  })
}
