import { agentActivityKind } from '@solus/contracts/agent-activity'
import { hostPathBaseName } from '@solus/contracts/host-path'
import type { MetricsFilter, MetricsGroupBy, MetricsQueryResult, MetricsQuerySpec } from '@solus/contracts/observability-types'
import { subagentTitle } from '@solus/contracts/subagent-input'
import { integrationAgentToolLabel, mcpToolLabel } from '@solus/client-core/mcp-tool-label'
import { prettyToolName } from '../../../contexts/workspace/session.utils'
import { parseToolInput } from '../../conversation/lib/activity-summary'
import { commandName, mainCommand } from './command-name'
import { singleLine } from './format'
import { modelName } from './provider'
import { readRows } from './query-rows'
import type { ResolvedRange } from './time-range'

export type UsageGrouping = 'tool' | 'model' | 'project'

export interface UsageRow {
  key: string
  label: string
  maker: string | null
  filters: MetricsFilter[]
  calls: number
  failed: number
  typicalMs: number
  slowMs: number
  totalMs: number
}

export type UsageSortKey = 'calls' | 'failed' | 'typicalMs' | 'totalMs'

export interface DurationCount {
  ms: number
  calls: number
}

export interface UsagePart {
  name: string
  isCode: boolean
  calls: number
  totalMs: number
  latest: { traceId: string; spanId: string } | null
}

export interface ToolCall {
  spanId: string
  traceId: string
  tool: string
  durationMs: number
}

export interface SlowCall extends ToolCall {
  text: string
  isCode: boolean
  turnTitle: string | null
}

export type UsageSubject = 'command' | 'file' | 'tool'

const USAGE_LIMIT = 200
export const PART_CALL_LIMIT = 400
const DISTINCT_DURATION_LIMIT = 10_000
export const SLOW_CALL_COUNT = 5

const EXECUTIONS: MetricsFilter[] = [
  { field: 'kind', op: 'eq', value: 'tool_execution' },
  { field: 'name', op: 'neq', value: 'AskUserQuestion' },
]
const FAILED: MetricsFilter = { field: 'status', op: 'eq', value: 'error' }

const GROUP_FIELDS = {
  tool: [{ field: 'name' }],
  model: [{ field: 'model' }, { field: 'provider' }],
  project: [{ field: 'project_root' }],
} as const satisfies Record<UsageGrouping, MetricsGroupBy[]>

const KEY_COLUMN = { tool: 'name', model: 'model', project: 'project_root' } as const satisfies Record<UsageGrouping, string>

function executions(window: ResolvedRange, filters: MetricsFilter[]): Pick<MetricsQuerySpec, 'timeRange' | 'filters'> {
  return { timeRange: window, filters: [...EXECUTIONS, ...filters] }
}

export function usageSpec(grouping: UsageGrouping, window: ResolvedRange, filters: MetricsFilter[] = []): MetricsQuerySpec {
  return {
    ...executions(window, filters),
    groupBy: [...GROUP_FIELDS[grouping]],
    aggregates: [
      { fn: 'count', as: 'calls' },
      { fn: 'sum', field: 'duration_ms', as: 'total_ms' },
      { fn: 'p50', field: 'duration_ms', as: 'typical_ms' },
      { fn: 'p95', field: 'duration_ms', as: 'slow_ms' },
    ],
    orderBy: [{ field: 'total_ms', dir: 'desc' }],
    limit: USAGE_LIMIT,
  }
}

export function failedUsageSpec(grouping: UsageGrouping, window: ResolvedRange, filters: MetricsFilter[] = []): MetricsQuerySpec {
  return {
    ...executions(window, [...filters, FAILED]),
    groupBy: [...GROUP_FIELDS[grouping]],
    aggregates: [{ fn: 'count', as: 'failed' }],
    limit: USAGE_LIMIT,
  }
}

export function durationCountSpec(window: ResolvedRange, filters: MetricsFilter[]): MetricsQuerySpec {
  return {
    ...executions(window, filters),
    groupBy: [{ field: 'duration_ms' }],
    aggregates: [{ fn: 'count', as: 'calls' }],
    orderBy: [{ field: 'calls', dir: 'desc' }],
    limit: DISTINCT_DURATION_LIMIT,
  }
}

