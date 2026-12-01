import { bigint, defineTable, integer, json, text } from '../db/schema/define-table'

/**
 * The plans domain's tables, declared once for both engines
 * (docs/plans/cloud-service-model.md). `plan_annotations` is the review state
 * a person owns: its status, bookmark, and mirror link; its comment threads
 * are `comment_threads` rows keyed by this durable identity (plans/029 §5.2).
 * `indexed_plans` is the query model the provider transcript readers keep in
 * step, and `plan_index_providers` records which providers have been indexed
 * in full. A plan is named by its session and its tool use; the thread only
 * says which transcript holds it.
 */

const ORGANIZATION = text({ notNull: true, default: 'local' })

export const planAnnotations = defineTable('plan_annotations', {
  session_id: text({ notNull: true }),
  plan_tool_use_id: text({ notNull: true }),
  status: text(),
  title: text(),
  /** When the person bookmarked the plan; null when it is not bookmarked. */
  bookmarked_at: bigint(),
  project_path: text(),
  cwd: text(),
  updated_at: bigint(),
  mirrored_doc: json(),
  organization_id: ORGANIZATION,
  /** The position the plan's next comment thread takes (`comment_threads.position`), advanced in the inserting transaction. */
  comment_position: integer({ notNull: true, default: 0 }),
}, {
  primaryKey: ['session_id', 'plan_tool_use_id'],
})

export const indexedPlans = defineTable('indexed_plans', {
  provider: text({ notNull: true }),
  /** The session the plan belongs to (docs/plans/session-identity.md). */
  session_id: text({ notNull: true }),
  /** The provider thread whose transcript holds the plan: where the index reads it, not who owns it. */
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
