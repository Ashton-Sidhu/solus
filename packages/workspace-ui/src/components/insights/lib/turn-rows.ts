import type { MetricsQueryResult, MetricsValue } from '@solus/contracts/observability-types'
import { asFiniteNumber } from './result-columns'
import { modelName } from './provider'
import { shortId } from './format'






const REQUIRED_TURN_COLUMNS = ['trace_id', 'started_at'] as const

export interface TurnRow {
  traceId: string
  sessionId: string | null
  startedAt: number
  durationMs: number | null
  status: string
  model: string | null
  provider: string | null
  origin: string | null
  promptSource: string | null
  prompt: string
  taskTitle: string | null
  costUsd: number | null
  inputTokens: number | null
  outputTokens: number | null
  toolCallCount: number | null
  hostId: string | null
  hostname: string | null
  userEmail: string | null
}

function asString(value: MetricsValue | undefined): string | null {
  return value === null || value === undefined ? null : String(value)
}

export function isTurnResult(result: MetricsQueryResult | null): boolean {
  if (!result) return false
  const names = new Set(result.columns.map((column) => column.name))
  const hasColumns = REQUIRED_TURN_COLUMNS.every((column) => names.has(column))
  if (result.sourceView !== undefined) return result.sourceView === 'turns' && hasColumns
  return hasColumns
}

export function toTurnRows(result: MetricsQueryResult | null): TurnRow[] {
  if (!isTurnResult(result) || !result) return []
  const index = new Map(result.columns.map((column, at) => [column.name, at]))
  const cell = (row: MetricsValue[], column: string): MetricsValue | undefined => {
    const at = index.get(column)
    return at === undefined ? undefined : row[at]
  }
  const rows: TurnRow[] = []
  for (const row of result.rows) {
    const traceId = asString(cell(row, 'trace_id'))
    const startedAt = asFiniteNumber(cell(row, 'started_at'))
    if (!traceId || startedAt == null) continue
    rows.push({
      traceId,
      startedAt,
      sessionId: asString(cell(row, 'session_id')),
      durationMs: asFiniteNumber(cell(row, 'duration_ms')),
      status: asString(cell(row, 'status')) ?? 'unknown',
      model: asString(cell(row, 'model')),
      provider: asString(cell(row, 'provider')),
      origin: asString(cell(row, 'origin')),
      promptSource: asString(cell(row, 'prompt_source')),
      prompt: asString(cell(row, 'prompt')) ?? '',
      taskTitle: asString(cell(row, 'issue')),
      costUsd: asFiniteNumber(cell(row, 'cost_usd')),
      inputTokens: asFiniteNumber(cell(row, 'input_tokens')),
      outputTokens: asFiniteNumber(cell(row, 'output_tokens')),
      toolCallCount: asFiniteNumber(cell(row, 'tool_call_count')),
      hostId: asString(cell(row, 'host_id')),
      hostname: asString(cell(row, 'hostname')),
      userEmail: asString(cell(row, 'user_email')),
    })
  }
  return rows
}

export function tokenTotal(row: Pick<TurnRow, 'inputTokens' | 'outputTokens'>): number | null {
  return row.inputTokens == null && row.outputTokens == null ? null : (row.inputTokens ?? 0) + (row.outputTokens ?? 0)
}

export function isRunningTurn(row: Pick<TurnRow, 'status' | 'durationMs'>): boolean {
  return row.status === 'unknown' && row.durationMs == null
}

export function isFailedStatus(status: string | null): boolean {
  return status === 'error' || status === 'interrupted'
}

export interface SessionCellLabel {
  text: string
  isId: boolean
}

export function sessionCellLabel(
  row: Pick<TurnRow, 'sessionId' | 'taskTitle'>,
  sessionName: string | null,
): SessionCellLabel {
  if (row.taskTitle) return { text: row.taskTitle, isId: false }
  if (sessionName) return { text: sessionName, isId: false }
  return row.sessionId ? { text: shortId(row.sessionId), isId: true } : { text: '—', isId: false }
}

