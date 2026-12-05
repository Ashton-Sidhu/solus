





import { DAY, HOUR, MINUTE } from '../../../lib/duration'
import { formatDayClock } from './format'

export interface RelativeRange {
  kind: 'relative'
  ms: number
}

export interface AbsoluteRange {
  kind: 'absolute'
  from: number
  to: number
}

export type TimeRange = RelativeRange | AbsoluteRange

export interface ResolvedRange {
  from: number
  to: number
}

export const DEFAULT_WINDOW_MS = DAY

export const DEFAULT_TIME_RANGE: TimeRange = { kind: 'relative', ms: DEFAULT_WINDOW_MS }

export const RELATIVE_CHOICES: Array<{ ms: number; label: string }> = [
  { ms: 15 * MINUTE, label: 'Last 15 minutes' },
  { ms: HOUR, label: 'Last hour' },
  { ms: 6 * HOUR, label: 'Last 6 hours' },
  { ms: DAY, label: 'Last 24 hours' },
  { ms: 7 * DAY, label: 'Last 7 days' },
  { ms: 30 * DAY, label: 'Last 30 days' },
]

export function resolveRange(range: TimeRange, now: number): ResolvedRange {
  if (range.kind === 'absolute') return { from: range.from, to: range.to }
  return { from: now - range.ms, to: now }
}

export function rangeLabel(range: TimeRange): string {
  if (range.kind === 'relative') {
    const choice = RELATIVE_CHOICES.find((candidate) => candidate.ms === range.ms)
    return choice ? choice.label : `Last ${formatSpan(range.ms)}`
  }
  return `${formatDayClock(range.from)} → ${formatDayClock(range.to)}`
}

export function rangeHeading(range: TimeRange, counted: string): string {
  return range.kind === 'relative'
    ? `${counted} over the ${rangeLabel(range).toLowerCase()}`
    : `${counted} from ${rangeLabel(range)}`
}

function formatSpan(ms: number): string {
  if (ms < HOUR) return `${Math.round(ms / MINUTE)} minutes`
  if (ms < DAY) return `${Math.round(ms / HOUR)} hours`
  return `${Math.round(ms / DAY)} days`
}

export function rangeCondition(range: TimeRange, column = 'started_at'): string {
  if (range.kind === 'relative') {
    return `${column} > (strftime('%s','now') * 1000 - ${Math.round(range.ms)})`
  }
  return `${column} >= ${Math.round(range.from)} and ${column} < ${Math.round(range.to)}`
}

export function replaceRangeCondition(
  sql: string,
  previous: TimeRange,
  next: TimeRange,
): string | null {
  const column = String.raw`((?:[a-z_][\w]*\.)?started_at)`
  const pattern = previous.kind === 'relative'
    ? new RegExp(
      String.raw`${column}\s*>\s*\(\s*strftime\(\s*'%s'\s*,\s*'now'\s*\)\s*\*\s*1000\s*-\s*${Math.round(previous.ms)}\s*\)`,
      'gi',
    )
    : new RegExp(
      String.raw`${column}\s*>=\s*${Math.round(previous.from)}\s+and\s+\1\s*<\s*${Math.round(previous.to)}`,
      'gi',
    )
  let replaced = false
  const rewritten = sql.replace(pattern, (_condition, matchedColumn: string) => {
    replaced = true
    return rangeCondition(next, matchedColumn)
  })
  return replaced ? rewritten : null
}

export function rangeInstruction(range: TimeRange): string {
  return (
    'Unless the question names its own time period, constrain started_at to the '
    + `window the user is viewing: ${rangeCondition(range)}.`
  )
}

export function toLocalInput(epochMs: number): string {
  const at = new Date(epochMs)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
    + `T${pad(at.getHours())}:${pad(at.getMinutes())}`
  )
}

export function fromLocalInput(value: string): number | null {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/)
  if (!match) return null
  const [, year, month, day, hour, minute] = match
  const at = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute))
  return Number.isNaN(at.getTime()) ? null : at.getTime()
}

export function isApplicableAbsolute(from: number | null, to: number | null): boolean {
  return from != null && to != null && to > from
}

export function sameRange(a: TimeRange, b: TimeRange): boolean {
  if (a.kind === 'relative' && b.kind === 'relative') return a.ms === b.ms
  if (a.kind === 'absolute' && b.kind === 'absolute') return a.from === b.from && a.to === b.to
  return false
}

interface StoredRange {
  kind?: unknown
  ms?: unknown
  from?: unknown
  to?: unknown
}

export function parseStoredRange(raw: string | null): TimeRange | null {
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!(parsed instanceof Object)) return null
  const candidate = parsed as StoredRange
  if (candidate.kind === 'relative') {
    if (!Number.isFinite(candidate.ms)) return null
    const ms = Number(candidate.ms)
    return ms > 0 ? { kind: 'relative', ms } : null
  }
  if (candidate.kind === 'absolute') {
    if (!Number.isFinite(candidate.from) || !Number.isFinite(candidate.to)) return null
    const from = Number(candidate.from)
    const to = Number(candidate.to)
    return isApplicableAbsolute(from, to) ? { kind: 'absolute', from, to } : null
  }
  return null
}
