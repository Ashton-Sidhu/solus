
import type { HostOperatingSystem } from '@solus/contracts/types'
import { isSolusApiId, type MachineKind, type ManagedHostLifecycle } from '@solus/contracts/uplink'
import { mergeRoutes, routeForUrl, routesFrom, type HostRoute } from '@solus/contracts/host-routes'
import type { SshAddResult } from '@solus/contracts/remote-machines'
import type { GuestCredential } from './ws-transport'

const ACTIVE_KEY = 'solus.activeServerId'

export const LOCAL_SERVER_ID = 'local'

export interface KnownHostUplink {
  hostId: string
  directoryUrl: string
  organizationIds?: string[]
  ownerName?: string
  ownerUserId?: string
  kind?: MachineKind
  hasManagedCompute?: boolean
  managedState?: ManagedHostLifecycle
}

export function cloudHostSettingsUrl(uplink: KnownHostUplink | undefined): string | null {
  if (uplink?.kind !== 'cloud') return null
  try {
    const url = new URL(`/hosts/${encodeURIComponent(uplink.hostId)}?tab=settings`, uplink.directoryUrl)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

export function awaitsManagedCompute(uplink: KnownHostUplink | undefined): boolean {
  return uplink?.hasManagedCompute === true && uplink.managedState !== 'ready'
}

export function hostInOrganization(uplink: Pick<KnownHostUplink, 'organizationIds'> | undefined, organizationId: string | null): boolean {
  return !!organizationId && !!uplink?.organizationIds?.includes(organizationId)
}

export function managedHostNeedsStart(lifecycle: ManagedHostLifecycle | undefined): boolean {
  return lifecycle === 'stopped' || lifecycle === 'stopping' || lifecycle === 'failed'
}

export interface KnownHost {
  id: string
  label: string
  hasUserLabel?: boolean
  sessionToken: string
  installationId: string
  os?: HostOperatingSystem
  lastConnected: number
  routes: HostRoute[]
  routeOrder?: string[]
  tokenPairedOverHttps?: boolean
  ownerPairedAt?: number
  identityKey?: string
  uplink?: KnownHostUplink
  local?: boolean
  guest?: GuestCredential
  fallbackRoutes?: HostRoute[]
}

export function chooseRunOnHost(input: {
  primaryId: string | null
  localId: string | null
  known: readonly KnownHost[]
  activeOrganizationId: string | null
  isConnected: (serverId: string) => boolean
}): string | null {
  const { primaryId, localId, known, activeOrganizationId, isConnected } = input
  if (primaryId && !isSolusApiId(primaryId)) return primaryId
  if (localId) return localId
  const machines = known.filter((host) => isConnected(host.id))
  const cloudMachine = machines.find((host) => host.uplink?.kind === 'cloud' && hostInOrganization(host.uplink, activeOrganizationId))
  return (cloudMachine ?? machines[0])?.id ?? null
}

export function pairedAddress(host: Pick<KnownHost, 'routes'>): string | null {
  return routesFrom(host.routes, 'pairing')[0]?.url ?? null
}

export function serverFromSshAdd(result: Extract<SshAddResult, { status: 'session' | 'forwarded' }>, discoveredUrl: string | null, now = Date.now()): KnownHost {
  const added = result.status === 'session'
    ? { installationId: result.installationId, label: result.label, os: result.os, identityKey: result.identityKey, routes: discoveredUrl ? mergeRoutes([], [routeForUrl(discoveredUrl)], 'pairing', now) : [] }
    : { installationId: result.host.installationId, label: result.host.label, os: result.host.os, identityKey: result.host.identityKey, routes: mergeRoutes([], [result.host.route], 'ssh', now) }
  const host: KnownHost = {
    id: added.installationId,
    label: added.label,
    routes: added.routes,
    sessionToken: result.sessionToken,
    installationId: added.installationId,
    identityKey: added.identityKey,
    lastConnected: now,
  }
  if (added.os) host.os = added.os
  return host
}

export type InstallationIdDecision = 'match' | 'mismatch'

export function installationIdDecision(
  storedInstallationId: string,
  reportedInstallationId: string,
  uplink?: KnownHostUplink,
): InstallationIdDecision {
  if (uplink?.kind === 'cloud') return 'match'
  return storedInstallationId === reportedInstallationId ? 'match' : 'mismatch'
}

export function getActiveServerId(): string {
  try {
    return localStorage.getItem(ACTIVE_KEY) || LOCAL_SERVER_ID
  } catch {
    return LOCAL_SERVER_ID
  }
}

export function setActiveServerId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_KEY, id || LOCAL_SERVER_ID)
  } catch {}
}
