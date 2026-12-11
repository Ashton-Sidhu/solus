import { z } from 'zod'
import {
  isMetricsSpanAttrs,
  type MetricsSpanAttrs,
  type MetricsGapCategory,
  type MetricsGapSegment,
  type MetricsLogEvent,
  type MetricsSessionSummary,
  type MetricsSpan,
  type MetricsTurnSummary,
  type MetricsTurnTrace,
} from '@solus/contracts/observability-types'
import { getReadOnlyMetricsDb } from './metrics-db'
import { SPAN_KINDS } from './registries'
import { isSpanTextName } from './span-table'
import { visibleTrace, type InsightFilter } from './visibility'
import {
  blockingIntervals,
  effectiveTraceSpans,
  intervalComplement,
} from './trace-timing'






const spanTextRowSchema = z.object({ span_id: z.string(), name: z.string(), text: z.string() })

function traceTexts(trace: InsightFilter): Map<string, Array<{ name: string; text: string }>> {
  const rows = spanTextRowSchema.array().parse(getReadOnlyMetricsDb().prepare(`
    SELECT span_texts.span_id, span_texts.name, span_texts.text FROM span_texts
    WHERE span_texts.span_id IN (SELECT span_id FROM spans WHERE ${trace.sql})
  `).all(...trace.params))
  const bySpan = new Map<string, Array<{ name: string; text: string }>>()
  for (const row of rows) {
    const texts = bySpan.get(row.span_id) ?? []
    texts.push({ name: row.name, text: row.text })
    bySpan.set(row.span_id, texts)
  }
  return bySpan
}

function withTexts(attrs: MetricsSpanAttrs, texts: Array<{ name: string; text: string }> | undefined): MetricsSpanAttrs {
  if (!texts) return attrs
  for (const { name, text } of texts) {
    if (isSpanTextName(name)) attrs[name] = text
  }
  return attrs
}

const spanRowSchema = z.object({
  span_id: z.string(),
  parent_span_id: z.string().nullable(),
  trace_id: z.string(),
  kind: z.string(),
  name: z.string(),
  service: z.string(),
  session_id: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  project_root: z.string().nullable(),
  origin: z.string().nullable(),
  started_at: z.number(),
  ended_at: z.number().nullable(),
  duration_ms: z.number().nullable(),
  status: z.string(),
  attrs: z.string(),
  host_id: z.string().nullable(),
})
type SpanRow = z.output<typeof spanRowSchema>
const promptSpanRowSchema = spanRowSchema.extend({ prompt: z.string().nullable() })

const logEventRowSchema = z.object({
  trace_id: z.string(),
  span_id: z.string(),
  occurred_at: z.number(),
  level: z.enum(['debug', 'info', 'warn', 'error']),
  name: z.string(),
  tag: z.string(),
  file: z.string(),
  attrs: z.string(),
})
type LogEventRow = z.output<typeof logEventRowSchema>
const logAttrsSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))

