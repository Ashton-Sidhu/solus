import type { HostEvent } from '@solus/contracts/host-events'
import { createLogger } from '../../logger'
import { RoomAdmissions } from './room-admissions'

const log = createLogger('server', 'client-event-registry.ts')

export type ClientId = string
export type ClientEventDelivery = (event: HostEvent) => void

/** `named`: the publisher chose this client. A broadcast names nobody. */
export type DeliveryAdmission = { kind: 'check'; named?: true } | { kind: 'decided' } | { kind: 'room'; room: string }

const CHECK: DeliveryAdmission = { kind: 'check' }

export class ClientEventRegistry {
  private readonly deliveries = new Map<ClientId, ClientEventDelivery>()
  private readonly queues = new Map<ClientId, Promise<unknown>>()
  readonly rooms = new RoomAdmissions()

  constructor(private readonly audience?: (clientId: ClientId, event: HostEvent, isNamed: boolean) => boolean | Promise<boolean>) {}

  register(clientId: ClientId, deliver: ClientEventDelivery): () => void {
    this.deliveries.set(clientId, deliver)
    return () => {
      if (this.deliveries.get(clientId) !== deliver) return
      this.deliveries.delete(clientId)
      this.rooms.forgetClient(clientId)
    }
  }

  deliver(clientId: ClientId, event: HostEvent, admission: DeliveryAdmission = CHECK): Promise<boolean> {
    if (!this.deliveries.has(clientId)) return Promise.resolve(false)
    const previous = this.queues.get(clientId)
    const next = previous
      ? previous.then(() => this.deliverNow(clientId, event, admission), () => this.deliverNow(clientId, event, admission))
      : this.deliverNow(clientId, event, admission)
    this.queues.set(clientId, next)
    void next.finally(() => {
      if (this.queues.get(clientId) === next) this.queues.delete(clientId)
    })
    return next
  }

  delivered(clientId: ClientId): Promise<void> {
    return (this.queues.get(clientId) ?? Promise.resolve()).then(() => {}, () => {})
  }

  async admits(clientId: ClientId, event: HostEvent): Promise<boolean> {
    if (!this.audience) return true
    try {
      return await this.audience(clientId, event, false)
    } catch (error) {
      log.warn('host_event_audience_failed', { eventType: event.type, clientId, error: error instanceof Error ? error.message : String(error) })
      return false
    }
  }

  private async deliverNow(clientId: ClientId, event: HostEvent, admission: DeliveryAdmission): Promise<boolean> {
    const delivery = this.deliveries.get(clientId)
    if (!delivery) return false
    try {
      if (!await this.passes(clientId, event, admission)) return false
      delivery(event)
      return true
    } catch (error) {
      log.warn('host_event_delivery_failed', {
        eventType: event.type,
        clientId,
        error: error instanceof Error ? error.message : String(error),
      })
      return false
    }
  }

  private async passes(clientId: ClientId, event: HostEvent, admission: DeliveryAdmission): Promise<boolean> {
    if (admission.kind === 'decided' || !this.audience) return true
    if (admission.kind === 'room' && this.rooms.has(admission.room, clientId)) return true
    if (!await this.audience(clientId, event, admission.kind === 'check' && admission.named === true)) return false
    if (admission.kind === 'room') this.rooms.admit(admission.room, clientId)
    return true
  }

  routableClientIds(): readonly ClientId[] {
    return [...this.deliveries.keys()]
  }
}
