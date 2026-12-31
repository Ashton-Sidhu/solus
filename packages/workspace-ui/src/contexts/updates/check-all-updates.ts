import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../hosts/hosts.svelte'
import { updatesStore } from './updates.store.svelte'
import { hostUpdatesStore } from './host-updates.store.svelte'

export function mayManageUpdates(serverId: string): boolean {
  const host = hosts.get(serverId)
  return host.me.may('host.admin') && !host.policies?.updatesManagedMessage()
}

export function checkHostUpdates(): Promise<void> {
  return hostUpdatesStore.checkHosts(serverConnections.serverIds().filter(mayManageUpdates))
}

export async function checkAllUpdates(): Promise<void> {
  await Promise.allSettled([
    ...(updatesStore.isAvailable ? [updatesStore.check()] : []),
    checkHostUpdates(),
  ])
}
