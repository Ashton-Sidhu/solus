import type { AppCallDetail, AppSpan } from '@solus/contracts/apps'
import type { MetricsSpan } from '@solus/contracts/observability-types'
import { buildTraceView, type TraceView } from '../../../insights/lib/waterfall'


const SPAN_KIND_COLORS = {
  fetch: 'var(--solus-art-5)',
  tool: 'var(--solus-art-4)',
  sql: 'var(--solus-art-3)',
  file: 'var(--solus-art-2)',
  signal: 'var(--solus-art-6)',
  workflow: 'var(--solus-art-1)',
  step: 'var(--solus-art-1)',
  model: 'var(--solus-art-2)',
} satisfies { [Kind in AppSpan['kind']]: string }

export function callTraceView(call: AppCallDetail): TraceView | null {
  if (call.spans.length === 0) return null
  const traceId = call.traceId ?? call.id
  const rootSpanId = call.spanId ?? call.id
  const status = call.outcome === 'failed' ? 'error' : call.outcome === 'running' ? 'running' : 'ok'
  const lastEnd = call.spans.reduce((end, span) => Math.max(end, span.startMs + span.durationMs), 0)
  const root: MetricsSpan = {
    spanId: rootSpanId, parentSpanId: null, traceId, kind: 'app_call', name: call.operation, service: 'app',
    sessionId: null, provider: null, model: null, projectRoot: null, origin: null,
    startedAt: call.startedAt,
    endedAt: call.finishedAt ?? call.startedAt + lastEnd,
    durationMs: call.durationMs, status, attrs: call.error ? { error: call.error } : {},
  }
  const spans: MetricsSpan[] = call.spans.map((span, index) => ({
    spanId: `${rootSpanId}:${index}`, parentSpanId: rootSpanId, traceId, kind: span.kind, name: span.name, service: 'app',
    sessionId: null, provider: null, model: null, projectRoot: null, origin: null,
    startedAt: call.startedAt + span.startMs, endedAt: call.startedAt + span.startMs + span.durationMs, durationMs: span.durationMs,
    status: span.ok ? 'ok' : 'error', attrs: span.detail ? { description: span.detail } : {},
  }))
  const colors = new Map(spans.map((span, index) => [span.spanId, SPAN_KIND_COLORS[call.spans[index].kind]]))
  const view = buildTraceView({ traceId, spans: [root, ...spans], logEvents: [], providerWaitMs: null, gapSegments: [] })
  if (!view) return null
  for (const row of view.rows) {
    if (row.spanId === rootSpanId) Object.assign(row, { label: call.operation, title: call.operation })
    row.color = colors.get(row.spanId) ?? row.color
  }
  return view
}

export function logLineOffset(atMs: number): string {
  return atMs < 1000 ? `+${Math.round(atMs)}ms` : `+${(atMs / 1000).toFixed(1)}s`
}
