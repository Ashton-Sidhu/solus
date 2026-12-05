import type { WireNormalizedEvent } from '@solus/contracts/types'

export class StreamedProse {
  private recipients = new Map<string, Set<string>>()

  project(sessionId: string, event: WireNormalizedEvent, clients: readonly string[], isBroadcast: boolean): WireNormalizedEvent {
    if ('parentToolUseId' in event && event.parentToolUseId) return event
    switch (event.type) {
      case 'text_chunk': {
        if (!event.text.trim() || !clients.length) return event
        let received = this.recipients.get(sessionId)
        if (!received) this.recipients.set(sessionId, received = new Set())
        for (const clientId of clients) received.add(clientId)
        return event
      }
      case 'assistant_message': {
        const received = this.recipients.get(sessionId)
        if (!isBroadcast || !event.text || !received || !clients.length || !clients.every((clientId) => received.has(clientId))) return event
        return { ...event, text: '', textStreamed: true }
      }
      case 'user_message':
      case 'turn_started':
      case 'task_complete':
      case 'turn_settled':
      case 'session_dead':
        this.recipients.delete(sessionId)
        return event
      default:
        return event
    }
  }
}
