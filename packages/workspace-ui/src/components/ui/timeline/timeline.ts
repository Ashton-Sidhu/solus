/**
 * - `open`: the step with its body shown.
 * - `done`: folded to one line, with an edit action.
 * - `next`: dimmed, its title and one line.
 * - `waiting`: dimmed and blocked until an earlier step ends.
 */
export type TimelineStepStatus = 'open' | 'done' | 'next' | 'waiting'

export type TimelineStepMarker = 'number' | 'check' | 'spinner' | 'failed' | 'warning' | 'skipped'

/** Where the step is, and what its marker shows. */
export interface TimelineStepState {
  number: number
  status: TimelineStepStatus
  marker: TimelineStepMarker
}

/** The step's words. */
export interface TimelineStepCopy {
  title: string
  detail?: string
  /** The word on a folded step's action, such as Edit or Change. */
  editLabel?: string
}
