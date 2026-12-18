import type { MetricsFilter, MetricsQueryResult, MetricsQuerySpec, MetricsTimeBucket, MetricsTurnPageRequest } from '@solus/contracts/observability-types'
import { DAY, HOUR, MINUTE } from '../../../lib/duration'
import { cacheSavings } from './cache-price'
import { formatClock, formatDay, singleLine } from './format'
import { modelName, providerMark, type ProviderMarkId } from './provider'
import { readRows } from './query-rows'
import type { ResolvedRange, TimeRange } from './time-range'
import { toTurnRows } from './turn-rows'

export type SpendProvider = 'claude' | 'codex' | 'antigravity' | 'other'

export type SpendGrouping = 'model' | 'project' | 'origin'

export type SpendStep = '5-minute' | 'hour' | 'day' | 'week'

export const SPEND_PROVIDERS: ReadonlyArray<{ id: SpendProvider; label: string; color: string }> = [
  { id: 'claude', label: 'Claude', color: 'var(--insights-provider-claude)' },
  { id: 'codex', label: 'Codex', color: 'var(--insights-provider-codex)' },
  { id: 'antigravity', label: 'Antigravity', color: 'var(--insights-provider-antigravity)' },
  { id: 'other', label: 'Other', color: 'var(--muted-foreground)' },
]

export type ProviderCosts = Record<SpendProvider, number>

export interface SpendBucket {
  at: number
  label: string
  costs: ProviderCosts
  totalUsd: number
  isOpen: boolean
}

export interface SpendRow {
  key: string
  label: string
  costs: ProviderCosts
  costUsd: number
  turns: number
  beforeUsd: number | null
}

export interface ProviderSpend {
  id: SpendProvider
  label: string
  color: string
  costUsd: number
  turns: number
}

export interface CostlyTurn {
  traceId: string
  title: string
  startedAt: number
  costUsd: number
}

export interface SpendTotals {
  costUsd: number
  turns: number
}

export interface CacheShare {
  savedUsd: number
  readShare: number | null
}

const TURNS: MetricsFilter[] = [{ field: 'kind', op: 'eq', value: 'turn' }]
const ROW_LIMIT = 10_000
const COSTLY_TURN_COUNT = 5

export const GROUP_COLUMN = { model: 'model', project: 'project', origin: 'origin' } as const satisfies Record<SpendGrouping, string>

const ORIGIN_LABELS = new Map<string, string>([
  ['typed', 'You'],
  ['queued', 'You'],
  ['user', 'You'],
  ['agent', 'Agents'],
  ['automation', 'Automations'],
  ['dispatch', 'Dispatched sessions'],
])

export function spendStep(window: ResolvedRange): SpendStep {
  const span = window.to - window.from
  if (span <= 2 * HOUR) return '5-minute'
  if (span <= 2 * DAY) return 'hour'
  return span <= 100 * DAY ? 'day' : 'week'
}

const STEP_BUCKET = { '5-minute': 'minute', hour: 'hour', day: 'hour', week: 'day' } as const satisfies Record<SpendStep, MetricsTimeBucket>

export function previousWindow(window: ResolvedRange): ResolvedRange {
  return { from: window.from - (window.to - window.from), to: window.from }
}

export function spendOverTimeSpec(window: ResolvedRange): MetricsQuerySpec {
  return {
    timeRange: window,
    filters: TURNS,
    groupBy: [{ timeBucket: STEP_BUCKET[spendStep(window)] }, { field: 'provider' }],
    aggregates: [{ fn: 'sum', field: 'cost_usd', as: 'cost' }],
    limit: ROW_LIMIT,
  }
}

export function spendBySpec(grouping: SpendGrouping, window: ResolvedRange): MetricsQuerySpec {
  return {
    timeRange: window,
    filters: TURNS,
    groupBy: [{ field: GROUP_COLUMN[grouping] }, { field: 'provider' }],
    aggregates: [
      { fn: 'count', as: 'turns' },
      { fn: 'sum', field: 'cost_usd', as: 'cost' },
      { fn: 'sum', field: 'input_tokens', as: 'fresh' },
      { fn: 'sum', field: 'cache_read_tokens', as: 'cache_read' },
      { fn: 'sum', field: 'cache_write_tokens', as: 'cache_write' },
      { fn: 'sum', field: 'output_tokens', as: 'output' },
    ],
    limit: ROW_LIMIT,
  }
}

