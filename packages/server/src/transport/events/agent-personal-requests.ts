import {
  AGENT_PERSONAL_REQUEST,
  agentPersonalReplySchema,
  type AgentPersonalReply,
  type AgentPersonalRequest,
} from '@solus/contracts/agent-personal-request'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import type { PersonalAnswer } from '../../execution/agents/tools/config-tools'
import type { PersonConnections } from './person-connections'

const REQUEST_TIMEOUT_MS = 10_000

export interface TurnSessions {
  sourceClientIdOf(sessionId: string): string | undefined
  actorOf(sessionId: string): Actor | undefined
}

export type ClientRequest = (clientId: string, event: string, payload: AgentPersonalRequest, answer: typeof agentPersonalReplySchema, timeoutMs: number) => Promise<AgentPersonalReply>

export class PersonalRequests {
  constructor(
    private readonly connections: PersonConnections,
    private readonly sessions: TurnSessions,
    private readonly request: ClientRequest,
  ) {}

  clientsFor(sessionId: string): string[] {
    const actor = this.sessions.actorOf(sessionId)
    const personKey = actor ? ownerKeyOf(actor) : null
    if (!personKey) return []
    const source = this.sessions.sourceClientIdOf(sessionId)
    const others = this.connections.of(personKey).filter((clientId) => clientId !== source)
    return source && this.connections.includes(source, personKey) ? [source, ...others] : others
  }

  async send(sessionId: string | undefined, request: AgentPersonalRequest): Promise<PersonalAnswer> {
    const clients = sessionId ? this.clientsFor(sessionId) : []
    const turnClientId = sessionId ? this.sessions.sourceClientIdOf(sessionId) : undefined
    const candidates = request.device ? clients.filter((clientId) => clientId === turnClientId) : clients
    for (const clientId of candidates) {
      try {
        const reply = await this.request(clientId, AGENT_PERSONAL_REQUEST, request, agentPersonalReplySchema, REQUEST_TIMEOUT_MS)
        return { reply, fromTurnClient: clientId === turnClientId }
      } catch {
      }
    }
    const error = request.device
      ? 'The Solus client that started this turn is not connected, so its device settings cannot change. A turn that no client started has no device.'
      : "No Solus client of this person is connected to this host. Their settings and agent profile live on their devices; open Solus and try again."
    return { reply: { ok: false, error }, fromTurnClient: false }
  }
}
