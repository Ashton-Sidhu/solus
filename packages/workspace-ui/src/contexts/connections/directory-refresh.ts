import type { KnownHost } from '@solus/client-core/known-host'
import type { ManagedHostLifecycle } from '@solus/contracts/uplink'

export const DIRECTORY_REFRESH_MS = 60_000
export const DIRECTORY_SETTLING_REFRESH_MS = 1_500
export const DIRECTORY_FOCUS_GAP_MS = 15_000

const SETTLING_STATES: ReadonlySet<ManagedHostLifecycle> = new Set(['provisioning', 'starting', 'stopping', 'deleting'])

export function directoryRefreshDelayMs(servers: readonly KnownHost[]): number {
  const settling = servers.some(
    (server) => server.uplink?.hasManagedCompute === true && !!server.uplink.managedState && SETTLING_STATES.has(server.uplink.managedState),
  )
  return settling ? DIRECTORY_SETTLING_REFRESH_MS : DIRECTORY_REFRESH_MS
}