export function callSpec(window: ResolvedRange, filters: MetricsFilter[], only: 'slowest' | 'failed', limit: number): MetricsQuerySpec {
  return {
    ...executions(window, only === 'failed' ? [...filters, FAILED] : filters),
    groupBy: [{ field: 'parent_span_id' }, { field: 'trace_id' }, { field: 'name' }, { field: 'duration_ms' }, { field: 'started_at' }],
    aggregates: [{ fn: 'count', as: 'calls' }],
    orderBy: [{ field: only === 'failed' ? 'started_at' : 'duration_ms', dir: 'desc' }],
    limit,
  }
}

export function callInputSpec(spanIds: string[], fields: Array<'command' | 'file_path' | 'input'>): MetricsQuerySpec {
  return {
    filters: [
      { field: 'kind', op: 'eq', value: 'tool_call' },
      { field: 'span_id', op: 'in', value: spanIds },
    ],
    groupBy: [{ field: 'span_id' }, ...fields.map((field) => ({ field }))],
    aggregates: [{ fn: 'count', as: 'calls' }],
    limit: spanIds.length,
  }
}

export function turnPromptSpec(traceIds: string[]): MetricsQuerySpec {
  return {
    filters: [
      { field: 'kind', op: 'eq', value: 'turn' },
      { field: 'trace_id', op: 'in', value: traceIds },
    ],
    groupBy: [{ field: 'trace_id' }, { field: 'prompt' }],
    aggregates: [{ fn: 'count', as: 'turns' }],
    limit: traceIds.length,
  }
}

function isCommandTool(tool: string): boolean {
  return agentActivityKind(tool) === 'run'
}

export function toolName(tool: string): string {
  if (isCommandTool(tool)) return 'Run command'
  if (tool === 'Agent' || tool === 'Task' || tool === 'spawnAgent') return 'Subagent'
  const label = integrationAgentToolLabel(tool) ?? mcpToolLabel(tool) ?? prettyToolName(tool)
  const words = label.replace(/^mcp__solus__|^solus\./, '').replace(/__/g, ' · ').replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function rowLabel(grouping: UsageGrouping, key: string, provider: string | null): string {
  if (grouping === 'tool') return toolName(key)
  if (grouping === 'model') return modelName(provider, key) ?? key
  return hostPathBaseName(key) || key
}

function rowKey(grouping: UsageGrouping, value: string, provider: string | null): string {
  return grouping === 'model' ? `${provider ?? ''}/${value}` : value
}

function rowFilters(grouping: UsageGrouping, value: string, provider: string | null): MetricsFilter[] {
  const filters: MetricsFilter[] = [{ field: KEY_COLUMN[grouping], op: 'eq', value }]
  if (grouping === 'model' && provider) filters.push({ field: 'provider', op: 'eq', value: provider })
  return filters
}

export function usageRows(grouping: UsageGrouping, usage: MetricsQueryResult, failures: MetricsQueryResult): UsageRow[] {
  const column = KEY_COLUMN[grouping]
  const failed = new Map(
    readRows(failures, ({ text, number }) => {
      const value = text(column)
      return value === null ? null : ([rowKey(grouping, value, text('provider')), number('failed')] as const)
    }),
  )
  const rows = readRows(usage, ({ text, number }): UsageRow | null => {
    const value = text(column)
    if (value === null) return null
    const provider = text('provider')
    const key = rowKey(grouping, value, provider)
    return {
      key,
      label: rowLabel(grouping, value, provider),
      maker: null,
      filters: rowFilters(grouping, value, provider),
      calls: number('calls'),
      failed: failed.get(key) ?? 0,
      typicalMs: number('typical_ms'),
      slowMs: number('slow_ms'),
      totalMs: number('total_ms'),
    }
  })
  const uses = new Map<string, number>()
  for (const row of rows) uses.set(row.label, (uses.get(row.label) ?? 0) + 1)
  return rows.map((row) => ((uses.get(row.label) ?? 0) > 1 ? { ...row, maker: grouping === 'project' ? parentFolder(row.key) : row.key } : row))
}

function parentFolder(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).at(-2) ?? path
}

export function sortUsage(rows: UsageRow[], key: UsageSortKey): UsageRow[] {
  return rows.toSorted((a, b) => b[key] - a[key] || b.totalMs - a.totalMs)
}

