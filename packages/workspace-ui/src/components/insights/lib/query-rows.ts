import type { MetricsQueryResult, MetricsValue } from '@solus/contracts/observability-types'
import { asFiniteNumber, asStringOrNull } from './result-columns'

export interface ResultCells {
  text: (column: string) => string | null
  number: (column: string) => number
  maybeNumber: (column: string) => number | null
}

export function readRows<Row>(result: MetricsQueryResult, read: (cells: ResultCells) => Row | null): Row[] {
  const index = new Map(result.columns.map((column, at) => [column.name, at]))
  const rows: Row[] = []
  for (const values of result.rows) {
    const cell = (column: string): MetricsValue | undefined => {
      const at = index.get(column)
      return at === undefined ? undefined : values[at]
    }
    const row = read({
      text: (column) => asStringOrNull(cell(column)),
      number: (column) => asFiniteNumber(cell(column)) ?? 0,
      maybeNumber: (column) => asFiniteNumber(cell(column)),
    })
    if (row !== null) rows.push(row)
  }
  return rows
}