export const FIRST_TURN_SPEC: MetricsQuerySpec = {
  filters: TURNS,
  aggregates: [{ fn: 'min', field: 'started_at', as: 'first' }],
  limit: 1,
}

export function firstTurnAt(result: MetricsQueryResult): number | null {
  return readRows(result, ({ maybeNumber }) => maybeNumber('first'))[0] ?? null
}

export function costlyTurnsRequest(window: ResolvedRange): MetricsTurnPageRequest {
  return { timeRange: window, pageIndex: 0, pageSize: COSTLY_TURN_COUNT, sort: { field: 'cost_usd', dir: 'desc' } }
}

export function costlyTurns(result: MetricsQueryResult): CostlyTurn[] {
  return toTurnRows(result).flatMap((row) =>
    row.costUsd ? [{ traceId: row.traceId, title: singleLine(row.prompt) || 'No prompt text recorded', startedAt: row.startedAt, costUsd: row.costUsd }] : [],
  )
}

function noCosts() {
  return { claude: 0, codex: 0, antigravity: 0, other: 0 } satisfies ProviderCosts
}

function bucketStart(at: number, step: SpendStep): number {
  if (step === '5-minute') return Math.floor(at / (5 * MINUTE)) * 5 * MINUTE
  const local = new Date(at)
  if (step === 'hour') return local.setMinutes(0, 0, 0)
  local.setHours(0, 0, 0, 0)
  if (step === 'week') local.setDate(local.getDate() - ((local.getDay() + 6) % 7))
  return local.getTime()
}

function nextBucket(at: number, step: SpendStep): number {
  if (step === '5-minute') return at + 5 * MINUTE
  if (step === 'hour') return at + HOUR
  const next = new Date(at)
  next.setDate(next.getDate() + (step === 'week' ? 7 : 1))
  return next.getTime()
}

function utcInstant(label: string | null, step: SpendStep): number | null {
  if (!label) return null
  const at = Date.parse(step === 'week' ? `${label}T12:00Z` : `${label}Z`)
  return Number.isFinite(at) ? at : null
}

export function spendBuckets(result: MetricsQueryResult, window: ResolvedRange): SpendBucket[] {
  const step = spendStep(window)
  const label = step === '5-minute' || step === 'hour' ? formatClock : formatDay
  const buckets = new Map<number, SpendBucket>()
  for (let at = bucketStart(window.from, step); at < window.to; at = nextBucket(at, step)) {
    buckets.set(at, { at, label: label(at), costs: noCosts(), totalUsd: 0, isOpen: nextBucket(at, step) > window.to })
  }
  readRows(result, ({ text, number }) => {
    const instant = utcInstant(text('bucket'), step)
    if (instant === null) return null
    const bucket = buckets.get(bucketStart(Math.max(instant, window.from), step))
    if (!bucket) return null
    const cost = number('cost')
    bucket.costs[providerMark(text('provider')) ?? 'other'] += cost
    bucket.totalUsd += cost
    return bucket
  })
  return [...buckets.values()]
}

export function spendTotals(result: MetricsQueryResult): SpendTotals {
  const rows = readRows(result, ({ number }) => ({ costUsd: number('cost'), turns: number('turns') }))
  return {
    costUsd: rows.reduce((sum, row) => sum + row.costUsd, 0),
    turns: rows.reduce((sum, row) => sum + row.turns, 0),
  }
}

export function spendByProvider(byModel: MetricsQueryResult): ProviderSpend[] {
  const spends = new Map(SPEND_PROVIDERS.map((provider) => [provider.id, { ...provider, costUsd: 0, turns: 0 }]))
  readRows(byModel, ({ text, number }) => {
    const spend = spends.get(providerMark(text('provider')) ?? 'other')
    if (!spend) return null
    spend.costUsd += number('cost')
    spend.turns += number('turns')
    return spend
  })
  return [...spends.values()].filter((spend) => spend.costUsd > 0).toSorted((a, b) => b.costUsd - a.costUsd)
}

