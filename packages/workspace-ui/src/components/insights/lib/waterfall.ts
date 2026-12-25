import type {
  MetricsSpan,
  MetricsTurnTrace,
  MetricsValue,
} from '@solus/contracts/observability-types'

import { formatDuration } from './format'
import { asStringOrNull } from './result-columns'
import { PROVIDER_WAIT_KIND, USER_WAIT_KIND, colorForKind, labelForKind } from './span-palette'

export interface Interval {
  from: number
  to: number
}

export function unionLength(intervals: Interval[]): number {
  if (!intervals.length) return 0
  const ordered = intervals.slice().sort((a, b) => a.from - b.from)
  let covered = 0
  let start = ordered[0].from
  let end = ordered[0].to
  for (const interval of ordered.slice(1)) {
    if (interval.from > end) {
      covered += end - start
      start = interval.from
      end = interval.to
    } else if (interval.to > end) {
      end = interval.to
    }
  }
  return covered + (end - start)
}

function intervalOf(span: MetricsSpan, fallbackEnd: number): Interval {
  const to = span.endedAt ?? (span.durationMs != null ? span.startedAt + span.durationMs : fallbackEnd)
  return { from: span.startedAt, to: Math.max(span.startedAt, to) }
}

export function clipInterval(interval: Interval, within: Interval): Interval {
  const from = Math.min(Math.max(interval.from, within.from), within.to)
  return { from, to: Math.max(from, Math.min(interval.to, within.to)) }
}

export interface WaterfallRow {
  spanId: string
  depth: number
  kind: string
  label: string
  title: string
  color: string
  status: string
  startOffsetMs: number
  durationMs: number | null
  left: number
  width: number
  share: number | null
  span: MetricsSpan | null
}

export interface TraceView {
  traceId: string
  root: MetricsSpan | null
  totalMs: number
  rows: WaterfallRow[]
  legend: KindShare[]
  toolTotals: ToolTotal[]
  slowest: WaterfallRow[]
  spanCount: number
  toolCallCount: number
  deniedPermissions: MetricsSpan[]
  providerWaitMs: number | null
  traceCoverage: number | null
  userWaitMs: number
  queuedMs: number
}

const USER_WAIT_SOURCE_KINDS = new Set(['permission_wait', 'question_wait'])

const TOOL_PHASE_KINDS = new Set(['tool_input', 'tool_execution'])

export interface KindShare {
  kind: string
  label: string
  color: string
  ms: number
  share: number
}

export interface ToolTotal {
  tool: string
  calls: number
  ms: number
  share: number
}

export function spanDetailLabel(span: MetricsSpan): string {
  const input = asStringOrNull(span.attrs.input)
  if (input) {
    try {
      const fields = JSON.parse(input) as { command?: MetricsValue; file_path?: MetricsValue; pattern?: MetricsValue }
      for (const value of [fields.command, fields.file_path, fields.pattern]) {
        const text = asStringOrNull(value)?.trim()
        if (text) return text
      }
    } catch {
      return input.slice(0, 120)
    }
  }
  return asStringOrNull(span.attrs.decision) ?? ''
}

export const SOLUS_INTERNAL_KINDS = new Set([
  'setup',
  'internal.dispatch_step',
  'queue_wait',
  'turn_settlement',
])

export function withoutLeadingCd(command: string): string {
  return command.trim().replace(/^(?:cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*&&\s*)+/, '')
}

function rowTitle(span: MetricsSpan): string {
  if (span.kind === 'setup') return 'Solus setup'
  const detail = span.kind === 'permission_wait' ? spanDetailLabel(span) : ''
  return detail ? `${span.name} · ${detail}` : span.name
}

type TraceLegend = Pick<TraceView, 'legend' | 'userWaitMs'>

function legendFor(
  trace: MetricsTurnTrace,
  root: MetricsSpan,
  rootInterval: Interval,
  latestEnd: number,
  totalMs: number,
): TraceLegend {
  const intervalsByKind = new Map<string, Interval[]>()
  for (const span of trace.spans) {
    if (span.spanId === root.spanId || TOOL_PHASE_KINDS.has(span.kind)) continue
    const legendKind = USER_WAIT_SOURCE_KINDS.has(span.kind) ? USER_WAIT_KIND : span.kind
    const interval = clipInterval(intervalOf(span, latestEnd), rootInterval)
    const list = intervalsByKind.get(legendKind)
    if (list) list.push(interval)
    else intervalsByKind.set(legendKind, [interval])
  }
  const userWaitMs = unionLength(intervalsByKind.get(USER_WAIT_KIND) ?? [])
  const legend: KindShare[] = [...intervalsByKind.entries()]
    .map(([kind, intervals]) => {
      const ms = unionLength(intervals)
      return { kind, label: labelForKind(kind), color: colorForKind(kind), ms, share: ms / totalMs }
    })
    .filter((entry) => entry.share > 0.002)
    .sort((a, b) => b.ms - a.ms)
  if (trace.providerWaitMs != null && trace.providerWaitMs > 0) {
    legend.unshift({
      kind: PROVIDER_WAIT_KIND,
      label: labelForKind(PROVIDER_WAIT_KIND),
      color: colorForKind(PROVIDER_WAIT_KIND),
      ms: trace.providerWaitMs,
      share: trace.providerWaitMs / totalMs,
    })
  }
  return { legend, userWaitMs }
}

