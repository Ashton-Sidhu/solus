import type { MetricsSessionSummary, MetricsSpan, MetricsTurnTrace } from '@solus/contracts/observability-types'
import { z } from 'zod'
import { cacheSavings } from './cache-price'
import { asStringOrNull } from './result-columns'
import { formatCost, formatDuration, formatTokens } from './format'
import type { TurnRow } from './turn-rows'
import {
  clipInterval,
  spanDetailLabel,
  unionLength,
  type Interval,
  type TraceView,
  type WaterfallRow,
} from './waterfall'

export interface CacheEconomics {
  readTokens: number
  writeTokens: number
  freshInputTokens: number
  hitRate: number | null
  savedUsd: number | null
  writePremiumUsd: number | null
  basis: string
}

export function cacheEconomics(root: MetricsSpan): CacheEconomics | null {
  const readTokens = root.attrs.cacheReadTokens ?? null
  const writeTokens = root.attrs.cacheCreationTokens ?? null
  if (readTokens == null && writeTokens == null) return null
  const freshInputTokens = root.attrs.inputTokens ?? 0
  const given = freshInputTokens + (readTokens ?? 0) + (writeTokens ?? 0)
  const savings = cacheSavings(root.provider, {
    costUsd: root.attrs.costUsd ?? null,
    freshInputTokens,
    cacheReadTokens: readTokens ?? 0,
    cacheWriteTokens: writeTokens ?? 0,
    outputTokens: root.attrs.outputTokens ?? 0,
  })
  return {
    readTokens: readTokens ?? 0,
    writeTokens: writeTokens ?? 0,
    freshInputTokens,
    hitRate: given > 0 ? (readTokens ?? 0) / given : null,
    savedUsd: savings?.savedUsd ?? null,
    writePremiumUsd: savings?.writePremiumUsd ?? null,
    basis: savings
      ? "estimated from this turn's reported cost and the provider's list-price ratios"
      : root.attrs.costUsd == null
        ? 'no cost was reported for this turn, so the tokens are not priced'
        : 'the provider has no known price ratios, so the tokens are not priced',
  }
}

export type WaitingParty = 'model' | 'tools' | 'user' | 'provider' | 'unrecorded' | 'solus'

export interface WaitingOn {
  party: WaitingParty
  label: string
  color: string
  ms: number
  share: number
  detail: string
}

const WAITING_PARTIES: readonly WaitingParty[] = ['model', 'tools', 'user', 'provider', 'unrecorded', 'solus']

const WAITING_LABELS = {
  model: { label: 'Model', color: 'var(--solus-art-1)' },
  tools: { label: 'Tools', color: 'var(--solus-art-4)' },
  user: { label: 'You', color: 'var(--solus-art-6)' },
  unrecorded: { label: 'Unrecorded', color: 'var(--muted-foreground)' },
  provider: { label: 'Rate limits and compaction', color: 'var(--solus-art-5)' },
  solus: { label: 'Solus', color: 'var(--solus-art-3)' },
} as const satisfies Record<WaitingParty, { label: string; color: string }>

function intervalOfRow(row: WaterfallRow): Interval {
  return { from: row.startOffsetMs, to: row.startOffsetMs + (row.durationMs ?? 0) }
}

function lengthOutside(a: Interval[], b: Interval[]): number {
  const covered = unionLength(a)
  const overlap = unionLength(
    a.flatMap((x) =>
      b
        .map((y) => ({ from: Math.max(x.from, y.from), to: Math.min(x.to, y.to) }))
        .filter((z) => z.to > z.from),
    ),
  )
  return Math.max(0, covered - overlap)
}

export const USER_WAIT_KINDS = new Set(['permission_wait', 'question_wait'])

export function waitingOn(view: TraceView): WaitingOn[] {
  const rows = view.rows.filter((row) => row.depth > 0)
  const turn = { from: 0, to: view.totalMs }
  const of = (kinds: string[]): Interval[] =>
    rows.filter((row) => kinds.includes(row.kind)).map((row) => clipInterval(intervalOfRow(row), turn))
  const userIntervals = of([...USER_WAIT_KINDS])
  const modelIntervals = of(['thinking', 'response_stream'])
  const toolIntervals = of(['tool_call', 'agent_run', 'background_task'])

  const gapMs = (categories: string[]): number =>
    view.gapSummaries
      .filter((gap) => categories.includes(gap.category))
      .reduce((total, gap) => total + gap.ms, 0)

  const totals = {
    user: { ms: unionLength(userIntervals), detail: 'permission and question dialogs' },
    model: {
      ms: lengthOutside(modelIntervals, userIntervals),
      detail: 'thinking and streaming the answer',
    },
    tools: {
      ms: lengthOutside(toolIntervals, [...userIntervals, ...modelIntervals]),
      detail: 'tool calls, subagents, and background tasks running',
    },
    provider: {
      ms: unionLength(of(['rate_limit_wait', 'context_compaction'])),
      detail: 'recorded rate limits and compaction',
    },
    unrecorded: {
      ms: gapMs(['provider_startup', 'before_first_activity', 'between_activities', 'provider_completion', 'provider_wait']),
      detail: 'time outside recorded activity; the trace does not establish its cause',
    },
    solus: {
      ms:
        gapMs(['turn_settlement', 'after_last_provider_event']) +
        unionLength(of(['setup', 'turn_settlement'])),
      detail: 'dispatch and settlement',
    },
  } satisfies Record<WaitingParty, { ms: number; detail: string }>
  const total = Math.max(1, view.totalMs)
  return WAITING_PARTIES
    .map((party) => ({
      party,
      ...WAITING_LABELS[party],
      ms: totals[party].ms,
      share: totals[party].ms / total,
      detail: totals[party].detail,
    }))
    .filter((entry) => entry.ms > 0)
    .sort((a, b) => b.ms - a.ms)
}

