import type { HostReadinessState } from '@solus/client-core/host-readiness'
import { sessionCloudStateText, type SessionCloudState } from '@solus/client-core/session-cloud-state'

export function isHostOffline(state: Pick<HostReadinessState, 'away' | 'readiness'>): boolean {
  return state.away || state.readiness === 'unreachable' || state.readiness === 'gone'
}

export function offlineLastRunHost(input: {
  newestServerId: string | null
  runServerId: string
  isOffline(serverId: string): boolean
}): string | null {
  const serverId = input.newestServerId ?? input.runServerId
  return input.isOffline(serverId) ? serverId : null
}

export function runHostRowNote(
  cloudState: SessionCloudState | null,
  offlineLabel: string | null,
  hostLabel: (serverId: string | null) => string,
): string | null {
  if (cloudState?.kind === 'running-elsewhere') return sessionCloudStateText(cloudState, hostLabel)
  if (offlineLabel) return `${offlineLabel} is offline`
  if (cloudState?.kind === 'not-synced') return sessionCloudStateText(cloudState, hostLabel)
  return null
}
