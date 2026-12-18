import type { NormalizedEvent } from '@solus/contracts/types'

export interface RunFollower {
  observe(event: NormalizedEvent): void
  turnStarted(traceId: string): void
}

export class RunFollowers {
  private readonly followers = new Map<string, RunFollower>()

  constructor(private readonly exchangeIdsOf: (sessionId: string) => readonly string[]) {}

  follow(runId: string, follower: RunFollower): void {
    this.followers.set(runId, follower)
  }

  forget(runId: string): void {
    this.followers.delete(runId)
  }

  observe(sessionId: string, event: NormalizedEvent): void {
    if (this.followers.size === 0) return
    for (const runId of this.exchangeIdsOf(sessionId)) this.followers.get(runId)?.observe(event)
  }

  turnStarted(runIds: readonly string[], traceId: string): void {
    for (const runId of runIds) this.followers.get(runId)?.turnStarted(traceId)
  }
}
