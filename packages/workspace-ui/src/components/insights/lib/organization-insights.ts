import type {
  OrganizationInsightsChoice,
  OrganizationInsightsSummary,
  OrganizationInsightsTurn,
} from '@solus/contracts/organization-insights'
import type { AccountResponse } from '@solus/contracts/uplink'
import { DAY, HOUR } from '../../../lib/duration'
import { formatClock, formatCost, formatDuration, formatPercent } from './format'
import { modelName } from './provider'
import type { TimeRange } from './time-range'
import { compactDetail, spanDetailLabel, type TraceView, type WaterfallRow } from './waterfall'

// The Organization scope of Insights (docs/insights.md): an organization's turns
// from Solus Cloud, for its owners. Pure and non-reactive: the store and the
// components read these from `$derived`.

/** An organization the person owns, so its Insights are theirs to read. */
export interface OwnedOrganization {
  organizationId: string
  name: string
}

/** A week: long enough to show a pattern, short enough to read every day. */
export const ORGANIZATION_DEFAULT_RANGE: TimeRange = { kind: 'relative', ms: 7 * DAY }
export const ORGANIZATION_PAGE_SIZE = 50

/** Only an owner reads an organization's Insights; the account lists the organizations with their roles. */
export function ownedOrganizations(account: AccountResponse | null): OwnedOrganization[] {
  return (account?.organizations ?? [])
    .filter((organization) => organization.role === 'owner')
    .map((organization) => ({ organizationId: organization.organizationId, name: organization.name }))
}

// ── The chart ──

export type ChartUnit = 'day' | 'hour'

/** The bars a summary asks for: whole local days for a window longer than two days, else whole hours. */
export interface ChartBuckets {
  unit: ChartUnit
  bucketStart: number
  bucketMs: number
}

export function chartBuckets(window: { from: number; to: number }): ChartBuckets {
  const start = new Date(window.from)
  if (window.to - window.from > 2 * DAY) {
    start.setHours(0, 0, 0, 0)
    // A day across a clock change is 23 or 25 hours; bars stay 24, so such a week drifts by an hour.
    return { unit: 'day', bucketStart: start.getTime(), bucketMs: DAY }
  }
  start.setMinutes(0, 0, 0)
  return { unit: 'hour', bucketStart: start.getTime(), bucketMs: HOUR }
}

export interface ChartBar {
  at: number
  total: number
  failed: number
  /** The bar that holds the window's end: today, or this hour. */
  isCurrent: boolean
}

/** Every bar of the window, empty ones included, so the chart's x axis is time. */
export function chartBars(
  volume: OrganizationInsightsSummary['volume'],
  buckets: ChartBuckets,
  windowTo: number,
): ChartBar[] {
  const byStart = new Map(volume.map((bar) => [bar.at, bar]))
  const bars: ChartBar[] = []
  for (let at = buckets.bucketStart; at < windowTo; at += buckets.bucketMs) {
    const bar = byStart.get(at)
    bars.push({ at, total: bar?.total ?? 0, failed: bar?.failed ?? 0, isCurrent: windowTo - at <= buckets.bucketMs })
  }
  return bars
}

/** A bar's height in percent of the tallest bar, and its failed share in percent of the bar. */
export interface BarHeights {
  height: number
  failed: number
}

export function barHeights(bar: ChartBar, tallest: number): BarHeights {
  if (tallest <= 0 || bar.total <= 0) return { height: 0, failed: 0 }
  return { height: (bar.total / tallest) * 100, failed: (bar.failed / bar.total) * 100 }
}