export function usageSubject(grouping: UsageGrouping, key: string): UsageSubject | null {
  if (grouping !== 'tool') return 'tool'
  if (isCommandTool(key)) return 'command'
  const activity = agentActivityKind(key)
  return activity === 'edit' || key === 'Read' ? 'file' : null
}

export function durationCounts(result: MetricsQueryResult): DurationCount[] {
  return readRows(result, ({ maybeNumber, number }) => {
    const ms = maybeNumber('duration_ms')
    return ms === null ? null : { ms, calls: number('calls') }
  })
}

export function toolCalls(result: MetricsQueryResult): ToolCall[] {
  return readRows(result, ({ text, number }) => {
    const spanId = text('parent_span_id')
    const traceId = text('trace_id')
    return spanId && traceId ? { spanId, traceId, tool: text('name') ?? '', durationMs: number('duration_ms') } : null
  })
}

export function callSubjects(result: MetricsQueryResult, subject: 'command' | 'file'): Map<string, string> {
  return new Map(
    readRows(result, ({ text }) => {
      const spanId = text('span_id')
      const value = text(subject === 'command' ? 'command' : 'file_path')
      if (!spanId || !value) return null
      return [spanId, subject === 'command' ? commandName(value) : hostPathBaseName(value) || value] as const
    }),
  )
}

export function partsOfCalls(calls: ToolCall[], subjects: Map<string, string>): UsagePart[] {
  const parts = new Map<string, UsagePart>()
  for (const call of calls) {
    const name = subjects.get(call.spanId)
    if (!name) continue
    const part = parts.get(name) ?? { name, isCode: true, calls: 0, totalMs: 0, latest: { traceId: call.traceId, spanId: call.spanId } }
    part.calls += 1
    part.totalMs += call.durationMs
    parts.set(name, part)
  }
  return [...parts.values()]
}

export function partsOfTools(rows: UsageRow[]): UsagePart[] {
  const parts = new Map<string, UsagePart>()
  for (const row of rows) {
    const part = parts.get(row.label) ?? { name: row.label, isCode: false, calls: 0, totalMs: 0, latest: null }
    part.calls += row.calls
    part.totalMs += row.totalMs
    parts.set(row.label, part)
  }
  return [...parts.values()]
}

function callText(tool: string, input: string): Pick<SlowCall, 'text' | 'isCode'> {
  const fields = parseToolInput(input)
  if (isCommandTool(tool) && fields?.command) return { text: singleLine(mainCommand(fields.command)), isCode: true }
  if (toolName(tool) === 'Subagent') return { text: `Subagent: ${subagentTitle(input)}`, isCode: false }
  const path = fields?.file_path
  return { text: path ? `${toolName(tool)}: ${hostPathBaseName(path) || path}` : toolName(tool), isCode: false }
}

export function slowCalls(calls: ToolCall[], inputs: MetricsQueryResult, prompts: MetricsQueryResult): SlowCall[] {
  const inputBySpan = new Map(readRows(inputs, ({ text }) => [text('span_id') ?? '', text('input') ?? ''] as const))
  const promptByTrace = new Map(readRows(prompts, ({ text }) => [text('trace_id') ?? '', text('prompt') ?? ''] as const))
  return calls.map((call) => ({
    ...call,
    ...callText(call.tool, inputBySpan.get(call.spanId) ?? ''),
    turnTitle: singleLine(promptByTrace.get(call.traceId)) || null,
  }))
}

const SHARE_PHRASES: Array<{ from: number; phrase: string }> = [
  { from: 0.95, phrase: 'Almost all' },
  { from: 0.82, phrase: 'Most' },
  { from: 0.7, phrase: 'Three quarters' },
  { from: 0.6, phrase: 'Two thirds' },
  { from: 0.45, phrase: 'Half' },
  { from: 0.3, phrase: 'A third' },
  { from: 0.2, phrase: 'A quarter' },
]

export function largestShare(rows: UsageRow[]): string | null {
  const total = rows.reduce((sum, row) => sum + row.totalMs, 0)
  if (total <= 0) return null
  const largest = partsOfTools(rows).reduce((a, b) => (b.totalMs > a.totalMs ? b : a))
  const phrase = SHARE_PHRASES.find((entry) => largest.totalMs / total >= entry.from)?.phrase
  if (!phrase) return null
  const subject = largest.name === 'Run command' ? 'commands' : largest.name === 'Subagent' ? 'subagents' : largest.name
  return `${phrase} of that time was ${subject}`
}