export interface RepeatedCall {
  tool: string
  detail: string
  spanIds: string[]
  totalMs: number
}

const SUMMARY_VALUE_CHARS = 32

const toolInputFieldsSchema = z.record(z.string(), z.unknown())
const plainValueSchema = z.union([z.string(), z.number(), z.boolean()])

export function inputSummary(input: string): string {
  try {
    const fields = toolInputFieldsSchema.safeParse(JSON.parse(input)).data ?? {}
    const pairs = Object.entries(fields)
      .flatMap(([key, value]) => {
        const plain = plainValueSchema.safeParse(value)
        if (!plain.success) return []
        const text = String(plain.data).replace(/\s+/g, ' ').trim()
        return text ? [{ key, text: text.length > SUMMARY_VALUE_CHARS ? `${text.slice(0, SUMMARY_VALUE_CHARS - 1)}…` : text }] : []
      })
      .sort((a, b) => a.text.length - b.text.length)
    if (pairs.length > 0) return pairs.map((pair) => `${pair.key}: ${pair.text}`).join(' · ')
  } catch {
  }
  const head = input.replace(/\s+/g, ' ').trim()
  return head.length > 80 ? `${head.slice(0, 79)}…` : head
}

const webCallIdentitySchema = z.object({
  query: z.string().optional(),
  action: z.object({
    query: z.string().nullish(),
    queries: z.array(z.string()).nullish(),
    url: z.string().nullish(),
  }).nullish(),
})

function hasWebCallIdentity(input: string): boolean {
  try {
    const parsed = webCallIdentitySchema.safeParse(JSON.parse(input))
    if (!parsed.success) return false
    const { query, action } = parsed.data
    return [query, action?.query, action?.url, ...(action?.queries ?? [])]
      .some((value) => !!value?.trim())
  } catch {
    return false
  }
}

export function repeatedCalls(spans: MetricsSpan[]): RepeatedCall[] {
  const groups = new Map<string, RepeatedCall>()
  for (const span of spans) {
    if (span.kind !== 'tool_call') continue
    const input = asStringOrNull(span.attrs.input)
    if (!input || (span.name === 'WebSearch' && !hasWebCallIdentity(input))) continue
    const key = `${span.name}\u0000${input.replace(/\s+/g, ' ').trim()}`
    const group = groups.get(key) ?? {
      tool: span.name,
      detail: spanDetailLabel(span) || inputSummary(input),
      spanIds: [],
      totalMs: 0,
    }
    group.spanIds.push(span.spanId)
    group.totalMs += span.durationMs ?? 0
    groups.set(key, group)
  }
  return [...groups.values()]
    .filter((group) => group.spanIds.length > 1)
    .sort((a, b) => b.spanIds.length - a.spanIds.length || b.totalMs - a.totalMs)
}

export interface TurnBaseline {
  label: string
  value: string
  sessionMedian: string | null
  modelMedian: string | null
  sessionRatio: number | null
  modelRatio: number | null
}

export const BASELINE_MIN_SAMPLES = 2