export type TurnStatusFilter = 'ok' | 'error' | 'interrupted'

export interface TurnStatusCounts {
  ok: number
  error: number
  interrupted: number
}

export function withStatus(rows: TurnRow[], status: TurnStatusFilter | null): TurnRow[] {
  if (!status) return rows
  return rows.filter((row) => row.status === status)
}

export function searchTurns(rows: TurnRow[], query: string): TurnRow[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return rows
  return rows.filter((row) =>
    [row.prompt, row.sessionId, row.model, row.provider, row.taskTitle, modelName(row.provider, row.model)].some(
      (field) => field?.toLowerCase().includes(needle),
    ),
  )
}

export function countByStatus(rows: TurnRow[]): TurnStatusCounts {
  const counts: TurnStatusCounts = { ok: 0, error: 0, interrupted: 0 }
  for (const row of rows) {
    if (row.status === 'ok') counts.ok += 1
    else if (row.status === 'error') counts.error += 1
    else if (row.status === 'interrupted') counts.interrupted += 1
  }
  return counts
}

export type TurnSortKey = 'startedAt' | 'durationMs' | 'costUsd' | 'tokens' | 'model' | 'sessionId' | 'prompt' | 'host' | 'user'

export interface TurnSort {
  key: TurnSortKey
  dir: 'asc' | 'desc'
}

function sortValue(row: TurnRow, key: TurnSortKey): string | number {
  switch (key) {
    case 'startedAt':
      return row.startedAt
    case 'durationMs':
      return row.durationMs ?? -1
    case 'costUsd':
      return row.costUsd ?? -1
    case 'tokens':
      return (row.inputTokens ?? 0) + (row.outputTokens ?? 0)
    case 'model':
      return row.model ?? ''
    case 'sessionId':
      return row.sessionId ?? ''
    case 'prompt':
      return row.prompt
    case 'host':
      return row.hostname ?? ''
    case 'user':
      return row.userEmail ?? ''
  }
}

export function sortTurns(rows: TurnRow[], sort: TurnSort): TurnRow[] {
  const direction = sort.dir === 'asc' ? 1 : -1
  return rows.slice().sort((a, b) => {
    const left = sortValue(a, sort.key)
    const right = sortValue(b, sort.key)
    if (left === right) return 0
    return (left > right ? 1 : -1) * direction
  })
}

export interface SessionGroup {
  sessionId: string
  turns: TurnRow[]
  totalDurationMs: number
  totalCostUsd: number | null
  firstPrompt: string
  taskTitle: string | null
}

export function groupBySession(rows: TurnRow[]): SessionGroup[] {
  const groups = new Map<string, SessionGroup>()
  for (const row of rows) {
    const sessionId = row.sessionId ?? 'unassigned'
    let group = groups.get(sessionId)
    if (!group) {
      group = {
        sessionId,
        turns: [],
        totalDurationMs: 0,
        totalCostUsd: null,
        firstPrompt: '',
        taskTitle: null,
      }
      groups.set(sessionId, group)
    }
    group.turns.push(row)
    if (row.taskTitle && !group.taskTitle) group.taskTitle = row.taskTitle
    group.totalDurationMs += row.durationMs ?? 0
    if (row.costUsd != null) group.totalCostUsd = (group.totalCostUsd ?? 0) + row.costUsd
  }
  for (const group of groups.values()) {
    const first = group.turns.reduce((earliest, row) =>
      row.startedAt < earliest.startedAt ? row : earliest,
    )
    group.firstPrompt = first.prompt
  }
  return [...groups.values()]
}

export function p95Duration(rows: TurnRow[]): number | null {
  const durations = rows
    .map((row) => row.durationMs)
    .filter((value): value is number => value != null)
    .sort((a, b) => a - b)
  if (durations.length < 4) return null
  return durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))]
}
