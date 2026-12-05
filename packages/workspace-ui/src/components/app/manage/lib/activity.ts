import { z } from 'zod'
import type { AppCallDetail, AppCallKind, AppCallOutcome, AppCallQueryField, AppCallStats, AppCallTerm, AppCallView, AppCaller, AppSummary, AppWebhookView } from '@solus/contracts/apps'
import { appKey } from '../../../../contexts/apps/app-resource.svelte'
import type { AppCallQuery, AppCallStatsQuery } from '../../../../contexts/apps/apps.store.svelte'
import { formatDuration } from '../../../insights/lib/format'
import type { TrendPoint } from '../../../insights/lib/chart-shape'
import { axisInstantFormat, formatClock, formatDayClock } from '../../../insights/lib/format'
import type { TimeSelection } from '../../../insights/lib/volume'
import { callerText } from '../../lib/app-view'
import { callTermText, parseCallQuery } from './call-query'


export type CallKind = AppCallKind | ''

export const CALL_KIND_CHOICES: { value: CallKind; label: string }[] = [
  { value: '', label: 'All calls' },
  { value: 'operation', label: 'Operation calls' },
  { value: 'model', label: 'Model calls' },
]

export type CallRange = 'hour' | 'day' | 'week' | 'all'

const HOUR_MS = 60 * 60 * 1000
const RANGE_MS = { hour: HOUR_MS, day: 24 * HOUR_MS, week: 7 * 24 * HOUR_MS, all: null } satisfies { [Range in CallRange]: number | null }

export const CALL_RANGE_CHOICES: { value: CallRange; label: string }[] = [
  { value: 'hour', label: 'Last hour' },
  { value: 'day', label: 'Last 24 hours' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'all', label: 'All calls' },
]

export function callRangeSince(range: CallRange, now: number): number | undefined {
  const span = RANGE_MS[range]
  return span === null ? undefined : now - span
}

export function callRangeTitle(range: CallRange): string {
  switch (range) {
    case 'hour': return 'Calls in the last hour'
    case 'day': return 'Calls over the last 24 hours'
    case 'week': return 'Calls over the last 7 days'
    case 'all': return 'Every call the host keeps'
  }
}

export function callZoomText(zoom: TimeSelection, now: number = Date.now()): string {
  const format = zoom.to - zoom.from > 24 * HOUR_MS || new Date(zoom.from).toDateString() !== new Date(now).toDateString() ? formatDayClock : formatClock
  return `${format(zoom.from)}–${format(zoom.to)}`
}

export interface ActivityView {
  kind: CallKind
  text: string
  chips: AppCallTerm[]
  outcome: AppCallOutcome | ''
  range: CallRange
  zoom: TimeSelection | null
}

export const NEW_ACTIVITY_VIEW: ActivityView = { kind: '', text: '', chips: [], outcome: '', range: 'day', zoom: null }

export const CALL_FIRST_PAGE = 100
export const CALL_FULL_PAGE = 500

export function callStatsQuery(view: ActivityView, now: number): AppCallStatsQuery {
  const match = [...parseCallQuery(view.text).groups, ...view.chips.map((chip) => [chip])]
  if (view.outcome) match.push([{ field: 'outcome', value: view.outcome }])
  const query: AppCallStatsQuery = {}
  if (view.kind) query.kind = view.kind
  if (view.zoom) {
    query.since = view.zoom.from
    query.until = view.zoom.to
  } else {
    const since = callRangeSince(view.range, now)
    if (since !== undefined) query.since = since
  }
  if (match.length > 0) query.match = match
  return query
}

export function callQuery(view: ActivityView, now: number, limit: number = CALL_FIRST_PAGE): AppCallQuery {
  return { ...callStatsQuery(view, now), limit }
}

export function isActivityFiltered(view: ActivityView): boolean {
  return view.text.trim() !== '' || view.chips.length > 0 || view.outcome !== '' || view.kind !== ''
}

