import type { StatusCardState } from '@solus/contracts/types'

export class SetupStepTiming {
  private cardId: string | null = null
  private startedAt = new Map<string, number>()
  private elapsed = $state(new Map<string, number>())

  observe(card: StatusCardState, now: number): void {
    if (card.id !== this.cardId) {
      this.cardId = card.id
      this.startedAt = new Map()
      this.elapsed = new Map()
    }
    let changed = false
    for (const step of card.steps) {
      if (step.status === 'active') {
        if (!this.startedAt.has(step.id)) this.startedAt.set(step.id, now)
        continue
      }
      if (step.status === 'pending' || step.status === 'skipped') continue
      const started = this.startedAt.get(step.id)
      if (started === undefined || this.elapsed.has(step.id)) continue
      this.elapsed.set(step.id, now - started)
      changed = true
    }
    if (changed) this.elapsed = new Map(this.elapsed)
  }

  msFor(stepId: string): number | undefined {
    return this.elapsed.get(stepId)
  }

  get totalMs(): number {
    let total = 0
    for (const ms of this.elapsed.values()) total += ms
    return total
  }
}
