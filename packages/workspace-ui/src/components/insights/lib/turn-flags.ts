import {
  CircleDollarSign as ExpensiveIcon,
  Snail as SlowIcon,
  ThumbsDown as BadAnswerIcon,
  ThumbsUp as GoodIcon,
} from '@lucide/svelte'
import type { TurnFlagKind } from '@solus/contracts/observability-types'



export interface TurnFlagChoice {
  kind: TurnFlagKind
  label: string
  short: string
  icon: typeof GoodIcon
  color: string
}

export const TURN_FLAG_CHOICES: readonly TurnFlagChoice[] = [
  { kind: 'good', label: 'Good example', short: 'good', icon: GoodIcon, color: 'var(--solus-status-complete)' },
  { kind: 'bad_answer', label: 'Bad answer', short: 'bad answer', icon: BadAnswerIcon, color: 'var(--failure)' },
  { kind: 'too_slow', label: 'Too slow', short: 'slow', icon: SlowIcon, color: 'var(--warning)' },
  { kind: 'expensive', label: 'Too expensive', short: 'expensive', icon: ExpensiveIcon, color: 'var(--solus-art-6)' },
]

export function flagChoice(kind: TurnFlagKind): TurnFlagChoice {
  return TURN_FLAG_CHOICES.find((choice) => choice.kind === kind) ?? TURN_FLAG_CHOICES[0]
}

export function flagColor(kind: TurnFlagKind): string {
  return flagChoice(kind).color
}

export function flagTitle(kind: TurnFlagKind, note: string): string {
  const label = flagChoice(kind).label
  return note ? `${label}: ${note}` : label
}
