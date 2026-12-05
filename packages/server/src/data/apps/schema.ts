import { bigint, boolean, defineTable, integer, json, text } from '../../db/schema/define-table'

export const apps = defineTable('apps', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true, default: 'local' }),
  created_by: text({ notNull: true }),
  slug: text({ notNull: true }),
  name: text({ notNull: true }),
  description: text({ notNull: true, default: '' }),
  custom_name: text(),
  custom_description: text(),
  color_hue: integer(),
  active_version: integer(),
  stopped: boolean({ notNull: true, default: false }),
  agent_access: boolean({ notNull: true, default: true }),
  operation_agent_settings: json({ notNull: true, default: '{}' }),
  repository: text({ notNull: true }),
  latest_revision: text(),
  project: text(),
  author: json({ notNull: true }),
  webhook_ids: json({ notNull: true, default: '{}' }),
  created_at: bigint({ notNull: true }),
  updated_at: bigint({ notNull: true }),
}, {
  indexes: [
    { name: 'apps_by_slug', columns: ['slug'], unique: true },
    { name: 'apps_by_creator', columns: ['organization_id', 'created_by'] },
  ],
})

export const appVersions = defineTable('app_versions', {
  app_id: text({ notNull: true, references: { table: apps, column: 'id', onDelete: 'cascade' } }),
  number: integer({ notNull: true }),
  source_commit: text({ notNull: true }),
  build_commit: text({ notNull: true }),
  descriptor: json({ notNull: true }),
  has_backend: boolean({ notNull: true }),
  has_ui: boolean({ notNull: true }),
  icon_hash: text(),
  state: text({ notNull: true }),
  error: text(),
  build_log: text(),
  build_ms: integer(),
  message: text({ notNull: true, default: '' }),
  author: json({ notNull: true }),
  created_at: bigint({ notNull: true }),
  activations: json({ notNull: true, default: '[]' }),
}, {
  primaryKey: ['app_id', 'number'],
})

export const appSchedules = defineTable('app_schedules', {
  app_id: text({ notNull: true, references: { table: apps, column: 'id', onDelete: 'cascade' } }),
  name: text({ notNull: true }),
  enabled: boolean({ notNull: true, default: true }),
  next_run_at: bigint(),
  last_run_at: bigint(),
  last_outcome: text(),
  last_error: text(),
}, {
  primaryKey: ['app_id', 'name'],
  indexes: [
    { name: 'app_schedules_due', columns: ['next_run_at'] },
  ],
})

export const appCalls = defineTable('app_calls', {
  id: text({ primaryKey: true }),
  app_id: text({ notNull: true, references: { table: apps, column: 'id', onDelete: 'cascade' } }),
  version: integer({ notNull: true }),
  operation: text({ notNull: true }),
  kind: text({ notNull: true, default: 'operation' }),
  caller: json({ notNull: true }),
  caller_kind: text({ notNull: true, default: 'ui' }),
  started_at: bigint({ notNull: true }),
  finished_at: bigint(),
  outcome: text({ notNull: true }),
  error: text(),
  error_stack: text(),
  input: text(),
  input_truncated: boolean({ notNull: true, default: false }),
  result_bytes: integer(),
  logs: json({ notNull: true, default: '[]' }),
  logs_truncated: boolean({ notNull: true, default: false }),
  spans: json({ notNull: true, default: '[]' }),
  run_id: text(),
  trace_id: text(),
  span_id: text(),
}, {
  indexes: [
    { name: 'app_calls_by_app', columns: ['app_id', 'started_at', 'id'] },
    { name: 'app_calls_by_run', columns: ['run_id'] },
  ],
})

export const appFiles = defineTable('app_files', {
  id: text({ primaryKey: true }),
  app_id: text({ notNull: true, references: { table: apps, column: 'id', onDelete: 'cascade' } }),
  name: text({ notNull: true }),
  media_type: text({ notNull: true }),
  size: bigint({ notNull: true }),
  caller_kind: text({ notNull: true }),
  created_at: bigint({ notNull: true }),
}, {
  indexes: [
    { name: 'app_files_by_app', columns: ['app_id', 'created_at', 'id'] },
  ],
})

export const appWorkflowRuns = defineTable('app_workflow_runs', {
  id: text({ primaryKey: true }),
  app_id: text({ notNull: true, references: { table: apps, column: 'id', onDelete: 'cascade' } }),
  workflow: text({ notNull: true }),
  input: json({ notNull: true }),
  state: text({ notNull: true }),
  start_key: text(),
  result: json(),
  error: text(),
  wake_at: bigint(),
  started_by: json({ notNull: true }),
  interruptions: integer({ notNull: true, default: 0 }),
  started_at: bigint({ notNull: true }),
  updated_at: bigint({ notNull: true }),
  finished_at: bigint(),
  version: integer(),
  dismissed_at: bigint(),
}, {
  indexes: [
    { name: 'app_workflow_runs_by_app', columns: ['app_id', 'started_at', 'id'] },
    { name: 'app_workflow_runs_by_key', columns: ['app_id', 'workflow', 'start_key'] },
    { name: 'app_workflow_runs_by_state', columns: ['state', 'wake_at'] },
  ],
})

export const appWorkflowSteps = defineTable('app_workflow_steps', {
  run_id: text({ notNull: true, references: { table: appWorkflowRuns, column: 'id', onDelete: 'cascade' } }),
  name: text({ notNull: true }),
  kind: text({ notNull: true }),
  state: text({ notNull: true }),
  attempts: integer({ notNull: true, default: 0 }),
  result: json(),
  error: text(),
  wake_at: bigint(),
  started_at: bigint({ notNull: true }),
  finished_at: bigint(),
}, {
  primaryKey: ['run_id', 'name'],
})

export const appSignals = defineTable('app_signals', {
  id: text({ primaryKey: true }),
  app_id: text({ notNull: true, references: { table: apps, column: 'id', onDelete: 'cascade' } }),
  name: text({ notNull: true }),
  payload: json({ notNull: true }),
  emitted_at: bigint({ notNull: true }),
  call_id: text(),
  run_id: text(),
  deliveries: json({ notNull: true, default: '[]' }),
}, {
  indexes: [
    { name: 'app_signals_by_app', columns: ['app_id', 'emitted_at', 'id'] },
  ],
})

export const appSignalActions = defineTable('app_signal_actions', {
  id: text({ primaryKey: true }),
  app_id: text({ notNull: true, references: { table: apps, column: 'id', onDelete: 'cascade' } }),
  signal: text({ notNull: true }),
  action: json({ notNull: true }),
  enabled: boolean({ notNull: true, default: true }),
  created_at: bigint({ notNull: true }),
}, {
  indexes: [
    { name: 'app_signal_actions_by_app', columns: ['app_id', 'signal'] },
  ],
})

export const APP_TABLES = [apps, appVersions, appSchedules, appCalls, appFiles, appWorkflowRuns, appWorkflowSteps, appSignals, appSignalActions]
