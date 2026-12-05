import type { MetricsQueryResult, MetricsResultColumn, MetricsSqlValidation, MetricsValue } from '@solus/contracts/observability-types'
import { declaredColumnType, registeredViewNames } from './field-registry'
import { getReadOnlyMetricsDb } from './metrics-db'





export const SQL_ROW_CAP = 10_000

const FORBIDDEN_TOKENS = new Set(['attach', 'pragma'])

interface SqlScan {
  error: string | null
  terminatorIndex: number | null
  tables: string[]
}

function scanSql(sql: string): SqlScan {
  let firstToken: string | null = null
  let terminatorIndex: number | null = null
  const tables: string[] = []
  let captureTable = false
  let index = 0

  const failed = (error: string): SqlScan => ({ error, terminatorIndex, tables })
  const contentAfterTerminator = (): SqlScan => failed('Only one SQL statement is allowed.')

  while (index < sql.length) {
    const char = sql[index]

    if (char === '-' && sql[index + 1] === '-') {
      const end = sql.indexOf('\n', index)
      index = end === -1 ? sql.length : end + 1
      continue
    }
    if (char === '/' && sql[index + 1] === '*') {
      const end = sql.indexOf('*/', index + 2)
      if (end === -1) return failed('Unterminated block comment.')
      index = end + 2
      continue
    }
    if (/\s/.test(char)) {
      index++
      continue
    }
    if (terminatorIndex !== null) return contentAfterTerminator()

    if (char === "'" || char === '"' || char === '`') {
      let end = index + 1
      while (end < sql.length) {
        if (sql[end] === char) {
          if (sql[end + 1] === char) { end += 2; continue }
          break
        }
        end++
      }
      if (end >= sql.length) return failed('Unterminated string literal.')
      captureTable = false
      index = end + 1
      continue
    }
    if (char === '[') {
      const end = sql.indexOf(']', index + 1)
      if (end === -1) return failed('Unterminated identifier.')
      captureTable = false
      index = end + 1
      continue
    }
    if (char === ';') {
      terminatorIndex = index
      index++
      continue
    }
    if (/[A-Za-z_]/.test(char)) {
      let end = index + 1
      while (end < sql.length && /[A-Za-z0-9_]/.test(sql[end])) end++
      const token = sql.slice(index, end).toLowerCase()
      if (firstToken === null) {
        firstToken = token
        if (token !== 'select' && token !== 'with') {
          return failed('Only SELECT and WITH statements are allowed.')
        }
      }
      if (FORBIDDEN_TOKENS.has(token)) {
        return failed(`${token.toUpperCase()} is not allowed.`)
      }
      if (captureTable) tables.push(token)
      captureTable = token === 'from' || token === 'join'
      index = end
      continue
    }
    captureTable = false
    index++
  }

  if (firstToken === null) return failed('Empty SQL statement.')
  return { error: null, terminatorIndex, tables }
}

export function sqlGuardError(sql: string): string | null {
  return scanSql(sql).error
}

export function declaredSourceView(sql: string): string | undefined {
  const scan = scanSql(sql)
  if (scan.error) return undefined
  const referenced = new Set(scan.tables)
  if (referenced.size !== 1) return undefined
  const [table] = referenced
  return registeredViewNames().has(table) ? table : undefined
}

interface PreparedColumns {
  columns?: () => Array<{ name?: string | null; column?: string | null }>
  columnNames?: string[]
}

function statementColumns(statement: PreparedColumns): string[] {
  const declared = statement.columns?.().map((column) => column.name ?? column.column ?? '')
  return declared ?? statement.columnNames ?? []
}

type SqliteCell = string | number | bigint | boolean | Uint8Array | null
type SqliteRow = Record<string, SqliteCell>

function cellValue(value: SqliteCell): MetricsValue {
  if (value === null || value === true || value === false) return value
  const tag = Object.prototype.toString.call(value)
  if (tag !== '[object String]' && tag !== '[object Number]') return String(value)
  return value as MetricsValue
}

function toResult(names: string[], rows: SqliteRow[], sourceView: string | undefined): MetricsQueryResult {
  const columns: MetricsResultColumn[] = names.map((name) => {
    const type = declaredColumnType(sourceView, name)
    return type === undefined ? { name } : { name, type }
  })
  const result: MetricsQueryResult = {
    columns,
    rows: rows.map((row) => names.map((name) => cellValue(row[name] ?? null))),
  }
  if (sourceView !== undefined) result.sourceView = sourceView
  return result
}

export function runCompiledSql(
  sql: string,
  params: Array<string | number>,
  sourceView?: string,
): MetricsQueryResult {
  const statement = getReadOnlyMetricsDb().prepare(sql)
  const rows = statement.all(...params) as SqliteRow[]
  return toResult(statementColumns(statement), rows, sourceView)
}

export function runGuardedSql(sql: string, rowCap = SQL_ROW_CAP): MetricsQueryResult {
  const scan = scanSql(sql)
  if (scan.error) throw new Error(scan.error)
  const body = scan.terminatorIndex === null
    ? sql
    : `${sql.slice(0, scan.terminatorIndex)} ${sql.slice(scan.terminatorIndex + 1)}`
  return runCompiledSql(`SELECT * FROM (\n${body}\n) LIMIT ${rowCap}`, [], declaredSourceView(sql))
}

interface SqliteErrorOffset {
  sqliteErrorOffset?: number
  offset?: number
}

function errorOffset(cause: unknown): number | undefined {
  const candidate = cause as SqliteErrorOffset
  const offset = candidate.sqliteErrorOffset ?? candidate.offset
  return offset !== undefined && Number.isInteger(offset) && offset >= 0 ? offset : undefined
}

export function validateMetricsSql(sql: string): MetricsSqlValidation {
  const guardViolation = sqlGuardError(sql)
  if (guardViolation) return { ok: false, error: guardViolation, guardViolation: true }
  try {
    const statement = getReadOnlyMetricsDb().prepare(sql)
    return { ok: true, columns: statementColumns(statement) }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      offset: errorOffset(error),
    }
  }
}
