import type { RouteRef } from '../../../contexts/workspace/routing/route-registry'
import { connectionsNav } from '../connections-nav.svelte'

export function sharingAccessRoute(serverId: string): RouteRef<'settings'> {
  return { name: 'settings', params: { tab: 'sharing', host: serverId } }
}

export function openHostSettings(
  router: { navigate(ref: RouteRef, opts: { replace: boolean }): void },
  serverId: string,
  tab: 'sharing' | 'cloud',
): void {
  router.navigate({ name: 'settings', params: { tab, host: serverId } }, { replace: true })
  connectionsNav.back()
}

export interface SharingAccessRights {
  hasPairing: boolean
  canChangeNetwork: boolean
  showsPairCode: boolean
  showsPairedDevices: boolean
  showsApprovals: boolean
  showsOutsideApps: boolean
  showsSharedSessions: boolean
}

export function sharingAccessRights(
  info: { hostKind: string; principal: string } | null,
  may: (permission: 'host.local.reach' | 'host.use') => boolean,
): SharingAccessRights {
  const hasPairing = info?.hostKind === 'personal'
  const isOwner = info?.principal === 'local-owner' || info?.principal === 'remote-owner'
  const canChangeNetwork = info?.principal === 'local-owner'
  return {
    hasPairing,
    canChangeNetwork,
    showsPairCode: hasPairing && canChangeNetwork,
    showsPairedDevices: hasPairing && isOwner,
    showsApprovals: hasPairing && info !== null && may('host.local.reach'),
    showsOutsideApps: info !== null && may('host.use'),
    showsSharedSessions: info !== null && may('host.use'),
  }
}
