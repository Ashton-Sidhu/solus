import { bigint, defineTable, integer, json, text } from '../../db/schema/define-table'

export const resourceLinks = defineTable('resource_links', {
  organization_id: text({ notNull: true, default: 'local' }),
  source_kind: text({ notNull: true }),
  source_id: text({ notNull: true }),
  target_kind: text({ notNull: true }),
  target_scope: text({ notNull: true, default: '' }),
  target_key: text({ notNull: true }),
  relation: text({ notNull: true }),
  title: text({ notNull: true, default: '' }),
  url: text(),
  source: text({ notNull: true, default: 'manual' }),
  status: text({ notNull: true, default: 'active' }),
  pinned: integer({ notNull: true, default: 0 }),
  owner_session_id: text(),
  origin_session_id: text(),
  authority_key: text(),
  repository: text(),
  number: integer(),
  keeps_session: integer({ notNull: true, default: 0 }),
  watch_id: text(),
  watch_started_at: bigint(),
  watch_user_id: text(),
  watch_state: text(),
  author: json(),
  created_by: text({ notNull: true }),
  created_at: bigint({ notNull: true }),
}, {
  indexes: [
    { name: 'resource_links_edge', columns: ['organization_id', 'source_kind', 'source_id', 'target_kind', 'target_scope', 'target_key'], unique: true },
    { name: 'resource_links_by_source', columns: ['source_kind', 'source_id', 'target_kind'] },
    { name: 'resource_links_by_target', columns: ['target_kind', 'target_key', 'target_scope'] },
    { name: 'resource_links_open_session', columns: ['source_id', 'organization_id'], where: 'keeps_session = 1' },
    { name: 'resource_links_watch', columns: ['watch_id'], unique: true, where: 'watch_id IS NOT NULL' },
    { name: 'resource_links_by_pull_request', columns: ['repository', 'number'], where: 'repository IS NOT NULL' },
  ],
})

export const pullRequestObservations = defineTable('pull_request_observations', {
  organization_id: text({ notNull: true, default: 'local' }),
  authority_key: text({ notNull: true }),
  repository: text({ notNull: true }),
  number: integer({ notNull: true }),
  state: text({ notNull: true }),
  draft: integer(),
  title: text({ notNull: true, default: '' }),
  updated_at: text(),
  observed_at: bigint({ notNull: true }),
}, {
  primaryKey: ['organization_id', 'authority_key', 'repository', 'number'],
})

export const LINK_TABLES = [resourceLinks, pullRequestObservations]
