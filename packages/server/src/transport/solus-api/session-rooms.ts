import type { Principal } from '../../admission/principal'
import type { ClientId } from '../events/client-event-registry'
import { RoomAdmissions } from '../events/room-admissions'

const roomOf = (sessionId: string) => RoomAdmissions.key({ kind: 'session', id: sessionId })

export class SessionRooms {
  private readonly rooms = new RoomAdmissions()

  constructor(
    private readonly principalOf: (clientId: ClientId) => Principal | null | undefined,
    private readonly mayRead: (principal: Principal, sessionId: string) => Promise<boolean>,
  ) {}

  enter(sessionId: string, clientId: ClientId): void {
    this.rooms.admit(roomOf(sessionId), clientId)
  }

  admits(sessionId: string, clientId: ClientId): boolean {
    return this.rooms.has(roomOf(sessionId), clientId)
  }

  members(sessionId: string): ClientId[] {
    return this.rooms.members(roomOf(sessionId))
  }

  forgetClient(clientId: ClientId): void {
    this.rooms.forgetClient(clientId)
  }

  async recheck(sessionId: string): Promise<ClientId[]> {
    const removed: ClientId[] = []
    await Promise.all(this.members(sessionId).map(async (clientId) => {
      const principal = this.principalOf(clientId)
      if (principal && await this.mayRead(principal, sessionId)) return
      this.rooms.leave(roomOf(sessionId), clientId)
      removed.push(clientId)
    }))
    return removed
  }
}
