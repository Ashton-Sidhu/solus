import type { MetricsQueryResult, MetricsResultColumn, MetricsValue } from '@solus/contracts/observability-types'







export const TIME_BUCKET_COLUMNS = new Set([
  'bucket', 'day', 'date', 'hour', 'minute', 'week', 'month',
])

const NEVER_DIMENSION_COLUMNS = new Set(['status', 'attrs'])



function cellTag(value: MetricsValue | undefined): string {
  return Object.prototype.toString.call(value)
}

export function asFiniteNumber(value: MetricsValue | undefined): number | null {
  return cellTag(value) === '[object Number]' && Number.isFinite(value) ? Number(value) : null
}

export function asStringOrNull(value: MetricsValue | undefined): string | null {
  return cellTag(value) === '[object String]' && value ? String(value) : null
}

export function isNumberCell(value: MetricsValue | undefined): boolean {
  return cellTag(value) === '[object Number]'
}

export function displayCell(value: MetricsValue): string {
  if (value == null) return '—'
  const numeric = asFiniteNumber(value)
  if (numeric !== null) return Number.isInteger(numeric) ? String(numeric) : numeric.toFixed(3)
  return String(value)
}

export function isTextCell(value: MetricsValue | undefined): boolean {
  return asStringOrNull(value) !== null
}

export function columnIndex(result: MetricsQueryResult, name: string): number {
  return result.columns.findIndex((column) => column.name === name)
}

function isDeclaredNumeric(column: MetricsResultColumn): boolean {
  return column.type === 'number' || column.type === 'duration'
}

export function numericColumns(result: MetricsQueryResult): boolean[] {
  return result.columns.map((column, index) => {
    if (column.type !== undefined) return isDeclaredNumeric(column)
    return result.rows.some((row) => row[index] != null)
      && result.rows.every((row) => row[index] == null || isNumberCell(row[index]))
  })
}

export function measureColumns(
  result: MetricsQueryResult,
  numeric: boolean[],
  taken: Set<number>,
): number[] {
  return result.columns
    .map((column, index) => ({ name: column.name, index }))
    .filter(({ name, index }) =>
      !taken.has(index)
      && numeric[index]
      && !name.endsWith('_id')
      && name !== 'started_at'
      && name !== 'ended_at'
      && !TIME_BUCKET_COLUMNS.has(name))
    .map(({ index }) => index)
}

export function dimensionColumns(
  result: MetricsQueryResult,
  numeric: boolean[],
  taken: Set<number>,
): number[] {
  return result.columns
    .map((column, index) => ({ name: column.name, index }))
    .filter(({ name, index }) =>
      !taken.has(index)
      && !numeric[index]
      && !name.endsWith('_id')
      && !NEVER_DIMENSION_COLUMNS.has(name)
      && !TIME_BUCKET_COLUMNS.has(name)
      && result.rows.some((row) => isTextCell(row[index])))
    .map(({ index }) => index)
}

export function composeLabel(row: MetricsValue[], indexes: number[]): string {
  return indexes.map((index) => String(row[index] ?? '—')).join(' · ')
}

export function measureFormat(name: string): 'duration' | 'number' {
  return name.endsWith('_ms') ? 'duration' : 'number'
}

const BUCKET_LABEL = /^(\d{4})-(\d{2})(?:-(\d{2}))?(?:[T ](\d{2}):(\d{2}))?$/

export function parseBucketLabel(value: MetricsValue | undefined): number | null {
  const label = asStringOrNull(value)
  if (label === null) return null
  const parts = BUCKET_LABEL.exec(label)
  if (!parts) return null
  const [, year, month, day, hour, minute] = parts
  const at = {
    year: Number(year),
    month: Number(month),
    day: day === undefined ? 1 : Number(day),
    hour: hour === undefined ? 0 : Number(hour),
    minute: minute === undefined ? 0 : Number(minute),
  }
  if (at.month < 1 || at.month > 12 || at.day < 1 || at.day > 31) return null
  if (at.hour > 23 || at.minute > 59) return null
  const epoch = new Date(at.year, at.month - 1, at.day, at.hour, at.minute).getTime()
  return Number.isFinite(epoch) ? epoch : null
}
