
import type { HostOperatingSystem } from '@solus/contracts/types'
import { isSolusApiId, type DirectoryHost, type MachineKind, type ManagedHostLifecycle } from '@solus/contracts/uplink'
import { mergeRoutes, routeForUrl, routesFrom, type HostRoute } from '@solus/contracts/host-routes'
import type { SshAddResult } from '@solus/contracts/remote-machines'
import type { GuestCredential } from './ws-transport'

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
  serviceMachine?: NonNullable<DirectoryHost['serviceMachine']>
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

export function serviceMachineDeletionText(machine: NonNullable<KnownHostUplink['serviceMachine']>): string {
  return machine.deletesAt
    ? `Solus deletes this machine on ${new Date(machine.deletesAt).toLocaleDateString()}. Work that is not pushed is lost.`
    : `Solus deletes this machine when ${machine.serviceName} has not used it for some time.`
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

export function managedHostIsBooting(lifecycle: ManagedHostLifecycle | undefined): boolean {
  return lifecycle === 'provisioning' || lifecycle === 'starting'
}

export interface KnownHost {
  id: string
  label: string
  hasUserLabel?: boolean
  sessionToken: string
  hostId: string
  os?: HostOperatingSystem
  lastConnected: number
  routes: HostRoute[]
  routeOrder?: string[]
  tokenPairedOverHttps?: boolean
  ownerPairedAt?: number
  identityKey?: string
  uplink?: KnownHostUplink
  local?: boolean
  isAttachedLocalServer?: boolean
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
    ? { hostId: result.hostId, label: result.label, os: result.os, identityKey: result.identityKey, routes: discoveredUrl ? mergeRoutes([], [routeForUrl(discoveredUrl)], 'pairing', now) : [] }
    : { hostId: result.host.hostId, label: result.host.label, os: result.host.os, identityKey: result.host.identityKey, routes: mergeRoutes([], [result.host.route], 'ssh', now) }
  const host: KnownHost = {
    id: added.hostId,
    label: added.label,
    routes: added.routes,
    sessionToken: result.sessionToken,
    hostId: added.hostId,
    identityKey: added.identityKey,
    lastConnected: now,
  }
  if (added.os) host.os = added.os
  return host
}
