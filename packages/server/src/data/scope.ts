import { sql, type SQL } from 'drizzle-orm'
import { isAnyOrganization, type RecordScope } from '../admission/principal'

export function scopeClause(scope: RecordScope, column: SQL = sql`organization_id`): SQL {
  return isAnyOrganization(scope) ? sql`1 = 1` : sql`${column} = ${scope}`
}