function parseAttrs(raw: string): MetricsSpanAttrs {
  try {
    const parsed: z.core.util.JSONType = JSON.parse(raw)
    return isMetricsSpanAttrs(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function toSpan(row: SpanRow): MetricsSpan {
  return {
    spanId: row.span_id,
    parentSpanId: row.parent_span_id,
    traceId: row.trace_id,
    kind: row.kind,
    name: row.name,
    service: row.service,
    sessionId: row.session_id,
    provider: row.provider,
    model: row.model,
    projectRoot: row.project_root,
    origin: row.origin,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationMs: row.duration_ms,
    status: row.status,
    attrs: parseAttrs(row.attrs),
    hostId: row.host_id,
  }
}

function toLogEvent(row: LogEventRow): MetricsLogEvent {
  let attrs: MetricsLogEvent['attrs'] = {}
  try {
    attrs = logAttrsSchema.parse(JSON.parse(row.attrs))
  } catch {}
  return {
    traceId: row.trace_id,
    spanId: row.span_id,
    occurredAt: row.occurred_at,
    level: row.level,
    name: row.name,
    tag: row.tag,
    file: row.file,
    attrs,
  }
}

export function intervalUnionLength(intervals: Array<[number, number]>): number {
  const sorted = intervals
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0])
  let total = 0
  let currentStart = 0
  let currentEnd = -Infinity
  for (const [start, end] of sorted) {
    if (start > currentEnd) {
      if (currentEnd > -Infinity) total += currentEnd - currentStart
      currentStart = start
      currentEnd = end
    } else if (end > currentEnd) {
      currentEnd = end
    }
  }
  if (currentEnd > -Infinity) total += currentEnd - currentStart
  return total
}

type TurnBoundaryAttr =
  | 'timeToFirstActivityMs'
  | 'timeToFirstProviderEventMs'
  | 'timeToProviderCompleteMs'
  | 'timeToLastProviderEventMs'

function boundaryAt(root: MetricsSpan, attrName: TurnBoundaryAttr): number | null {
  if (root.endedAt === null) return null
  const offset = root.attrs[attrName]
  if (offset === undefined) return null
  return Math.min(root.endedAt, Math.max(root.startedAt, root.startedAt + offset))
}

const ACTIVITY_KINDS = new Set<string>([
  SPAN_KINDS.thinking,
  SPAN_KINDS.responseStream,
  SPAN_KINDS.toolCall,
])

function categoryAt(input: {
  at: number
  firstProviderEventAt: number | null
  firstActivityAt: number | null
  lastActivityAt: number | null
  providerCompletedAt: number | null
  lastProviderEventAt: number | null
}): MetricsGapCategory {
  if (input.firstProviderEventAt !== null && input.at < input.firstProviderEventAt) {
    return 'provider_startup'
  }
  if (input.firstActivityAt !== null && input.at < input.firstActivityAt) {
    return 'before_first_activity'
  }
  if (input.providerCompletedAt !== null && input.at >= input.providerCompletedAt) {
    return 'turn_settlement'
  }
  if (
    input.providerCompletedAt !== null
    && input.lastActivityAt !== null
    && input.at >= input.lastActivityAt
  ) {
    return 'provider_completion'
  }
  if (input.lastProviderEventAt !== null && input.at >= input.lastProviderEventAt) {
    return 'after_last_provider_event'
  }
  if (input.firstActivityAt !== null && input.at >= input.firstActivityAt) {
    return 'between_activities'
  }
  return 'provider_wait'
}

export function gapSegments(root: MetricsSpan, children: MetricsSpan[]): MetricsGapSegment[] {
  if (root.endedAt === null) return []
  const attributedChildren = effectiveTraceSpans(root, children)
  const activity = attributedChildren.filter((child) => ACTIVITY_KINDS.has(child.kind))
  const firstActivityAt = boundaryAt(root, 'timeToFirstActivityMs')
    ?? (activity.length ? Math.min(...activity.map((span) => span.startedAt)) : null)
  const activityEnds = activity
    .map((span) => span.endedAt)
    .filter((endedAt): endedAt is number => endedAt !== null)
  const lastActivityAt = activityEnds.length ? Math.max(...activityEnds) : null
  const firstProviderEventAt = boundaryAt(root, 'timeToFirstProviderEventMs')
  const providerCompletedAt = boundaryAt(root, 'timeToProviderCompleteMs')
  const lastProviderEventAt = boundaryAt(root, 'timeToLastProviderEventMs')
  const cuts = [
    firstProviderEventAt,
    firstActivityAt,
    lastActivityAt,
    providerCompletedAt,
    lastProviderEventAt,
  ].filter((at): at is number => at !== null)

  return intervalComplement(root, blockingIntervals(root, attributedChildren)).flatMap(([startedAt, endedAt]) => {
    const points = [...new Set([
      startedAt,
      ...cuts.filter((at) => at > startedAt && at < endedAt),
      endedAt,
    ])].sort((a, b) => a - b)
    return points.slice(0, -1).map((from, index) => {
      const to = points[index + 1]
      return {
        category: categoryAt({
          at: from + (to - from) / 2,
          firstProviderEventAt,
          firstActivityAt,
          lastActivityAt,
          providerCompletedAt,
          lastProviderEventAt,
        }),
        startedAt: from,
        endedAt: to,
        durationMs: to - from,
      }
    })
  })
}

export function turnTrace(traceId: string, visible: InsightFilter): MetricsTurnTrace {
  const trace = visibleTrace(traceId, visible)
  const rows = spanRowSchema.array().parse(getReadOnlyMetricsDb().prepare(`
    SELECT * FROM spans WHERE ${trace.sql} ORDER BY started_at, span_id
  `).all(...trace.params))
  const texts = traceTexts(trace)
  const spans = rows.map((row) => {
    const span = toSpan(row)
    span.attrs = withTexts(span.attrs, texts.get(row.span_id))
    return span
  })
  const logEvents = logEventRowSchema.array().parse(getReadOnlyMetricsDb().prepare(`
    SELECT trace_id, span_id, occurred_at, level, name, tag, file, attrs
    FROM log_events WHERE ${trace.sql} ORDER BY occurred_at, event_id
  `).all(...trace.params)).map(toLogEvent)
  const root = spans.find((span) => span.kind === SPAN_KINDS.turn && span.parentSpanId === null)
  const rawChildren = root ? spans.filter((span) => span !== root) : []
  const children = root ? effectiveTraceSpans(root, rawChildren) : []
  const attributedById = new Map(children.map((span) => [span.spanId, span]))
  const attributedSpans = spans
    .map((span) => attributedById.get(span.spanId) ?? span)
    .sort((a, b) => a.startedAt - b.startedAt || a.spanId.localeCompare(b.spanId))
  const gaps = root ? gapSegments(root, children) : []
  return {
    traceId,
    spans: attributedSpans,
    logEvents,
    providerWaitMs: root ? gaps.reduce((total, segment) => total + segment.durationMs, 0) : null,
    gapSegments: gaps,
  }
}

const SUMMARY_PROMPT_CHARS = 200

function summaryPrompt(prompt: string | null): string | null {
  const line = prompt?.replace(/\s+/g, ' ').trim() ?? ''
  if (!line) return null
  return line.length > SUMMARY_PROMPT_CHARS ? `${line.slice(0, SUMMARY_PROMPT_CHARS)}…` : line
}

export function sessionSummary(sessionId: string): MetricsSessionSummary {
  const rows = promptSpanRowSchema.array().parse(getReadOnlyMetricsDb().prepare(`
    SELECT spans.*, prompt_text.text AS prompt FROM spans
    LEFT JOIN span_texts AS prompt_text ON prompt_text.span_id = spans.span_id AND prompt_text.name = 'prompt'
    WHERE kind = ? AND session_id = ?
    ORDER BY started_at, span_id
  `).all(SPAN_KINDS.turn, sessionId))

  const rowsWithAttrs = rows.map((row) => ({ row, attrs: parseAttrs(row.attrs) }))
  const firstTaskId = rowsWithAttrs
    .map(({ attrs }) => attrs.issueId ?? null)
    .find((value) => value !== null) ?? null
  const firstTaskTitle = rowsWithAttrs
    .map(({ attrs }) => attrs.taskTitle ?? null)
    .find((value) => value !== null) ?? null

  const turns: MetricsTurnSummary[] = rowsWithAttrs.map(({ row, attrs }, index) => {
    return {
      turnNumber: index + 1,
      traceId: row.trace_id,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      durationMs: row.duration_ms,
      status: row.status,
      model: row.model,
      origin: row.origin,
      promptSource: attrs.promptSource ?? null,
      prompt: summaryPrompt(row.prompt),
      costUsd: attrs.costUsd ?? null,
      inputTokens: attrs.inputTokens ?? null,
      outputTokens: attrs.outputTokens ?? null,
      contextUsedTokens: attrs.contextUsedTokens ?? null,
      toolCallCount: attrs.toolCallCount ?? null,
    }
  })
  const knownCosts = turns.flatMap((turn) => turn.costUsd === null ? [] : [turn.costUsd])

  return {
    sessionId,
    issueId: firstTaskId,
    taskTitle: firstTaskTitle,
    turnCount: turns.length,
    totalDurationMs: turns.reduce((total, turn) => total + (turn.durationMs ?? 0), 0),
    totalCostUsd: knownCosts.length > 0
      ? knownCosts.reduce((total, costUsd) => total + costUsd, 0)
      : null,
    totalInputTokens: turns.reduce((total, turn) => total + (turn.inputTokens ?? 0), 0),
    totalOutputTokens: turns.reduce((total, turn) => total + (turn.outputTokens ?? 0), 0),
    turns,
  }
}
