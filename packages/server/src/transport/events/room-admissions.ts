import type { ShareResource } from '@solus/contracts/sharing'
import type { ClientId } from './client-event-registry'

export class RoomAdmissions {
  private readonly admitted = new Map<string, Set<ClientId>>()

  static key(resource: ShareResource): string {
    return `${resource.kind}:${resource.id}`
  }

  has(room: string, clientId: ClientId): boolean {
    return this.admitted.get(room)?.has(clientId) ?? false
  }

  admit(room: string, clientId: ClientId): void {
    let members = this.admitted.get(room)
    if (!members) {
      members = new Set()
      this.admitted.set(room, members)
    }
    members.add(clientId)
  }

  leave(room: string, clientId: ClientId): void {
    const members = this.admitted.get(room)
    members?.delete(clientId)
    if (members?.size === 0) this.admitted.delete(room)
  }

  members(room: string): ClientId[] {
    return [...this.admitted.get(room) ?? []]
  }

  forgetAll(): void {
    this.admitted.clear()
  }

  forgetClient(clientId: ClientId): void {
    for (const [room, members] of this.admitted) {
      members.delete(clientId)
      if (members.size === 0) this.admitted.delete(room)
    }
  }
}
