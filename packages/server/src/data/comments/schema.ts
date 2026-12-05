import { bigint, defineTable, integer, json, text } from '../../db/schema/define-table'


const ORGANIZATION = text({ notNull: true, default: 'local' })

export const commentThreads = defineTable('comment_threads', {
  organization_id: ORGANIZATION,
  subject_kind: text({ notNull: true }),
  subject_id: text({ notNull: true }),
  subject_part: text({ notNull: true, default: '' }),
  thread_id: text({ notNull: true }),
  body: text({ notNull: true }),
  created_by: text({ notNull: true }),
  author: json({ notNull: true }),
  source: text({ notNull: true, default: 'local' }),
  origin_session_id: text(),
  created_at: bigint({ notNull: true }),
  updated_at: bigint({ notNull: true }),
  position: integer({ notNull: true }),
  version: integer({ notNull: true, default: 1 }),
  delivery_state: text({ notNull: true, default: 'private' }),
  external_scope: text(),
  external_id: text(),
  review: json({ notNull: true, default: '{}' }),
}, {
  primaryKey: ['organization_id', 'subject_kind', 'subject_id', 'subject_part', 'thread_id'],
  indexes: [
    { name: 'comment_threads_position', columns: ['organization_id', 'subject_kind', 'subject_id', 'subject_part', 'position', 'thread_id'] },
    { name: 'comment_threads_issue_order', columns: ['organization_id', 'subject_kind', 'subject_id', 'subject_part', 'created_at', 'thread_id'], where: "subject_kind = 'issue'" },
    { name: 'comment_threads_pending', columns: ['organization_id', 'subject_kind', 'subject_id', 'subject_part', 'created_at', 'thread_id'], where: "delivery_state = 'pending'" },
    { name: 'comment_threads_external', columns: ['organization_id', 'subject_kind', 'subject_id', 'subject_part', 'external_scope', 'external_id'], unique: true, where: 'external_id IS NOT NULL' },
  ],
})

export const COMMENT_TABLES = [commentThreads]