export function activityFilterCount(view: Pick<ActivityView, 'kind' | 'outcome'>): number {
  return (view.kind ? 1 : 0) + (view.outcome ? 1 : 0)
}

export function withChip(chips: readonly AppCallTerm[], term: AppCallTerm): AppCallTerm[] {
  const others = chips.filter((chip) => chip.field !== term.field || chip.value !== term.value)
  return [...others, term]
}

export type QuickQuery = { label: string } & ({ text: string } | { order: CallOrder } | { kind: AppCallKind })

export const QUICK_QUERIES: QuickQuery[] = [
  { label: 'Failed calls', text: 'outcome:failed' },
  { label: 'Slowest operations', order: 'slowest' },
  { label: 'Agent calls', text: 'caller:agent' },
  { label: 'Model calls', kind: 'model' },
]

const rememberedViews = new Map<string, ActivityView>()

export function activityViewOf(serverId: string, appId: string, lastQuery: AppCallQuery): ActivityView {
  if (lastQuery.operation || lastQuery.outcome || lastQuery.callerKind || lastQuery.search) {
    const chips: AppCallTerm[] = []
    if (lastQuery.operation) chips.push({ field: 'operation', value: lastQuery.operation })
    if (lastQuery.callerKind) chips.push({ field: 'caller', value: lastQuery.callerKind })
    return { ...NEW_ACTIVITY_VIEW, range: 'all', chips, outcome: lastQuery.outcome ?? '', text: lastQuery.search ? callTermText({ field: 'text', value: lastQuery.search }) : '' }
  }
  return structuredClone(rememberedViews.get(appKey(serverId, appId)) ?? NEW_ACTIVITY_VIEW)
}

export function rememberActivityView(serverId: string, appId: string, view: ActivityView): void {
  rememberedViews.set(appKey(serverId, appId), structuredClone(view))
}

export const OUTCOME_CHOICES: { value: AppCallOutcome | ''; label: string }[] = [
  { value: '', label: 'All outcomes' },
  { value: 'ok', label: 'OK' },
  { value: 'failed', label: 'Failed' },
  { value: 'running', label: 'Running' },
]

export function canShowMoreCalls(calls: readonly AppCallView[], limit: number): boolean {
  return calls.length >= limit && limit < CALL_FULL_PAGE
}

export function callDurationText(call: Pick<AppCallView, 'durationMs' | 'outcome'>): string {
  return call.durationMs === null ? (call.outcome === 'running' ? 'Running' : '—') : formatDuration(call.durationMs)
}

export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

export type CallOrder = 'newest' | 'oldest' | 'slowest'

export const CALL_ORDER_OPTIONS: { value: CallOrder; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'slowest', label: 'Slowest' },
]

export function orderedCalls(calls: readonly AppCallView[], order: CallOrder): readonly AppCallView[] {
  if (order === 'newest') return calls
  if (order === 'oldest') return calls.toReversed()
  return calls.toSorted((left, right) => (right.durationMs ?? -1) - (left.durationMs ?? -1))
}

export const CALL_LIST_STEP = 50

export function callsSummary(calls: readonly Pick<AppCallView, 'outcome'>[], limit: number): string {
  const count = calls.length.toLocaleString()
  const failed = calls.filter((call) => call.outcome === 'failed').length
  const head = calls.length >= limit ? `The newest ${count} calls` : `${count} ${calls.length === 1 ? 'call' : 'calls'}`
  return failed > 0 ? `${head} · ${failed.toLocaleString()} failed` : head
}


export function callTrendPoints(calls: readonly AppCallView[]): TrendPoint[] {
  return calls.flatMap((call) =>
    call.durationMs === null ? [] : [{ at: call.startedAt, value: call.durationMs, failed: call.outcome === 'failed', series: '', traceId: call.traceId, spanId: call.spanId ?? call.id }],
  )
}

export function callAtPoint(calls: readonly AppCallView[], point: Pick<TrendPoint, 'spanId'>): AppCallView | undefined {
  return calls.find((call) => (call.spanId ?? call.id) === point.spanId)
}


const two = (value: number) => String(value).padStart(2, '0')

