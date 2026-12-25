import type { QuestionRequest, Session } from '@solus/contracts/types'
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

const QUESTION_KINDS_DECLINED_BY_MESSAGE: ReadonlySet<QuestionRequest['kind']> = new Set(['secret', 'host-link', 'host-providers', 'cloud-machine', 'mcp_form', 'mcp_url'])

export function dropRequestsDeclinedByMessage(session: Session): void {
  for (let index = session.permissionQueue.length - 1; index >= 0; index--) {
    const permission = session.permissionQueue[index]!
    if (permission.toolTitle !== 'ExitPlanMode' && !permission.subagent && permission.options.some((option) => option.kind === 'deny')) session.permissionQueue.splice(index, 1)
  }
  for (let index = session.questionQueue.length - 1; index >= 0; index--) {
    if (QUESTION_KINDS_DECLINED_BY_MESSAGE.has(session.questionQueue[index]!.kind)) session.questionQueue.splice(index, 1)
  }
}
