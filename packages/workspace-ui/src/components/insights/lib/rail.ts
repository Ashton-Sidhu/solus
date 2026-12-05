import { formatClock, formatCost, formatDuration, singleLine } from './format'
import { modelName, providerMark, type ProviderMarkId } from './provider'
import { asStringOrNull } from './result-columns'
import type { EventColumn, EventRow } from './result-shape'
import type { TurnRow } from './turn-rows'

export interface RailItem {
  key: string
  traceId: string
  sessionId: string | null
  spanId: string | null
  title: string
  status: string
  mark: ProviderMarkId
  modelLabel: string | null
  timeLabel: string
  durationLabel: string
  costLabel: string | null
}

export function railItemsFromTurns(rows: TurnRow[]): RailItem[] {
  return rows.map((row) => ({
    key: row.traceId,
    traceId: row.traceId,
    sessionId: row.sessionId,
    spanId: null,
    title: singleLine(row.prompt) || '—',
    status: row.status,
    mark: providerMark(row.provider),
    modelLabel: modelName(row.provider, row.model),
    timeLabel: formatClock(row.startedAt),
    durationLabel: formatDuration(row.durationMs),
    costLabel: row.costUsd == null ? null : formatCost(row.costUsd),
  }))
}

function eventTitle(columns: EventColumn[], row: EventRow, fallback: string): string {
  for (const [index, column] of columns.entries()) {
    if (column.format !== 'raw' || column.numeric) continue
    const value = row.cells[index]
    const text = asStringOrNull(value)
    if (text) return singleLine(text)
  }
  return fallback
}

export function railItemsFromEvents(
  columns: EventColumn[],
  rows: EventRow[],
  kind: string,
): RailItem[] {
  const fallback = kind || 'event'
  return rows.flatMap((row, index) =>
    row.traceId
      ? [
          {
            key: `${row.traceId}/${row.spanId ?? index}`,
            traceId: row.traceId,
            sessionId: null,
            spanId: row.spanId,
            title: eventTitle(columns, row, fallback),
            status: row.status ?? 'ok',
            mark: null,
            modelLabel: null,
            timeLabel: formatClock(row.startedAt),
            durationLabel: formatDuration(row.durationMs),
            costLabel: null,
          },
        ]
      : [],
  )
}

export function railIndexOf(
  items: RailItem[],
  traceId: string | null,
  spanId: string | null,
): number {
  if (!traceId) return -1
  return items.findIndex(
    (item) =>
      item.traceId === traceId &&
      (item.spanId === null || spanId === null || item.spanId === spanId),
  )
}
