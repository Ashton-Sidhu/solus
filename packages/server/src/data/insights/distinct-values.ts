import type { InsightFilter } from './visibility'

const DISTINCT_COLUMNS = {
  tool: { expression: 'name', where: "kind = 'tool_call'" },
  model: { expression: 'model', where: "kind = 'turn' AND model IS NOT NULL" },
  provider: { expression: 'provider', where: "kind = 'turn' AND provider IS NOT NULL" },
  status: { expression: 'status', where: '1 = 1' },
  service: { expression: 'service', where: '1 = 1' },
  kind: { expression: 'kind', where: '1 = 1' },
  origin: { expression: 'origin', where: "kind = 'turn' AND origin IS NOT NULL" },
  user_email: { expression: 'user_email', where: "kind = 'turn' AND user_email IS NOT NULL" },
  organization_id: { expression: 'organization_id', where: "kind = 'turn' AND organization_id IS NOT NULL" },
} as const

export function distinctValuesSql(column: string, visible: InsightFilter): InsightFilter | undefined {
  if (!Object.hasOwn(DISTINCT_COLUMNS, column)) return undefined
  const { expression, where } = DISTINCT_COLUMNS[column as keyof typeof DISTINCT_COLUMNS]
  return {
    sql: `SELECT DISTINCT ${expression} AS value FROM spans WHERE ${where} AND (${visible.sql}) ORDER BY ${expression} LIMIT 200`,
    params: visible.params,
  }
}
