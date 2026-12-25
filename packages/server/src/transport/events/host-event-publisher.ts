import type { HostEvent, HostEventMap, HostEventName } from '@solus/contracts/host-events'
import { createLogger, isDebugEnabled } from '../../logger'
import type { ShareResource } from '@solus/contracts/sharing'
import type { ClientId, DeliveryAdmission } from './client-event-registry'
import { ClientEventRegistry } from './client-event-registry'
import { RoomAdmissions } from './room-admissions'

const log = createLogger('server', 'host-event-publisher.ts')

/** `Broadcast` is what this server may send without naming who hears it. */
export class HostEventPublisher<Broadcast extends HostEventName = HostEventName> {
  private readonly observers = new Set<(event: HostEvent) => void>()

  constructor(private readonly clients: ClientEventRegistry) {}

  observe(observer: (event: HostEvent) => void): () => void {
    this.observers.add(observer)
    return () => this.observers.delete(observer)
  }

  publish<K extends HostEventName>(
    recipientClientId: ClientId,
    type: K,
    payload: HostEventMap[K],
  ): Promise<number>

  publish<K extends HostEventName>(
    recipientClientIds: readonly ClientId[],
    type: K,
    payload: HostEventMap[K],
  ): Promise<number>

  publish<K extends HostEventName>(
    recipient: ClientId | readonly ClientId[],
    type: K,
    payload: HostEventMap[K],
  ): Promise<number> {
    const recipientClientIds = Array.isArray(recipient) ? recipient : [recipient]
    return this.publishToRecipients(recipientClientIds, type, payload, 'publish', { kind: 'check', named: true })
  }

  publishDecided<K extends HostEventName>(recipientClientIds: readonly ClientId[], type: K, payload: HostEventMap[K]): Promise<number> {
    return this.publishToRecipients(recipientClientIds, type, payload, 'publish', { kind: 'decided' })
  }

  broadcast<K extends Broadcast>(type: K, payload: HostEventMap[K]): Promise<number> {
    return this.publishToRecipients(this.clients.routableClientIds(), type, payload, 'broadcast')
  }

  async prepareBroadcast<K extends Broadcast>(type: K, payload: HostEventMap[K]): Promise<() => Promise<number>> {
    const event = { type, payload, occurredAt: Date.now() } as HostEvent<K>
    const clientIds = this.clients.routableClientIds()
    const admitted = await Promise.all(clientIds.map((clientId) => this.clients.admits(clientId, event)))
    const recipients = clientIds.filter((_clientId, index) => admitted[index])
    return async () => {
      const sent = { ...event, occurredAt: Date.now() }
      const outcomes = await Promise.all(recipients.map((clientId) => this.clients.deliver(clientId, sent, { kind: 'decided' })))
      return outcomes.filter(Boolean).length
    }
  }

  publishToRoom<K extends HostEventName>(room: ShareResource, recipientClientIds: readonly ClientId[], type: K, payload: HostEventMap[K]): Promise<number> {
    return this.publishToRecipients(recipientClientIds, type, payload, 'room', { kind: 'room', room: RoomAdmissions.key(room) })
  }

  forgetRoomAdmissions(): void {
    this.clients.rooms.forgetAll()
  }

  private async publishToRecipients<K extends HostEventName>(
    recipientClientIds: readonly ClientId[],
    type: K,
    payload: HostEventMap[K],
    delivery: 'publish' | 'broadcast' | 'room',
    admission: DeliveryAdmission = { kind: 'check' },
  ): Promise<number> {
    const uniqueRecipientClientIds = new Set(recipientClientIds)
    const event = { type, payload, occurredAt: Date.now() } as HostEvent<K>
    for (const observer of this.observers) {
      try {
        observer(event)
      } catch (error) {
        log.warn('host_event_observer_failed', { eventType: type, error: error instanceof Error ? error.message : String(error) })
      }
    }
    const outcomes = await Promise.all([...uniqueRecipientClientIds].map((clientId) => this.clients.deliver(clientId, event, admission)))
    const publishedClientCount = outcomes.filter(Boolean).length

    const isLoggedAsSessionEvent = type === 'session.eventReceived' && publishedClientCount === uniqueRecipientClientIds.size
    if (isDebugEnabled() && !isLoggedAsSessionEvent) {
      log.debug('host_event_published', {
        eventType: type,
        delivery,
        requestedClientCount: uniqueRecipientClientIds.size,
        publishedClientCount,
      })
    }
    return publishedClientCount
  }
}