export function buildTraceView(trace: MetricsTurnTrace | null): TraceView | null {
  if (!trace || !trace.spans.length) return null
  const root =
    trace.spans.find((span) => span.kind === 'turn' && !span.parentSpanId) ??
    trace.spans.find((span) => !span.parentSpanId) ??
    null
  if (!root) return null

  const latestEnd = trace.spans.reduce(
    (max, span) => Math.max(max, span.endedAt ?? span.startedAt + (span.durationMs ?? 0)),
    root.startedAt,
  )
  const rootInterval = intervalOf(root, latestEnd)
  const totalMs = Math.max(1, rootInterval.to - rootInterval.from)

  const byParent = new Map<string, MetricsSpan[]>()
  const known = new Set(trace.spans.map((span) => span.spanId))
  for (const span of trace.spans) {
    if (span.spanId === root.spanId) continue
    const parentId = span.parentSpanId && known.has(span.parentSpanId) ? span.parentSpanId : root.spanId
    const siblings = byParent.get(parentId)
    if (siblings) siblings.push(span)
    else byParent.set(parentId, [span])
  }
  for (const siblings of byParent.values()) siblings.sort((a, b) => a.startedAt - b.startedAt)

  const rows: WaterfallRow[] = []
  const toRow = (span: MetricsSpan, depth: number): WaterfallRow => {
    const interval = intervalOf(span, latestEnd)
    const inside = clipInterval(interval, rootInterval)
    const insideMs = inside.to - inside.from
    const isOutside = interval.from < rootInterval.from || interval.to > rootInterval.to
    const duration = span.durationMs ?? (span.endedAt != null ? span.endedAt - span.startedAt : null)
    const share = duration == null ? null : isOutside ? (insideMs > 0 ? insideMs / totalMs : null) : duration / totalMs
    return {
      spanId: span.spanId,
      depth,
      kind: span.kind,
      label: span.name,
      title: rowTitle(span),
      color: colorForKind(span.kind),
      status: span.status,
      startOffsetMs: interval.from - rootInterval.from,
      durationMs: duration,
      left: ((inside.from - rootInterval.from) / totalMs) * 100,
      width: Math.max(0.6, (insideMs / totalMs) * 100),
      share,
      span,
    }
  }

  rows.push({
    ...toRow(root, 0),
    label: 'turn',
    title: 'turn',
    color: colorForKind('turn'),
  })
  const walk = (parentId: string, depth: number): void => {
    for (const child of byParent.get(parentId) ?? []) {
      rows.push(toRow(child, depth))
      walk(child.spanId, depth + 1)
    }
  }
  walk(root.spanId, 1)

  const { legend, userWaitMs } = legendFor(trace, root, rootInterval, latestEnd, totalMs)
  const queuedMs = unionLength(
    trace.spans
      .filter((span) => span.spanId !== root.spanId && span.startedAt < rootInterval.from)
      .map((span) => {
        const interval = intervalOf(span, latestEnd)
        return { from: interval.from, to: Math.min(interval.to, rootInterval.from) }
      }),
  )

  const toolSpans = trace.spans.filter((span) => span.kind === 'tool_call')
  const toolBuckets = new Map<string, { calls: number; intervals: Interval[] }>()
  for (const span of toolSpans) {
    const bucket = toolBuckets.get(span.name) ?? { calls: 0, intervals: [] }
    bucket.calls += 1
    bucket.intervals.push(intervalOf(span, latestEnd))
    toolBuckets.set(span.name, bucket)
  }
  const toolTotals: ToolTotal[] = [...toolBuckets.entries()]
    .map(([tool, bucket]) => {
      const ms = unionLength(bucket.intervals)
      return { tool, calls: bucket.calls, ms, share: ms / totalMs }
    })
    .sort((a, b) => b.ms - a.ms)

  const slowest = rows
    .filter((row) => row.depth > 0 && row.durationMs != null && row.startOffsetMs >= 0)
    .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))
    .slice(0, 3)

  return {
    traceId: trace.traceId,
    root,
    totalMs,
    rows,
    legend,
    toolTotals,
    slowest,
    spanCount: trace.spans.length,
    toolCallCount: toolSpans.length,
    deniedPermissions: trace.spans.filter(
      (span) => span.kind === 'permission_wait' && span.attrs.decision === 'denied',
    ),
    providerWaitMs: trace.providerWaitMs,
    traceCoverage: trace.providerWaitMs == null
      ? null
      : Math.max(0, Math.min(1, 1 - trace.providerWaitMs / totalMs)),
    userWaitMs,
    queuedMs,
  }
}

export const WATERFALL_MIN_BAR_FRACTION = 0.004

export function barExtent(row: WaterfallRow, totalMs: number): [number, number] {
  const minimum = totalMs * WATERFALL_MIN_BAR_FRACTION
  const start = Math.max(0, row.startOffsetMs)
  const end = Math.min(row.startOffsetMs + Math.max(row.durationMs ?? 0, minimum), totalMs)
  return [start, Math.max(end, start + minimum)]
}

export function startOffsetLabel(offsetMs: number): string {
  return offsetMs < 0 ? `began ${formatDuration(-offsetMs)} before the turn` : `starts +${formatDuration(offsetMs)}`
}

export interface SpanAttribute {
  key: string
  value: string
}

export function spanAttributes(span: MetricsSpan): SpanAttribute[] {
  return Object.entries(span.attrs)
    .filter(([key]) => key !== 'input' && key !== 'prompt' && key !== 'thought')
    .map(([key, value]) => ({
      key: key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase(),
      value: String(value),
    }))
    .sort((a, b) => a.key.localeCompare(b.key))
}