function median(values: number[]): number | null {
  if (values.length < BASELINE_MIN_SAMPLES) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function ratio(value: number | null, base: number | null): number | null {
  return value == null || base == null || base <= 0 ? null : value / base
}

export function turnBaselines(
  root: MetricsSpan,
  session: MetricsSessionSummary | null,
  windowRows: TurnRow[],
): TurnBaseline[] {
  const others = (session?.turns ?? []).filter((turn) => turn.traceId !== root.traceId)
  const sameModel = windowRows.filter(
    (row) => row.traceId !== root.traceId && row.model != null && row.model === root.model,
  )
  const tokensOf = (input: number | null, output: number | null): number | null =>
    input == null && output == null ? null : (input ?? 0) + (output ?? 0)
  const defined = (values: Array<number | null>): number[] =>
    values.filter((value): value is number => value != null)

  const build = (
    label: string,
    value: number | null,
    sessionValues: Array<number | null>,
    modelValues: Array<number | null>,
    print: (value: number | null) => string,
  ): TurnBaseline => {
    const sessionMedian = median(defined(sessionValues))
    const modelMedian = median(defined(modelValues))
    return {
      label,
      value: print(value),
      sessionMedian: sessionMedian == null ? null : print(sessionMedian),
      modelMedian: modelMedian == null ? null : print(modelMedian),
      sessionRatio: ratio(value, sessionMedian),
      modelRatio: ratio(value, modelMedian),
    }
  }

  return [
    build(
      'Duration',
      root.durationMs,
      others.map((turn) => turn.durationMs),
      sameModel.map((row) => row.durationMs),
      formatDuration,
    ),
    build(
      'Cost',
      root.attrs.costUsd ?? null,
      others.map((turn) => turn.costUsd),
      sameModel.map((row) => row.costUsd),
      formatCost,
    ),
    build(
      'Tokens',
      tokensOf(root.attrs.inputTokens ?? null, root.attrs.outputTokens ?? null),
      others.map((turn) => tokensOf(turn.inputTokens, turn.outputTokens)),
      sameModel.map((row) => tokensOf(row.inputTokens, row.outputTokens)),
      formatTokens,
    ),
  ]
}

export function firstFailingSpanId(view: TraceView): string | null {
  const failed = view.rows.filter((row) => row.depth > 0 && row.status === 'error')
  if (failed.length === 0) return null
  const asked = failed.find((row) => row.kind === 'tool_call' || row.kind === 'agent_run')
  return (asked ?? failed[0]).spanId
}

export interface ContextGrowth {
  usedTokens: number
  windowTokens: number | null
  fill: number | null
  previousUsedTokens: number | null
  deltaTokens: number | null
}

export const CONTEXT_FILL_WARNING = 0.8

export function contextGrowth(root: MetricsSpan, session: MetricsSessionSummary | null): ContextGrowth | null {
  const usedTokens = root.attrs.contextUsedTokens ?? null
  if (usedTokens == null) return null
  const windowTokens = root.attrs.contextWindow ?? null
  const turns = session?.turns ?? []
  const index = turns.findIndex((turn) => turn.traceId === root.traceId)
  const previous = index > 0 ? (turns[index - 1].contextUsedTokens ?? null) : null
  return {
    usedTokens,
    windowTokens,
    fill: windowTokens && windowTokens > 0 ? usedTokens / windowTokens : null,
    previousUsedTokens: previous,
    deltaTokens: previous == null ? null : usedTokens - previous,
  }
}

export const BASELINE_WARNING_RATIO = 2

export interface SubagentRollup {
  spanCount: number
  toolCallCount: number
  activeMs: number
  errorCount: number
}

export function subagentRollup(view: TraceView, spanId: string): SubagentRollup | null {
  const index = view.rows.findIndex((row) => row.spanId === spanId)
  if (index === -1 || view.rows[index].kind !== 'agent_run') return null
  const depth = view.rows[index].depth
  const nested: WaterfallRow[] = []
  for (const row of view.rows.slice(index + 1)) {
    if (row.depth <= depth) break
    nested.push(row)
  }
  return {
    spanCount: nested.length,
    toolCallCount: nested.filter((row) => row.kind === 'tool_call').length,
    activeMs: unionLength(nested.map(intervalOfRow)),
    errorCount: nested.filter((row) => row.status === 'error').length,
  }
}

export function traceExportJson(trace: MetricsTurnTrace, view: TraceView, root: MetricsSpan): string {
  return JSON.stringify(
    {
      traceId: trace.traceId,
      exportedAt: new Date().toISOString(),
      turn: {
        startedAt: root.startedAt,
        durationMs: root.durationMs,
        status: root.status,
        provider: root.provider,
        model: root.model,
        attrs: root.attrs,
      },
      summary: {
        totalMs: view.totalMs,
        spanCount: view.spanCount,
        toolCallCount: view.toolCallCount,
        providerWaitMs: view.providerWaitMs,
        legend: view.legend.map(({ kind, ms, share }) => ({ kind, ms, share })),
        waitingOn: waitingOn(view).map(({ party, ms, share }) => ({ party, ms, share })),
        repeatedCalls: repeatedCalls(trace.spans),
        cache: cacheEconomics(root),
      },
      spans: trace.spans,
      gapSegments: trace.gapSegments,
      logEvents: trace.logEvents,
    },
    null,
    2,
  )
}

export function traceExportFileName(traceId: string): string {
  return `solus-trace-${traceId.slice(0, 8)}.json`
}
