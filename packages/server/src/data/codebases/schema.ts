import { bigint, defineTable, json, text } from '../../db/schema/define-table'

export const codebases = defineTable('codebases', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true, default: 'local' }),
  created_by: text({ notNull: true }),
  name: text({ notNull: true }),
  roots: json({ notNull: true, default: '[]' }),
  updated_at: bigint({ notNull: true }),
  deleted_at: bigint(),
  badge: json(),
  project: json(),
})

export const CODEBASE_TABLES = [codebases]
