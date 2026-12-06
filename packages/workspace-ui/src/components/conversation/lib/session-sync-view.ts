import type { Session, StatusCardState } from '@solus/contracts/types'
import { serverConnections } from '@solus/client-core/server-connections'
import { sessionSyncCardView, type SessionSyncCardNames } from '@solus/client-core/session-sync-card'
import { hosts } from '../../../contexts/hosts/hosts.svelte'
import { sessionListStore } from '../../../contexts/workspace/session-list.store.svelte'
import { runHost } from '../../../contexts/workspace/run-location'
import { agentLabel } from '../../../lib/agentAvailability'

export function sessionSyncNames(input: {
  runServerId: string
  newestServerId: string | null
  labelOf(serverId: string): string | undefined
  provider: string
}): SessionSyncCardNames {
  const { runServerId, newestServerId, labelOf } = input
  const sourceHost = newestServerId && newestServerId !== runServerId ? labelOf(newestServerId) : undefined
  return {
    sourceHost: sourceHost ?? 'the last host',
    runHost: labelOf(runServerId) ?? 'this host',
    provider: input.provider,
  }
}

export function presentedStatusCard(session: Pick<Session, 'id' | 'run'>, card: StatusCardState): StatusCardState {
  const runServerId = serverConnections.resolveId(runHost(session.run))
  return sessionSyncCardView(card, sessionSyncNames({
    runServerId,
    newestServerId: sessionListStore.newestHostFor(session.id, runServerId),
    labelOf: (serverId) => hosts.get(serverId).name,
    provider: agentLabel(session.run.provider ?? 'claude-code'),
  }))
}
