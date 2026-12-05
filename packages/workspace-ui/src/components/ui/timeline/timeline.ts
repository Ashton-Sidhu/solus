export type TimelineStepStatus = 'open' | 'done' | 'next' | 'waiting'

export type TimelineStepMarker = 'number' | 'check' | 'spinner' | 'failed' | 'warning' | 'skipped'

export interface TimelineStepState {
  number: number
  status: TimelineStepStatus
  marker: TimelineStepMarker
}

export interface TimelineStepCopy {
  title: string
  detail?: string
  editLabel?: string
}
