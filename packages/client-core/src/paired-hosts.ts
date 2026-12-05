import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import type { HostPairingHealth, HostPairing, HostPairingsSnapshot } from '@solus/contracts/host-pairing'
import { type HostRoute, routeForUrl } from '@solus/contracts/host-routes'
import { permissionsAllow } from '@solus/contracts/permissions'
import { lastSeenText } from './host-readiness'


export interface PairingHolder {
  label: string
  info: Pick<ConnectionsServerInfo, 'installationId'>
  snapshot: HostPairingsSnapshot | null
  isCurrent(): boolean
}

export function canReadPairings(info: Pick<ConnectionsServerInfo, 'principal' | 'permissions'>): boolean {
  return info.principal === 'local-owner' && permissionsAllow(info.permissions, 'host.local.reach')
}

export function pairedHostRoute(pairing: HostPairing): HostRoute | undefined {
  if (!pairing.url) return pairing.listing.routes[0]
  return pairing.listing.routes.find((route) => route.url === pairing.url) ?? routeForUrl(pairing.url)
}

export async function connectThroughMachine(
  installationId: string,
  sources: readonly { pairAgain(id: string): Promise<boolean> }[],
): Promise<boolean> {
  for (const source of sources) {
    if (await source.pairAgain(installationId)) return true
  }
  return false
}


export const PAIRING_EXPIRY_WARNING_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

export type PairingHealthState =
  | { kind: 'unknown' }
  | { kind: 'working'; expiresInDays: number | null }
  | { kind: 'failing'; detail: string }
  | { kind: 'expired'; detail: string | null }

export function pairingHealthState(health: HostPairingHealth | undefined, now: number): PairingHealthState {
  if (!health) return { kind: 'unknown' }
  if (health.expiresAt === null || health.expiresAt <= now) return { kind: 'expired', detail: health.lastError }
  if (health.lastError !== null) return { kind: 'failing', detail: health.lastError }
  const days = Math.ceil((health.expiresAt - now) / DAY_MS)
  return { kind: 'working', expiresInDays: days <= PAIRING_EXPIRY_WARNING_DAYS ? days : null }
}

export function pairingHealthText(state: PairingHealthState): string {
  switch (state.kind) {
    case 'unknown': return 'Health unknown'
    case 'working':
      return state.expiresInDays === null ? 'Working'
        : state.expiresInDays <= 1 ? 'Expires within a day' : `Expires in ${state.expiresInDays} days`
    case 'failing': return 'Failing'
    case 'expired': return 'Expired'
  }
}

export function lastReachedText(health: HostPairingHealth, now: number): string {
  return `Last reached ${lastSeenText(health.lastReachedAt, now)}`
}