/** Four labels under the chart: the first bar, two between, and the current one. */
export function chartTicks(bars: ChartBar[], unit: ChartUnit): string[] {
  if (bars.length === 0) return []
  const last = bars.length - 1
  const picks = [...new Set([0, Math.round(last / 3), Math.round((2 * last) / 3), last])]
  return picks.map((index) => {
    const bar = bars[index]!
    if (bar.isCurrent) return unit === 'day' ? 'Today' : 'Now'
    return unit === 'day'
      ? new Date(bar.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      : formatClock(bar.at)
  })
}

export function chartHeading(unit: ChartUnit): string {
  return unit === 'day' ? 'Turns per day' : 'Turns per hour'
}

// ── The figures ──

export interface Figure {
  label: string
  value: string
  /** Read in the failure color. */
  isFailure?: boolean
  /** Muted words after the value. */
  detail?: string
}

export function figures(summary: OrganizationInsightsSummary): Figure[] {
  const { stats } = summary
  return [
    { label: 'Turns', value: summary.totalRows.toLocaleString() },
    { label: 'Cost', value: formatCost(stats.totalCostUsd) },
    { label: 'Failed', value: stats.counted > 0 ? formatPercent(stats.failureRate) : '—', isFailure: stats.failed > 0 },
    { label: 'Median duration', value: formatDuration(stats.p50DurationMs) },
    {
      label: 'Members',
      value: String(summary.users.length),
      detail: `on ${summary.hosts.length} ${summary.hosts.length === 1 ? 'host' : 'hosts'}`,
    },
  ]
}

// ── Turns ──

export function memberLabel(turn: Pick<OrganizationInsightsTurn, 'userName' | 'userEmail'>): string {
  return turn.userName ?? turn.userEmail ?? 'Unknown member'
}

export function memberInitial(label: string): string {
  return (label.trim()[0] ?? '?').toUpperCase()
}

export type MemberTone = 'accent' | 'live' | 'amber' | 'neutral'
const TONES: MemberTone[] = ['accent', 'live', 'amber', 'neutral']

/** The same member reads in the same color on every row and on every client. */
export function memberTone(userId: string | null): MemberTone {
  if (!userId) return 'neutral'
  let hash = 0
  for (const char of userId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return TONES[hash % TONES.length]!
}

export function hostLabel(turn: Pick<OrganizationInsightsTurn, 'hostname' | 'hostId'>): string {
  return turn.hostname ?? turn.hostId
}

export function modelLabel(turn: Pick<OrganizationInsightsTurn, 'provider' | 'model'>): string {
  return modelName(turn.provider, turn.model) ?? turn.model ?? '—'
}

/** A choice's name in a filter menu. */
export function choiceLabel(choice: OrganizationInsightsChoice, kind: 'member' | 'host' | 'model'): string {
  if (kind === 'model') return modelName(null, choice.id) ?? choice.id
  return choice.label ?? choice.id
}

export function statusWord(status: string): string {
  if (status === 'ok') return 'Finished'
  if (status === 'error') return 'Failed'
  if (status === 'interrupted') return 'Interrupted'
  return status
}

export function isFailedStatus(status: string): boolean {
  return status === 'error' || status === 'interrupted'
}

/** `14:02` today, `Nov 24 14:02` before. */
export function startedLabel(startedAt: number, now: number): string {
  const day = new Date(startedAt)
  const today = new Date(now)
  return day.toDateString() === today.toDateString()
    ? formatClock(startedAt)
    : `${day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${formatClock(startedAt)}`
}

/** `Today 14:02` for the sheet's status line. */
export function momentLabel(startedAt: number, now: number): string {
  const label = startedLabel(startedAt, now)
  return label.includes(' ') ? label : `Today ${label}`
}

// ── Where the time went ──

export interface TimeShare {
  label: string
  ms: number
  share: number
  tone: 'model' | 'tool' | 'other'
}

const MODEL_KINDS = new Set(['thinking', 'response_stream'])
const NAMED_TOOLS = 2

/** The model's time, the two slowest tools by name, and the rest of the tools as one. */
export function timeBreakdown(view: TraceView): TimeShare[] {
  if (view.totalMs <= 0) return []
  const modelMs = view.legend.filter((entry) => MODEL_KINDS.has(entry.kind)).reduce((sum, entry) => sum + entry.ms, 0)
  const tools = [...view.toolTotals].sort((a, b) => b.ms - a.ms)
  const shares: TimeShare[] = []
  if (modelMs > 0) shares.push({ label: 'Model', ms: modelMs, share: modelMs / view.totalMs, tone: 'model' })
  for (const tool of tools.slice(0, NAMED_TOOLS)) {
    if (tool.ms > 0) shares.push({ label: tool.tool, ms: tool.ms, share: tool.ms / view.totalMs, tone: 'tool' })
  }
  const restMs = tools.slice(NAMED_TOOLS).reduce((sum, tool) => sum + tool.ms, 0)
  if (restMs > 0) shares.push({ label: 'Other tools', ms: restMs, share: restMs / view.totalMs, tone: 'other' })
  return shares
}

// ── The waterfall ──

export interface SpanLane {
  /** A tool's name, in mono; else the span's name. */
  name: string
  /** What the tool did, compact; empty for other spans. */
  detail: string
  isTool: boolean
}

export function spanLane(row: WaterfallRow): SpanLane {
  const span = row.span
  if (span && span.kind === 'tool_call') {
    const detail = spanDetailLabel(span)
    return { name: span.name, detail: detail ? compactDetail(detail) : '', isTool: true }
  }
  if (row.depth === 0) return { name: 'Turn', detail: '', isTool: false }
  if (row.kind === 'thinking' || row.kind === 'response_stream') return { name: 'Model call', detail: '', isTool: false }
  return { name: span?.name ?? row.label, detail: '', isTool: false }
}

/** Five instants along the turn: 0s, a quarter, a half, three quarters, the end. */
export function axisTicks(totalMs: number): string[] {
  return [0, 0.25, 0.5, 0.75, 1].map((fraction) => formatDuration(totalMs * fraction))
}

/** The span the trace page opens on: the slowest step below the turn, else the turn. */
export function defaultSpanId(view: TraceView): string | null {
  return view.slowest[0]?.spanId ?? view.rows[0]?.spanId ?? null
}

export interface SpanFact {
  label: string
  value: string
  tone?: 'live' | 'failure'
}

/** What the span detail column lists for one span: when it ran, how it ended, where, and its command. */
export interface SpanDetailFacts {
  range: string
  facts: SpanFact[]
  command: string | null
}

export function spanFacts(row: WaterfallRow): SpanDetailFacts {
  const span = row.span
  const end = row.durationMs === null ? null : row.startOffsetMs + row.durationMs
  const range = `${formatDuration(row.startOffsetMs)} → ${end === null ? 'running' : formatDuration(end)}`
  const facts: SpanFact[] = [{ label: 'Duration', value: formatDuration(row.durationMs) }]
  if (!span) return { range, facts, command: null }
  if (span.attrs.exitCode !== undefined) {
    facts.push({ label: 'Exit code', value: String(span.attrs.exitCode), tone: span.attrs.exitCode === 0 ? 'live' : 'failure' })
  }
  if (span.status !== 'ok') facts.push({ label: 'Status', value: statusWord(span.status), tone: 'failure' })
  if (span.attrs.error) facts.push({ label: 'Error', value: span.attrs.error, tone: 'failure' })
  if (span.projectRoot) facts.push({ label: 'Working folder', value: span.projectRoot })
  const detail = span.kind === 'tool_call' ? spanDetailLabel(span) : ''
  return { range, facts, command: detail || null }
}

/** The status filter's choices, in the words the table uses. */
export const STATUS_CHOICES = [
  { value: 'ok', label: 'Finished' },
  { value: 'error', label: 'Failed' },
  { value: 'interrupted', label: 'Interrupted' },
] as const

export function isStatusFilter(value: string | null): value is 'ok' | 'error' | 'interrupted' {
  return value === 'ok' || value === 'error' || value === 'interrupted'
}

/** `1–50 of 1,284`. */
export function pageRange(pageIndex: number, pageSize: number, total: number): string {
  const first = pageIndex * pageSize + 1
  const last = Math.min(total, (pageIndex + 1) * pageSize)
  return `${first.toLocaleString()}–${last.toLocaleString()} of ${total.toLocaleString()}`
}