export function callClockText(at: number, withDay: boolean): string {
  const date = new Date(at)
  const clock = `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
  return withDay ? `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${clock}` : clock
}

export function callMillisText(at: number): string {
  return `.${String(new Date(at).getMilliseconds()).padStart(3, '0')}`
}


const inputObjectSchema = z.record(z.string(), z.json())
const scalarSchema = z.union([z.string(), z.number(), z.boolean()])

export function inputFacts(input: string | null, inputTruncated: boolean): { key: string; value: string }[] {
  if (input === null || inputTruncated) return []
  let parsed: ReturnType<typeof inputObjectSchema.safeParse>
  try {
    parsed = inputObjectSchema.safeParse(JSON.parse(input))
  } catch {
    return []
  }
  if (!parsed.success) return []
  return Object.entries(parsed.data).flatMap(([key, value]) => {
    const scalar = scalarSchema.safeParse(value)
    return scalar.success ? [{ key: `input.${key}`, value: String(scalar.data) }] : []
  })
}

export type CallFixFacts = Pick<AppCallDetail, 'id' | 'operation' | 'version' | 'error'> & { errorStack?: string | null }

export function callFixPrompt(app: Pick<AppSummary, 'name' | 'slug'>, call: CallFixFacts): string {
  const lines = [
    `The call ${call.id} of the operation ${call.operation} in the app ${app.name} (${app.slug}) failed on version ${call.version}.`,
    '',
    `Error: ${call.error ?? 'none recorded'}`,
  ]
  if (call.errorStack) lines.push('', 'Stack:', call.errorStack)
  lines.push('', 'Read the call with inspect_app, find the cause, and fix the app with checkout_app, save_app, and deploy_app.')
  return lines.join('\n')
}


export type CallFieldName = 'operation' | 'caller' | 'outcome' | 'version' | 'run' | 'error' | 'duration'

export interface CallField {
  name: CallFieldName
  type: 'text' | 'number'
  queryField: AppCallQueryField | null
}

export const CALL_FIELDS: CallField[] = [
  { name: 'operation', type: 'text', queryField: 'operation' },
  { name: 'caller', type: 'text', queryField: 'caller' },
  { name: 'run', type: 'text', queryField: 'run' },
  { name: 'duration', type: 'number', queryField: null },
  { name: 'outcome', type: 'text', queryField: 'outcome' },
  { name: 'version', type: 'number', queryField: 'version' },
  { name: 'error', type: 'text', queryField: 'error' },
]

export interface FieldValue {
  value: string
  count: number
  share: number
}

const DURATION_RANGES: { label: string; below: number }[] = [
  { label: 'under 100 ms', below: 100 },
  { label: '100 ms – 1 s', below: 1000 },
  { label: '1 – 10 s', below: 10_000 },
  { label: '10 s or more', below: Infinity },
]

export function callFieldValue(call: AppCallView, field: CallFieldName): string | null {
  switch (field) {
    case 'operation': return call.operation
    case 'caller': return call.caller.kind
    case 'outcome': return call.outcome
    case 'version': return String(call.version)
    case 'run': return call.caller.kind === 'workflow' ? call.caller.runId : null
    case 'error': return call.error
    case 'duration': {
      const durationMs = call.durationMs
      return durationMs === null ? null : DURATION_RANGES.find((range) => durationMs < range.below)?.label ?? null
    }
  }
}

export function fieldValues(calls: readonly AppCallView[], field: CallFieldName, count = 5): FieldValue[] {
  const counts = new Map<string, number>()
  for (const call of calls) {
    const value = callFieldValue(call, field)
    if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  const values = [...counts].map(([value, found]) => ({ value, count: found, share: calls.length === 0 ? 0 : found / calls.length }))
  if (field === 'duration') return DURATION_RANGES.flatMap((range) => values.filter((value) => value.value === range.label))
  return values.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)).slice(0, count)
}

export function shareText(share: number): string {
  if (share > 0 && share < 0.01) return '<1%'
  return `${Math.round(share * 100)}%`
}


export const DEFAULT_CALL_COLUMNS: CallFieldName[] = ['caller', 'duration', 'run', 'version']

const CALLER_KIND_LABELS = {
  ui: 'UI',
  agent: 'Agent',
  schedule: 'Schedule',
  webhook: 'Webhook',
  workflow: 'Workflow',
  model: 'Model call',
} satisfies { [Kind in AppCaller['kind']]: string }

export function callerKindLabel(caller: Pick<AppCaller, 'kind'>): string {
  return CALLER_KIND_LABELS[caller.kind]
}

export function callChipText(call: AppCallView, field: CallFieldName): string | null {
  switch (field) {
    case 'caller': return callerKindLabel(call.caller)
    case 'duration': return call.durationMs === null ? null : formatDuration(call.durationMs)
    case 'run': return call.caller.kind === 'workflow' ? call.caller.runId : null
    default: return callFieldValue(call, field)
  }
}

export function callMessage(call: Pick<AppCallView, 'kind' | 'error' | 'caller' | 'logCount' | 'spanCount'>): string | null {
  if (call.error) return call.error
  if (call.kind === 'model') return call.caller.kind === 'workflow' ? `model call in ${call.caller.workflow}` : 'model call'
  const parts: string[] = []
  if (call.logCount > 0) parts.push(call.logCount === 1 ? '1 log line' : `${call.logCount.toLocaleString()} log lines`)
  if (call.spanCount > 0) parts.push(call.spanCount === 1 ? '1 span' : `${call.spanCount.toLocaleString()} spans`)
  return parts.length > 0 ? parts.join(' · ') : null
}

export function callRunText(call: Pick<AppCallView, 'caller'>): string | null {
  if (call.caller.kind !== 'workflow') return null
  return call.caller.step ? `${call.caller.runId} · ${call.caller.step}` : call.caller.runId
}

export interface CallRunGroup {
  runId: string | null
  workflow: string | null
  calls: AppCallView[]
}

export function callRunGroups(calls: readonly AppCallView[]): CallRunGroup[] {
  const groups = new Map<string | null, CallRunGroup>()
  for (const call of calls) {
    const runId = call.caller.kind === 'workflow' ? call.caller.runId : null
    let group = groups.get(runId)
    if (!group) {
      group = { runId, workflow: call.caller.kind === 'workflow' ? call.caller.workflow : null, calls: [] }
      groups.set(runId, group)
    }
    group.calls.push(call)
  }
  return [...groups.values()]
}

export function callsInViewMatching(calls: readonly AppCallView[], text: string, webhooks: readonly AppWebhookView[]): readonly AppCallView[] {
  const needle = text.trim().toLowerCase()
  if (!needle) return calls
  return calls.filter((call) => [call.operation, callerText(call.caller, webhooks), callRunText(call) ?? '', call.error ?? ''].some((value) => value.toLowerCase().includes(needle)))
}


export interface CallBar {
  at: number
  total: number
  ok: number
  failed: number
}

export function callBars(stats: Pick<AppCallStats, 'buckets'>): CallBar[] {
  return stats.buckets.map((bucket) => ({ at: bucket.start, total: bucket.calls, ok: bucket.calls - bucket.failed, failed: bucket.failed }))
}

export function callTickFormat(stats: Pick<AppCallStats, 'since' | 'until'>): (at: number) => string {
  return axisInstantFormat(stats.until - stats.since)
}

export function bucketRangeLabel(start: number, bucketMs: number): string {
  const withDay = bucketMs >= 6 * HOUR_MS
  const format = (at: number) =>
    withDay ? new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric' }) : new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return `${format(start)} – ${format(start + bucketMs)}`
}

export function callBarText(bar: Pick<CallBar, 'total' | 'failed'>): string {
  const calls = bar.total === 1 ? '1 call' : `${bar.total.toLocaleString()} calls`
  return `${calls}${bar.failed > 0 ? `, ${bar.failed.toLocaleString()} failed` : ''}`
}
