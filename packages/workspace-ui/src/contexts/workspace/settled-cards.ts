import type { Session } from '@solus/contracts/types'
import { connectRequestStore } from '../connections/connect-request.store.svelte'
import { turnRefusalStore } from '../connections/turn-refusal.store.svelte'
import { agentAuthStore } from '../seats/agent-auth.store.svelte'
import { seatsStore } from '../seats/seats.store.svelte'
import { runHost } from './run-location'

export function clearSettledCards(session: Session): void {
  if (session.statusCard && session.statusCard.status !== 'active') session.statusCard = null
  const serverId = runHost(session.run)
  connectRequestStore.dismiss(serverId, session.id)
  if (turnRefusalStore.visibleFor(serverId, session.id)) turnRefusalStore.dismiss()
  if (seatsStore.visibleFor(serverId, session.id)) seatsStore.dismiss()
  const authPhase = agentAuthStore.flow?.phase
  if (agentAuthStore.visibleFor(serverId, session.id) && authPhase !== 'starting' && authPhase !== 'waiting') {
    agentAuthStore.dismiss()
  }
}
