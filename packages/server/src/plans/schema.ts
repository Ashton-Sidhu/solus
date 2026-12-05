import { bigint, defineTable, integer, text } from '../db/schema/define-table'


const ORGANIZATION = text({ notNull: true, default: 'local' })

export const planAnnotations = defineTable('plan_annotations', {
  session_id: text({ notNull: true }),
  plan_tool_use_id: text({ notNull: true }),
  status: text(),
  title: text(),
  bookmarked_at: bigint(),
  project_path: text(),
  cwd: text(),
  updated_at: bigint(),
  organization_id: ORGANIZATION,
  comment_position: integer({ notNull: true, default: 0 }),
}, {
  primaryKey: ['session_id', 'plan_tool_use_id'],
})

export const indexedPlans = defineTable('indexed_plans', {
  provider: text({ notNull: true }),
  session_id: text({ notNull: true }),
  thread_id: text({ notNull: true, default: '' }),
  plan_tool_use_id: text({ notNull: true }),
  project_path: text({ notNull: true }),
  cwd: text({ notNull: true }),
  project_root: text({ notNull: true }),
  timestamp: bigint({ notNull: true }),
  title: text({ notNull: true }),
  excerpt: text({ notNull: true }),
  plan_file_path: text(),
  content: text({ notNull: true }),
  derived_status: text({ notNull: true }),
  session_available: integer({ notNull: true, default: 1 }),
  organization_id: ORGANIZATION,
}, {
  primaryKey: ['provider', 'session_id', 'plan_tool_use_id'],
  indexes: [
    { name: 'indexed_plans_by_project', columns: ['provider', 'project_root', 'timestamp'], descending: ['timestamp'] },
    { name: 'indexed_plans_by_session', columns: ['session_id'] },
    { name: 'indexed_plans_by_thread', columns: ['provider', 'thread_id'] },
  ],
})

export const planIndexProviders = defineTable('plan_index_providers', {
  provider: text({ primaryKey: true }),
  completed_at: bigint({ notNull: true }),
  organization_id: ORGANIZATION,
})

export const PLAN_TABLES = [planAnnotations, indexedPlans, planIndexProviders]
