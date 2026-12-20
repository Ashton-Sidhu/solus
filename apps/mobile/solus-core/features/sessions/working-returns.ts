import { Listeners } from '../../lib/listeners'
import { isSnoozedAt } from './session-list-rules'
import type { SessionPlacement } from './session-row'

const WORKING_EXIT_GRACE_MS = 2_000

const STALE_EXIT_MS = 60_000

export interface WorkingObservation {
  readonly isWorking: (placement: SessionPlacement) => boolean
  readonly returnedAt: (key: string) => number | undefined
}

const NOT_OBSERVED: WorkingObservation = {
  isWorking: placement => placement.isWorking,
  returnedAt: () => undefined,
}

export class WorkingReturns {
  readonly changes = new Listeners()
  private readonly states = new Map<string, { isWorking: boolean; deadline: number | null; position: string | null }>()
  private readonly returns = new Map<string, number>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private held?: { placements: readonly SessionPlacement[]; observation: WorkingObservation; expiresAt: number }

  observe(placements: readonly SessionPlacement[] | null, now = Date.now()): WorkingObservation {
    if (placements === null) {
      this.held = undefined
      clearTimeout(this.timer)
      this.timer = undefined
      this.states.clear()
      this.returns.clear()
      return NOT_OBSERVED
    }
    if (this.held?.placements === placements && now < this.held.expiresAt) return this.held.observation
    let expiresAt = Infinity
    const present = new Set<string>()
    for (const placement of placements) {
      const { key } = placement
      present.add(key)
      const previous = this.states.get(key)
      const position = placement.isWorking || previous?.isWorking
        ? JSON.stringify([placement.archivedAt, placement.pinnedAt, placement.settledAt, placement.snoozedUntil, placement.activeOrderKey])
        : null
      const hasMoved = previous !== undefined && previous.position !== position
      const isExcluded = placement.archivedAt !== null || placement.pinnedAt !== null || placement.settledAt !== null || isSnoozedAt(placement, now)
      const hasEndedLongAgo = placement.completedAt !== null && placement.completedAt <= now - STALE_EXIT_MS
      const deadline = !placement.isWorking && previous?.isWorking && placement.groupStatus !== 'background'
        && !placement.hasRaisedHand && !hasMoved && !isExcluded && !hasEndedLongAgo
        ? previous.deadline ?? now + WORKING_EXIT_GRACE_MS
        : null
      const isWorking = placement.isWorking || (deadline !== null && deadline > now)
      if (isWorking && deadline !== null) expiresAt = Math.min(expiresAt, deadline, (placement.completedAt ?? Infinity) + STALE_EXIT_MS)
      if (previous?.isWorking && !isWorking) this.returns.set(key, now)
      this.states.set(key, { isWorking, deadline: isWorking ? deadline : null, position })
    }
    for (const key of this.states.keys()) {
      if (present.has(key)) continue
      this.states.delete(key)
      this.returns.delete(key)
    }
    this.schedule()
    const observedWorking = new Map<string, boolean>()
    this.states.forEach((state, key) => observedWorking.set(key, state.isWorking))
    const observedReturns = new Map(this.returns)
    const observation: WorkingObservation = {
      isWorking: placement => observedWorking.get(placement.key) ?? placement.isWorking,
      returnedAt: key => observedReturns.get(key),
    }
    this.held = { placements, observation, expiresAt }
    return observation
  }

  private schedule(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    let next = Infinity
    for (const state of this.states.values()) {
      if (state.deadline !== null) next = Math.min(next, state.deadline)
    }
    if (next === Infinity) return
    this.timer = setTimeout(() => {
      this.held = undefined
      const now = Date.now()
      for (const [key, state] of this.states) {
        if (state.deadline === null || state.deadline > now) continue
        state.isWorking = false
        state.deadline = null
        this.returns.set(key, now)
      }
      this.schedule()
      this.changes.notify()
    }, Math.max(0, next - Date.now()))
  }
}
