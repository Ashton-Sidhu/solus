import type { AgentConversationRef, ExchangeRequest, Message } from '@solus/contracts/types'
import type { RelaySource } from '@solus/contracts/session-exchange'
import { pendingRequest } from './agent-conversation'
import { relayNeedsPerson } from './relay'

/** An open question of a session the parent's message is about, with the card it belongs to. */
export interface RelayRequest {
  source: RelaySource
  ref: AgentConversationRef
  request: ExchangeRequest
}

/**
 * The questions, plans, and approvals still open on the cards of the sessions
 * an update is about, so the person answers them under the parent's words
 * without going back to the card. One answered elsewhere is gone, because the
 * card no longer waits (docs/plans/meta-thread.md).
 */
export function relayRequests(sources: readonly RelaySource[], messages: readonly Message[]): RelayRequest[] {
  const asks = sources.filter((source) => source.cardId && relayNeedsPerson(source))
  if (!asks.length) return []
  return asks.flatMap((source) => {
    const ref = messages.find((message) => message.id === source.cardId)?.agentConversationRef
    const request = ref ? pendingRequest(ref) : null
    return ref && request ? [{ source, ref, request }] : []
  })
}
