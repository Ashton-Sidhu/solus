import type { DomainSyncState } from '@solus/client-core/freshness'

export interface HostSyncNote {
  serverId: string
  text: string
}

export function hostSyncNotes(
  hostStates: Iterable<[string, DomainSyncState]>,
  labelFor: (serverId: string) => string | null,
): HostSyncNote[] {
  const notes: HostSyncNote[] = []
  for (const [serverId, state] of hostStates) {
    if (state.freshness === 'synchronizing') continue
    if (state.freshness === 'live' && !state.error) continue
    const label = labelFor(serverId) ?? serverId
    const wording = state.error
      ? 'sync error'
      : state.freshness === 'empty' ? 'no history' : 'last known'
    notes.push({ serverId, text: `${label} · ${wording}` })
  }
  return notes
}
