import type { TimelineStepState } from '../../ui/timeline'

export type StepRailState = 'done' | 'current' | 'next' | 'failed' | 'warning' | 'skipped'

export function timelineEntry(state: StepRailState, number: number): TimelineStepState {
  switch (state) {
    case 'current': return { number, status: 'open', marker: 'number' }
    case 'next': return { number, status: 'next', marker: 'number' }
    case 'done': return { number, status: 'done', marker: 'check' }
    default: return { number, status: 'done', marker: state }
  }
}
