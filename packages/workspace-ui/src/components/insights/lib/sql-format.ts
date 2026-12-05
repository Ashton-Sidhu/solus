import { formatDialect, sqlite } from 'sql-formatter'

export function formatGeneratedSql(sql: string): string {
  try {
    return formatDialect(sql, {
      dialect: sqlite,
      keywordCase: 'lower',
      tabWidth: 2,
    }).trim()
  } catch {
    return sql
  }
}
