import type { SQLInputValue } from 'node:sqlite'
import type { SQL } from 'drizzle-orm'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import type { ZodType } from 'zod'
import { getDb } from '.'


const dialect = new SQLiteSyncDialect()

export function sqliteQuery(query: SQL): { text: string; params: SQLInputValue[] } {
  const { sql: text, params } = dialect.sqlToQuery(query)
  return { text, params: params as SQLInputValue[] }
}

function prepared(query: SQL) {
  const { text, params } = sqliteQuery(query)
  return { statement: getDb().prepare(text), params }
}

export function runSql(query: SQL): number {
  const { statement, params } = prepared(query)
  return Number(statement.run(...params).changes)
}

export function rows<T>(query: SQL, schema: ZodType<T>): T[] {
  const { statement, params } = prepared(query)
  return statement.all(...params).map((found) => schema.parse(found))
}

export function firstRow<T>(query: SQL, schema: ZodType<T>): T | null {
  const { statement, params } = prepared(query)
  const found = statement.get(...params)
  return found ? schema.parse(found) : null
}
