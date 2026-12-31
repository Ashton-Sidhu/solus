import { MINUTE } from '../../../lib/duration'

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

export function formatRoundDuration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `${minutes}m`
  const rest = minutes % 60
  return rest === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h ${rest}m`
}

export function formatCost(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd)) return '—'
  const digits = usd < 1 ? 3 : 2
  return `$${usd.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`
}

export function formatCostTick(usd: number): string {
  if (!Number.isFinite(usd)) return '—'
  if (usd === 0) return '$0'
  return `$${usd.toLocaleString(undefined, { maximumFractionDigits: usd < 1 ? 3 : 2 })}`
}

export function formatTokens(count: number | null | undefined): string {
  if (count == null || !Number.isFinite(count)) return '—'
  if (Math.round(count) < 1000) return String(Math.round(count))
  const thousands = Math.round(count / 100) / 10
  if (thousands < 1000) return `${thousands.toFixed(1)}k`
  return `${(count / 1_000_000).toFixed(1)}M`
}

export function formatClock(epochMs: number | null | undefined, stepMs = MINUTE): string {
  if (epochMs == null || !Number.isFinite(epochMs)) return '—'
  const at = new Date(epochMs)
  const clock = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  if (stepMs >= MINUTE) return clock
  const seconds = `${clock}:${String(at.getSeconds()).padStart(2, '0')}`
  return stepMs >= 1000 ? seconds : `${seconds}.${String(at.getMilliseconds()).padStart(3, '0')}`
}

export function graphClock(spanMs: number, includeDay: boolean) {
  const format = includeDay ? formatDayClock : formatClock
  return (at: number) => format(at, spanMs / 10)
}

export function formatDayClock(epochMs: number | null | undefined, stepMs = MINUTE): string {
  if (epochMs == null || !Number.isFinite(epochMs)) return '—'
  const at = new Date(epochMs)
  return `${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${formatClock(epochMs, stepMs)}`
}

export function formatDay(epochMs: number | null | undefined): string {
  if (epochMs == null || !Number.isFinite(epochMs)) return '—'
  return new Date(epochMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function isMidnight(epochMs: number): boolean {
  return new Date(epochMs).setHours(0, 0, 0, 0) === epochMs
}

export function formatPeriod(from: number, to: number): string {
  if (isMidnight(from) && isMidnight(to)) return `${formatDay(from)} – ${formatDay(to)}`
  const isOneDay = new Date(from).toDateString() === new Date(to).toDateString()
  const span = to - from
  return `${graphClock(span, true)(from)} – ${graphClock(span, !isOneDay)(to)}`
}

export function spansMultipleDays(instants: number[]): boolean {
  if (instants.length < 2) return false
  let earliest = Infinity
  let latest = -Infinity
  for (const at of instants) {
    if (at == null || !Number.isFinite(at)) continue
    if (at < earliest) earliest = at
    if (at > latest) latest = at
  }
  return latest - earliest > 24 * 60 * 60 * 1000
}

export function formatMeasure(value: number, format: 'duration' | 'number'): string {
  if (format === 'duration') return formatDuration(value)
  if (Math.abs(value) >= 1000) return formatTokens(value)
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}

export function formatPercent(fraction: number): string {
  if (!Number.isFinite(fraction) || fraction <= 0) return '0%'
  return fraction < 0.01 ? '<1%' : `${Math.round(fraction * 100)}%`
}

export function formatAge(epochMs: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - epochMs) / 1000))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h`
  return `${Math.round(seconds / 86_400)}d`
}

export function singleLine(text: string | null | undefined): string {
  if (!text) return ''
  return text.replace(/\s+/g, ' ').trim()
}

export function shortId(id: string | null | undefined): string {
  if (!id) return '—'
  const head = id.split('-')[0] ?? id
  return head.length > 8 ? head.slice(0, 8) : head
}

export function formatRowCount(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? 'row' : 'rows'}`
}
