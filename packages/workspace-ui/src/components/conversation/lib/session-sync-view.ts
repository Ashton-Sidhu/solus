import type { Session, StatusCardState } from '@solus/contracts/types'
import { serverConnections } from '@solus/client-core/server-connections'
import { sessionSyncCardView, type SessionSyncCardNames } from '@solus/client-core/session-sync-card'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { serversStore } from '../../../contexts/connections/servers.store.svelte'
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

export function knownHostLabel(serverId: string): string | undefined {
  serverId = serverConnections.resolveId(serverId)
  if (serverId === LOCAL_SERVER_ID) return serversStore.localHostName || undefined
  return hostCatalog.find(serverId)?.label
    ?? serverConnections.connectionFor(serverId)?.target.label
}

export function presentedStatusCard(session: Pick<Session, 'id' | 'run'>, card: StatusCardState): StatusCardState {
  const runServerId = serverConnections.resolveId(runHost(session.run))
  return sessionSyncCardView(card, sessionSyncNames({
    runServerId,
    newestServerId: sessionListStore.newestHostFor(session.id, runServerId),
    labelOf: knownHostLabel,
    provider: agentLabel(session.run.provider ?? 'claude-code'),
  }))
}
