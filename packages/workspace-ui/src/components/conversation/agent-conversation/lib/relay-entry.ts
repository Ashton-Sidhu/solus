import type { AgentConversationRef, Message } from '@solus/contracts/types'
import type { ExchangeRequest, RelaySource } from '@solus/contracts/session-exchange'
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
/** Whether a reply of this conversation shows the card's open request below it:
 *  the person answers in one place, at the newest news. Read only while a card
 *  waits on the person. */
export function isAskedBelow(cardId: string | undefined, messages: readonly Message[]): boolean {
  if (!cardId) return false
  return messages.some((message) => message.relay?.some((source) => source.cardId === cardId && relayNeedsPerson(source)))
}

export function relayRequests(sources: readonly RelaySource[], messages: readonly Message[]): RelayRequest[] {
  const asks = sources.filter((source) => source.cardId && relayNeedsPerson(source))
  if (!asks.length) return []
  return asks.flatMap((source) => {
    const ref = messages.find((message) => message.id === source.cardId)?.agentConversationRef
    const request = ref ? pendingRequest(ref) : null
    return ref && request ? [{ source, ref, request }] : []
  })
}
