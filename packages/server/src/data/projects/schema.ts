import { bigint, defineTable, json, text } from '../../db/schema/define-table'

export const projectRecords = defineTable('codebases', {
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

export const projectCheckouts = defineTable('codebase_checkouts', {
  codebase_id: text({ notNull: true }),
  host_id: text({ notNull: true }),
  path: text({ notNull: true }),
  name: text({ notNull: true }),
  repository_key: text({ notNull: true }),
}, { primaryKey: ['codebase_id', 'host_id', 'path'] })

export const PROJECT_TABLES = [projectRecords, projectCheckouts]
