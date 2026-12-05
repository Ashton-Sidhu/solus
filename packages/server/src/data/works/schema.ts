import { bigint, defineTable, integer, json, text } from '../../db/schema/define-table'


const ORGANIZATION = text({ notNull: true, default: 'local' })

export const works = defineTable('works', {
  id: text({ primaryKey: true }),
  title: text(),
  preview: text(),
  type: text(),
  session_id: text(),
  agent_provider: text(),
  cwd: text(),
  pinned: integer(),
  content: text(),
  created_at: bigint(),
  updated_at: bigint(),
  organization_id: ORGANIZATION,
  content_version: integer({ notNull: true, default: 1 }),
  content_hash: text({ notNull: true }),
  content_author: json(),
  previous_revision_id: integer(),
  location: json(),
  created_by: text({ notNull: true }),
  comment_position: integer({ notNull: true, default: 0 }),
}, {
  indexes: [
    { name: 'works_api_page', columns: ['organization_id', 'created_at', 'id'], descending: ['created_at', 'id'] },
    { name: 'works_api_type_page', columns: ['organization_id', 'type', 'created_at', 'id'], descending: ['created_at', 'id'] },
    { name: 'works_by_session', columns: ['session_id'], where: 'session_id IS NOT NULL' },
  ],
})

export const workRevisions = defineTable('work_revisions', {
  work_id: text({ notNull: true, references: { table: works, column: 'id', onDelete: 'cascade' } }),
  rev: integer({ notNull: true }),
  content: text(),
  updated_at: bigint(),
  organization_id: ORGANIZATION,
  source_content_version: integer(),
  author: json(),
  reason: text({ notNull: true, default: 'checkpoint' }),
  content_hash: text({ notNull: true }),
}, {
  primaryKey: ['work_id', 'rev'],
})

export const workReviewers = defineTable('work_reviewers', {
  work_id: text({ notNull: true, references: { table: works, column: 'id', onDelete: 'cascade' } }),
  reviewer_id: text({ notNull: true }),
  display_name: text({ notNull: true }),
  color_index: integer({ notNull: true, default: 0 }),
  requested_by: json(),
  requested_at: bigint(),
  request_message: text(),
  requested_rev: integer(),
  decision: text(),
  decision_summary: text(),
  decided_at: bigint(),
  decided_rev: integer(),
  decided_content_hash: text(),
  organization_id: ORGANIZATION,
}, {
  primaryKey: ['work_id', 'reviewer_id'],
  indexes: [
    { name: 'work_reviewers_reviewer', columns: ['reviewer_id', 'requested_at'], descending: ['requested_at'] },
  ],
})

export const workLiveDocs = defineTable('work_live_docs', {
  work_id: text({ primaryKey: true, references: { table: works, column: 'id', onDelete: 'cascade' } }),
  state: text({ notNull: true }),
  client_seqs: json(),
  last_author: json(),
  body_version: integer(),
  needs_projection: integer({ notNull: true, default: 0 }),
  updated_at: bigint({ notNull: true }),
  organization_id: ORGANIZATION,
})

export const workStorage = defineTable('work_storage', {
  work_id: text({ primaryKey: true }),
  organization_id: ORGANIZATION,
  provider: text({ notNull: true }),
  repository: text(),
  storage_scope: text(),
  commit_id: text(),
  generation: integer({ notNull: true, default: 0 }),
  archived_generation: integer({ notNull: true, default: 0 }),
  dirty_since: bigint(),
  due_at: bigint(),
  deleted: integer({ notNull: true, default: 0 }),
  error: text(),
  claim_id: text(),
  claim_until: bigint(),
  operation: json(),
}, { indexes: [{ name: 'work_storage_due', columns: ['provider', 'due_at'], where: 'due_at IS NOT NULL' }] })

export const workStorageBodies = defineTable('work_storage_bodies', {
  work_id: text({ notNull: true, references: { table: workStorage, column: 'work_id', onDelete: 'cascade' } }),
  content_hash: text({ notNull: true }),
  content: text(),
  commit_id: text(),
}, { primaryKey: ['work_id', 'content_hash'] })

export const WORK_TABLES = [works, workRevisions, workReviewers, workLiveDocs, workStorage, workStorageBodies]
