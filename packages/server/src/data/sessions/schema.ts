import { bigint, defineTable, integer, json, text } from '../../db/schema/define-table'

export const session = defineTable('session_records', {
  session_id: text({ primaryKey: true }),
  organization_id: text({ notNull: true, default: 'local' }),
  created_by: text({ notNull: true }),
  publication: text({ notNull: true, default: 'local' }),
  admitted_host_id: text(),
  admitted_at: bigint(),
  started_at: bigint(),
  provider: text(),
  project_path: text(),
  project_remote: text(),
  runner_host_id: text(),
  title: text(),
  custom_title: text(),
  status: text({ notNull: true, default: 'idle' }),
  model: text(),
  reasoning_effort: text(),
  parent_session_id: text(),
  root_session_id: text(),
  created_at: bigint({ notNull: true }),
  last_activity_at: bigint({ notNull: true, default: 0 }),
  size: integer({ notNull: true, default: 0 }),
  cwd: text(),
  slug: text(),
  is_worktree: integer({ notNull: true, default: 0 }),
  branch: text(),
  project_root: text(),
  delegation_exchange_id: text(),
  delegation_depth: integer(),
  delegation_created_at: bigint(),
  place: text(),
  started_by: text(),
  settled_at: bigint(),
  auto_settle_disabled_at: bigint(),
  settled_by: text(),
  active_since: bigint(),
  execution_preferences: json(),
  codebase_id: text(),
  attached_folders: json({ notNull: true, default: '[]' }),
  checkout_moved: integer({ notNull: true, default: 0 }),
  pending_checkout_move: json(),
}, {
  indexes: [
    { name: 'session_api_page', columns: ['organization_id', 'created_at', 'session_id'], descending: ['created_at', 'session_id'] },
    { name: 'session_api_provider_page', columns: ['organization_id', 'provider', 'created_at', 'session_id'], descending: ['created_at', 'session_id'] },
    { name: 'session_api_activity_page', columns: ['organization_id', 'last_activity_at', 'session_id'], descending: ['last_activity_at', 'session_id'] },
    { name: 'session_by_activity', columns: ['last_activity_at', 'session_id'], descending: ['last_activity_at', 'session_id'] },
    { name: 'session_by_parent', columns: ['parent_session_id', 'created_at', 'session_id'], descending: ['created_at', 'session_id'] },
    { name: 'session_by_parent_activity', columns: ['parent_session_id', 'last_activity_at', 'session_id'], descending: ['last_activity_at', 'session_id'] },
    { name: 'session_by_project_path', columns: ['project_path', 'last_activity_at'] },
    { name: 'session_by_place', columns: ['place', 'last_activity_at'] },
  ],
})

export const sessionRepositories = defineTable('session_repositories', {
  cloud_scope: text({ notNull: true }),
  session_id: text({ notNull: true }),
  owner_user_id: text({ notNull: true }),
  repository: text({ notNull: true }),
  storage_scope: text({ notNull: true }),
  head: text(),
  synced_turn: integer({ notNull: true, default: 0 }),
  last_run_host_id: text(),
  running_host_id: text(),
  title: text(),
  provider: text(),
  model: text(),
  repository_key: text(),
  branch: text(),
  last_activity_at: bigint({ notNull: true, default: 0 }),
  parent_session_id: text(),
}, { primaryKey: ['cloud_scope', 'session_id'], indexes: [{ name: 'session_repositories_owner', columns: ['owner_user_id', 'last_activity_at'], descending: ['last_activity_at'] }] })

export const sessionDigests = defineTable('session_digests', {
  session_id: text({ primaryKey: true }),
  organization_id: text({ notNull: true, default: 'local' }),
  digest: json({ notNull: true }),
  updated_at: bigint({ notNull: true }),
})

export const sessionExecutions = defineTable('session_executions', {
  session_id: text({ notNull: true }),
  tool_id: text({ notNull: true }),
  organization_id: text({ notNull: true }),
  revision: integer({ notNull: true }),
  execution: json({ notNull: true }),
}, { primaryKey: ['session_id', 'tool_id'] })




export const sessionArtifactCopies = defineTable('session_artifact_copies', {
  session_id: text({ primaryKey: true }),
  organization_id: text({ notNull: true, default: 'local' }),
  artifacts: json({ notNull: true }),
  updated_at: bigint({ notNull: true }),
})

export const SESSION_TABLES = [session, sessionRepositories, sessionDigests, sessionArtifactCopies, sessionExecutions]
