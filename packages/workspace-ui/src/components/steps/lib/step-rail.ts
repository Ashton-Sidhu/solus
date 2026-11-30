import type { TimelineStepState } from '../../ui/timeline'

/**
 * The state of one step on a `StepRail`. A person moves through `done`,
 * `current`, and `next`; work that runs by itself (the setup card) also has
 * `failed`, `warning`, and `skipped`.
 */
export type StepRailState = 'done' | 'current' | 'next' | 'failed' | 'warning' | 'skipped'

export function timelineEntry(state: StepRailState, number: number): TimelineStepState {
  switch (state) {
    case 'current': return { number, status: 'open', marker: 'number' }
    case 'next': return { number, status: 'next', marker: 'number' }
    case 'done': return { number, status: 'done', marker: 'check' }
    default: return { number, status: 'done', marker: state }
  }
}