export function onlyProvider(row: SpendRow): ProviderMarkId {
  const used = SPEND_PROVIDERS.filter((provider) => row.costs[provider.id] > 0)
  return used.length === 1 && used[0].id !== 'other' ? used[0].id : null
}

function groupLabel(grouping: SpendGrouping, value: string | null, provider: string | null): string {
  if (grouping === 'model') return modelName(provider, value) ?? 'Model not recorded'
  if (grouping === 'project') return value ?? 'No project'
  return value === null ? 'Not recorded' : (ORIGIN_LABELS.get(value) ?? value)
}

export function spendRows(grouping: SpendGrouping, current: MetricsQueryResult, before: MetricsQueryResult | null): SpendRow[] {
  const keyOf = (cells: { text: (column: string) => string | null }): string =>
    groupLabel(grouping, cells.text(GROUP_COLUMN[grouping]), cells.text('provider'))
  const earlier = new Map<string, number>()
  if (before) {
    readRows(before, (cells) => {
      const key = keyOf(cells)
      earlier.set(key, (earlier.get(key) ?? 0) + cells.number('cost'))
      return null
    })
  }
  const rows = new Map<string, SpendRow>()
  readRows(current, (cells) => {
    const key = keyOf(cells)
    const row = rows.get(key) ?? { key, label: key, costs: noCosts(), costUsd: 0, turns: 0, beforeUsd: earlier.get(key) ?? null }
    const cost = cells.number('cost')
    row.costs[providerMark(cells.text('provider')) ?? 'other'] += cost
    row.costUsd += cost
    row.turns += cells.number('turns')
    rows.set(key, row)
    return null
  })
  return [...rows.values()].toSorted((a, b) => b.costUsd - a.costUsd || b.turns - a.turns)
}

export function cacheShare(byModel: MetricsQueryResult): CacheShare | null {
  const parts = readRows(byModel, ({ text, number, maybeNumber }) => ({
    read: number('cache_read'),
    given: number('fresh') + number('cache_read') + number('cache_write'),
    savings: cacheSavings(text('provider'), {
      costUsd: maybeNumber('cost'),
      freshInputTokens: number('fresh'),
      cacheReadTokens: number('cache_read'),
      cacheWriteTokens: number('cache_write'),
      outputTokens: number('output'),
    }),
  }))
  const savedUsd = parts.reduce((sum, part) => sum + (part.savings ? part.savings.savedUsd - part.savings.writePremiumUsd : 0), 0)
  if (savedUsd <= 0) return null
  const given = parts.reduce((sum, part) => sum + part.given, 0)
  return { savedUsd, readShare: given > 0 ? parts.reduce((sum, part) => sum + part.read, 0) / given : null }
}

export function formatSpend(usd: number): string {
  const digits = usd >= 100 || usd === 0 ? 0 : 2
  if (usd > 0 && usd < 0.01) return '<$0.01'
  return `$${usd.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}

export function formatSpendChange(usd: number, beforeUsd: number | null): string {
  if (beforeUsd === null || beforeUsd === 0) return 'new'
  const change = usd - beforeUsd
  if (Math.abs(change) < 0.01) return 'same'
  return `${change > 0 ? '+' : '−'}${formatSpend(Math.abs(change))}`
}

export function periodWords(range: TimeRange): string {
  if (range.kind === 'absolute') return 'this period'
  if (range.ms % DAY === 0 && range.ms > DAY) return `${range.ms / DAY} days`
  if (range.ms % HOUR === 0) return range.ms === HOUR ? 'one hour' : `${range.ms / HOUR} hours`
  return `${Math.round(range.ms / MINUTE)} minutes`
}

export function spendChange(costUsd: number, beforeUsd: number, range: TimeRange): string {
  const before = range.kind === 'absolute' ? 'the period before' : range.ms === HOUR ? 'the hour before' : `the ${periodWords(range)} before`
  const change = costUsd - beforeUsd
  if (Math.abs(change) < Math.max(0.01, beforeUsd * 0.01)) return `The same as ${before}`
  return `${formatSpend(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than ${before}`
}

export const STEP_HEADING = { '5-minute': 'Cost every 5 minutes', hour: 'Hourly cost', day: 'Daily cost', week: 'Weekly cost' } as const satisfies Record<SpendStep, string>
