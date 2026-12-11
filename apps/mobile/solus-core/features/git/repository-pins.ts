import { Listeners } from '../../lib/listeners'

export interface PinnedRepository {
  readonly path: string
  readonly name: string
}

const NO_PINS: readonly PinnedRepository[] = Object.freeze([])

export class SessionRepositoryPins {
  readonly changes = new Listeners()
  private readonly pinned = new Map<string, Map<string, readonly PinnedRepository[]>>()

  pinsOf = (hostId: string, sessionId: string): readonly PinnedRepository[] => this.pinned.get(hostId)?.get(sessionId) ?? NO_PINS

  pin(hostId: string, sessionId: string, repository: PinnedRepository): void {
    const pinned = this.pinsOf(hostId, sessionId)
    if (pinned.some((entry) => entry.path === repository.path)) return
    const ofHost = this.pinned.get(hostId) ?? new Map<string, readonly PinnedRepository[]>()
    this.pinned.set(hostId, ofHost)
    ofHost.set(sessionId, [...pinned, repository])
    this.changes.notify()
  }

  forgetHost(hostId: string): void {
    if (this.pinned.delete(hostId)) this.changes.notify()
  }

  forgetScope(): void {
    if (this.pinned.size === 0) return
    this.pinned.clear()
    this.changes.notify()
  }
}
