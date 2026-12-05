import { bigint, defineTable, integer, json, text } from '../../db/schema/define-table'


export const issues = defineTable('issues', {
  id: text({ primaryKey: true }),
  provider: text({ notNull: true }),
  kind: text({ notNull: true }),
  reference: text(),
  url: text(),
  title: text({ notNull: true }),
  body: text({ notNull: true, default: '' }),
  state_name: text({ notNull: true }),
  state_category: text({ notNull: true }),
  state_id: text(),
  category: text({ notNull: true }),
  assignees: json({ notNull: true, default: '[]' }),
  author: json(),
  comment_count: integer(),
  labels: json({ notNull: true, default: '[]' }),
  priority: text(),
  due_date: text(),
  epic: json(),
  writable_fields: json({ notNull: true, default: '[]' }),
  home: json({ notNull: true }),
  created_at: bigint(),
  updated_at: bigint({ notNull: true }),
  fetched_at: bigint({ notNull: true }),
  detail_fetched_at: bigint(),
  comment_position: integer({ notNull: true, default: 0 }),
})

export const issueSources = defineTable('issue_sources', {
  source_key: text({ primaryKey: true }),
  source: json({ notNull: true }),
  label: text({ notNull: true }),
  columns: json({ notNull: true, default: '[]' }),
  write_state: json(),
  fetched_at: bigint(),
  truncated: integer({ notNull: true, default: 0 }),
  next_cursor: text(),
})

export const issueSourceItems = defineTable('issue_source_items', {
  source_key: text({ notNull: true }),
  issue_id: text({ notNull: true }),
  column_id: text(),
  item_id: text(),
  position: integer({ notNull: true, default: 0 }),
}, {
  primaryKey: ['source_key', 'issue_id'],
  indexes: [
    { name: 'issue_source_items_issue', columns: ['issue_id'] },
  ],
})

export const issueSourceAccess = defineTable('issue_source_access', {
  user_id: text({ notNull: true }),
  source_key: text({ notNull: true }),
  checked_at: bigint(),
  health: text({ notNull: true, default: 'ok' }),
  message: text(),
}, {
  primaryKey: ['user_id', 'source_key'],
})


export const ISSUE_TABLES = [
  issues,
  issueSources,
  issueSourceItems,
  issueSourceAccess,
]
