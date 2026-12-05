import type { TurnSort, TurnStatusFilter } from './turn-rows'


export interface TurnSortChoice {
  value: string
  label: string
  sort: TurnSort
}

export const TURN_SORT_CHOICES: TurnSortChoice[] = [
  { value: 'newest', label: 'Newest first', sort: { key: 'startedAt', dir: 'desc' } },
  { value: 'oldest', label: 'Oldest first', sort: { key: 'startedAt', dir: 'asc' } },
  { value: 'longest', label: 'Longest', sort: { key: 'durationMs', dir: 'desc' } },
  { value: 'costliest', label: 'Most expensive', sort: { key: 'costUsd', dir: 'desc' } },
  { value: 'tokens', label: 'Most tokens', sort: { key: 'tokens', dir: 'desc' } },
]

export const TURN_STATUS_CHOICES: { value: TurnStatusFilter; label: string }[] = [
  { value: 'ok', label: 'Succeeded' },
  { value: 'error', label: 'Failed' },
  { value: 'interrupted', label: 'Interrupted' },
]

export function sortChoiceFor(sort: TurnSort): TurnSortChoice | null {
  return (
    TURN_SORT_CHOICES.find(
      (choice) => choice.sort.key === sort.key && choice.sort.dir === sort.dir,
    ) ?? null
  )
}

export function statusFilterFor(value: string): TurnStatusFilter | null {
  return TURN_STATUS_CHOICES.find((choice) => choice.value === value)?.value ?? null
}

export function statusFilterLabel(status: TurnStatusFilter | null): string {
  return TURN_STATUS_CHOICES.find((choice) => choice.value === status)?.label ?? 'All turns'
}
