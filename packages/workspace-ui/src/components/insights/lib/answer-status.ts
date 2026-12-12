import { rangeLabel, type TimeRange } from './time-range'

export type QuestionStep = 'writing' | 'reading'

function rangePhrase(range: TimeRange): string {
  return range.kind === 'relative' ? `the ${rangeLabel(range).toLowerCase()}` : rangeLabel(range)
}

export function questionStatus(step: QuestionStep, range: TimeRange): string {
  return step === 'writing' ? 'Working out where to look' : `Looking through ${rangePhrase(range)}`
}

export function questionFailure(step: QuestionStep, range: TimeRange): string {
  return step === 'writing' ? 'Could not turn your question into a query' : `Could not look through ${rangePhrase(range)}`
}
