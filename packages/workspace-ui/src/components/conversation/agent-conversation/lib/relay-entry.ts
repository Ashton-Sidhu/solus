import type { AgentConversationRef, Message } from '@solus/contracts/types'
import type { ExchangeRequest, RelaySource } from '@solus/contracts/session-exchange'
import { pendingRequest } from './agent-conversation'
import { relayNeedsPerson } from './relay'

export interface RelayRequest {
  source: RelaySource
  ref: AgentConversationRef
  request: ExchangeRequest
}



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
