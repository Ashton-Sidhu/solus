import type { MetricsSessionSummary, MetricsTurnSummary } from '@solus/contracts/observability-types'
import { singleLine } from './format'
import type { TurnRow } from './turn-rows'
import { isFailedStatus } from './volume'







export function lastCompleteTurn(session: MetricsSessionSummary): MetricsTurnSummary | null {
  return session.turns.findLast((turn) => turn.status !== 'unknown') ?? session.turns.at(-1) ?? null
}

export function scrollListToRow(list: HTMLElement, row: HTMLElement): void {
  const view = list.getBoundingClientRect()
  const { top, bottom } = row.getBoundingClientRect()
  if (top < view.top) list.scrollTop -= view.top - top
  else if (bottom > view.bottom) list.scrollTop += bottom - view.bottom
}

export interface SessionTurnRow {
  traceId: string
  turnNumber: number
  startedAt: number
  durationMs: number | null
  status: string
  title: string
  isCurrent: boolean
  failed: boolean
  model: string | null
  origin: string | null
  tokens: number | null
  costUsd: number | null
  toolCallCount: number | null
}

export interface SessionSummaryView {
  rows: SessionTurnRow[]
  position: number
  turnCount: number
}

export function promptsByTrace(rows: TurnRow[]): Map<string, string> {
  const prompts = new Map<string, string>()
  for (const row of rows) {
    const prompt = singleLine(row.prompt)
    if (prompt) prompts.set(row.traceId, prompt)
  }
  return prompts
}

export function sessionSummaryView(
  session: MetricsSessionSummary,
  prompts: Map<string, string>,
  currentTraceId: string,
  sessionName: string | null,
): SessionSummaryView {
  const rows = session.turns.map((turn) => ({
    traceId: turn.traceId,
    turnNumber: turn.turnNumber,
    startedAt: turn.startedAt,
    durationMs: turn.durationMs,
    status: turn.status,
    title:
      prompts.get(turn.traceId) ||
      singleLine(turn.prompt) ||
      sessionName ||
      'No prompt text recorded',
    isCurrent: turn.traceId === currentTraceId,
    failed: isFailedStatus(turn.status),
    model: turn.model,
    origin: turn.origin,
    tokens:
      turn.inputTokens == null && turn.outputTokens == null
        ? null
        : (turn.inputTokens ?? 0) + (turn.outputTokens ?? 0),
    costUsd: turn.costUsd,
    toolCallCount: turn.toolCallCount,
  }))
  return {
    rows,
    position: rows.findIndex((row) => row.isCurrent) + 1,
    turnCount: session.turnCount,
  }
}
