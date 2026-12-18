import { bigint, defineTable, integer, json, text } from './schema/define-table'



export const transcriptIndex = defineTable('transcript_index', {
  session_id: text({ primaryKey: true }),
  provider: text({ notNull: true }),
  cwd: text(),
  project_path: text(),
  project_root: text(),
  is_worktree: integer(),
  slug: text(),
  first_message: text(),
  custom_title: text(),
  last_timestamp: bigint(),
  size: integer(),
  model: text(),
  reasoning_effort: text(),
  branch: text(),
  server_id: text(),
  parent_session_id: text(),
  root_session_id: text(),
  delegation_exchange_id: text(),
  delegation_depth: integer(),
  delegation_created_at: bigint(),
  place: text(),
}, {
  indexes: [
    { name: 'transcript_index_by_project_root', columns: ['project_root', 'last_timestamp'], descending: ['last_timestamp'] },
    { name: 'transcript_index_recent_branches', columns: ['last_timestamp'], where: "branch IS NOT NULL AND branch <> ''" },
  ],
})

export const sessionMessages = defineTable('session_messages', {
  id: integer({ primaryKey: true }),
  session_id: text({ notNull: true }),
  uuid: text(),
  role: text(),
  ts: bigint(),
  text: text(),
}, {
  indexes: [{ name: 'session_messages_by_session', columns: ['session_id'] }],
})

export const sessionFiles = defineTable('session_files', {
  path: text({ primaryKey: true }),
  provider: text(),
  last_offset: bigint({ default: 0 }),
})

export const sessionKeys = defineTable('session_keys', {
  number: integer({ primaryKey: true }),
  session_id: text({ notNull: true, unique: true }),
})

export const sessionLineageMembers = defineTable('session_lineage_members', {
  session_id: text({ notNull: true }),
  position: integer({ notNull: true }),
  provider: text({ notNull: true }),
  provider_session_id: text(),
  cwd: text({ notNull: true }),
  started_at: bigint({ notNull: true }),
  ended_at: bigint(),
  updated_at: bigint({ notNull: true }),
}, {
  primaryKey: ['session_id', 'position'],
  indexes: [
    { name: 'session_lineage_member_provider_session', columns: ['provider_session_id', 'provider'], unique: true, where: 'provider_session_id IS NOT NULL' },
  ],
})

export const sessionThreadAliases = defineTable('session_thread_aliases', {
  provider: text({ notNull: true }),
  provider_session_id: text({ notNull: true }),
  session_id: text({ notNull: true }),
}, { primaryKey: ['provider_session_id', 'provider'] })


export const runs = defineTable('runs', {
  session_id: text({ primaryKey: true }),
  run_id: text({ notNull: true }),
  state: text({ notNull: true }),
  payload: json({ notNull: true }),
  updated_at: bigint({ notNull: true }),
})

export const runQueue = defineTable('run_queue', {
  queue_id: text({ primaryKey: true }),
  session_id: text({ notNull: true }),
  position: integer({ notNull: true }),
  payload: json({ notNull: true }),
  updated_at: bigint({ notNull: true }),
}, {
  indexes: [{ name: 'run_queue_by_session', columns: ['session_id', 'position'] }],
})

export const runExchanges = defineTable('run_exchanges', {
  exchange_id: text({ primaryKey: true }),
  sender_session_id: text({ notNull: true }),
  target_session_id: text({ notNull: true }),
  run_id: text(),
  state: text({ notNull: true }),
  delivery_state: text(),
  delivery_queue_id: text(),
  payload: json({ notNull: true }),
  report: json(),
  reply: json(),
  settled_at: bigint(),
  updated_at: bigint({ notNull: true }),
})

export const asyncQuestions = defineTable('async_questions', {
  question_id: text({ primaryKey: true }),
  session_id: text({ notNull: true }),
  agent_session_id: text({ notNull: true }),
  questions_json: json({ notNull: true }),
  answers_json: json(),
  state: text({ notNull: true, default: 'pending' }),
  created_at: bigint({ notNull: true }),
  retained_until: bigint(),
}, {
  indexes: [
    { name: 'async_questions_by_session', columns: ['session_id', 'state', 'created_at'] },
    { name: 'async_questions_by_agent', columns: ['agent_session_id', 'state', 'created_at'] },
    { name: 'async_questions_retained', columns: ['retained_until'], where: 'retained_until IS NOT NULL' },
  ],
})


export const outboxOps = defineTable('outbox_ops', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true }),
  created_by: text({ notNull: true }),
  domain: text({ notNull: true }),
  resource_id: text({ notNull: true }),
  name: text({ notNull: true }),
  payload: json({ notNull: true }),
  session_id: text(),
  recorded_at: bigint({ notNull: true }),
  state: text({ notNull: true, default: 'pending' }),
  error: text(),
}, {
  indexes: [
    { name: 'outbox_ops_by_creator', columns: ['created_by', 'domain', 'resource_id', 'id'] },
  ],
})

export const deliveryQueue = defineTable('delivery_queue', {
  seq: integer({ primaryKey: true }),
  kind: text({ notNull: true }),
  key: text({ notNull: true }),
  payload: json({ notNull: true }),
  organization_id: text({ notNull: true }),
  user_id: text({ notNull: true, default: '' }),
  error: text(),
}, {
  indexes: [
    { name: 'delivery_queue_by_destination', columns: ['organization_id', 'user_id', 'seq'] },
    { name: 'delivery_queue_by_key', columns: ['kind', 'key'] },
  ],
})

export const transcriptMirrorRows = defineTable('transcript_mirror_rows', {
  session_id: text({ notNull: true }),
  position: integer({ notNull: true }),
  hash: text({ notNull: true }),
}, { primaryKey: ['session_id', 'position'] })

export const activityMirrorRows = defineTable('activity_mirror_rows', {
  session_id: text({ notNull: true }),
  activity_id: text({ notNull: true }),
}, { primaryKey: ['session_id', 'activity_id'] })


export const kv = defineTable('kv', {
  key: text({ primaryKey: true }),
  value: text(),
})

export const hostList = defineTable('host_list', {
  id: text({ primaryKey: true }),
  listing: json({ notNull: true }),
  last_connected: bigint({ notNull: true }),
})

export const hostDevice = defineTable('host_device', {
  device_id: text({ primaryKey: true }),
  kind: text({ notNull: true }),
  label: text({ notNull: true, default: '' }),
  token_hash: text({ unique: true }),
  paired_at: bigint(),
  last_seen_at: bigint(),
  revoked_at: bigint(),
  app_id: text(),
  app_access: text(),
  approved_by: text(),
})

export const projects = defineTable('projects', {
  key: text({ primaryKey: true }),
  path: text(),
  folder_name: text(),
  added_at: bigint(),
  last_used_at: bigint(),
})

export const taskFolders = defineTable('task_folders', {
  root: text({ primaryKey: true }),
  real_root: text({ notNull: true }),
  codebase_id: text(),
  session_id: text(),
  anchor: text({ notNull: true }),
  primary_path: text({ notNull: true }),
  primary_repository_path: text({ notNull: true }),
  primary_is_worktree: integer({ notNull: true }),
  branch: text({ notNull: true }),
  repositories: json({ notNull: true }),
  created_at: bigint({ notNull: true }),
}, {
  indexes: [{ name: 'task_folders_by_real_root', columns: ['real_root'] }],
})

export const memberFolder = defineTable('member_folder', {
  user_id: text({ primaryKey: true }),
  folder: text({ notNull: true, unique: true }),
})

export const memberProjects = defineTable('member_projects', {
  user_id: text({ notNull: true }),
  path: text({ notNull: true }),
  added_at: bigint({ notNull: true }),
}, { primaryKey: ['user_id', 'path'] })

export const vaultItems = defineTable('vault_items', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true, default: 'local' }),
  name: text({ notNull: true }),
  kind: text({ notNull: true }),
  reference: text(),
  field_names: json({ notNull: true }),
  always_allow_agents: integer({ notNull: true, default: 0 }),
  source: text({ notNull: true }),
  source_updated_at: bigint(),
  created_at: bigint({ notNull: true }),
  updated_at: bigint({ notNull: true }),
}, {
  indexes: [{ name: 'vault_items_by_reference', columns: ['reference'] }],
})

export const automations = defineTable('automations', {
  id: text({ primaryKey: true }),
  name: text(),
  enabled: integer(),
  favorite: integer(),
  action: json(),
  trigger_config: json(),
  next_run_at: bigint(),
  last_run: json(),
  created_at: bigint(),
  updated_at: bigint(),
  organization_id: text({ notNull: true, default: 'local' }),
  created_by: text({ notNull: true }),
})

export const automationRuns = defineTable('automation_runs', {
  id: text({ primaryKey: true }),
  automation_id: text({ notNull: true, references: { table: automations, column: 'id', onDelete: 'cascade' } }),
  started_at: bigint(),
  finished_at: bigint(),
  status: text(),
  output: text(),
  data: json(),
}, {
  indexes: [{ name: 'runs_by_automation', columns: ['automation_id', 'started_at'], descending: ['started_at'] }],
})

export const browserLibrary = defineTable('browser_library', {
  created_by: text({ notNull: true }),
  collection: text({ notNull: true }),
  scope: text({ notNull: true }),
  url: text({ notNull: true }),
  title: text({ notNull: true }),
  folder: text({ notNull: true }),
  description: text({ notNull: true }),
  favorite: integer({ notNull: true }),
  visits: integer({ notNull: true }),
  updated_at: bigint({ notNull: true }),
}, {
  primaryKey: ['created_by', 'collection', 'scope', 'url'],
  indexes: [{ name: 'browser_library_recent', columns: ['created_by', 'collection', 'scope', 'updated_at'] }],
})

export const browserProfiles = defineTable('browser_profiles', {
  created_by: text({ notNull: true }),
  project_root: text({ notNull: true }),
  profile_id: text({ notNull: true }),
  name: text({ notNull: true }),
  created_at: bigint({ notNull: true }),
  is_default: integer({ notNull: true, default: 0 }),
}, {
  primaryKey: ['created_by', 'project_root', 'profile_id'],
  indexes: [
    { name: 'browser_profiles_default', columns: ['created_by', 'project_root'], unique: true, where: 'is_default = 1' },
  ],
})

export const integration = defineTable('integration', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true }),
  created_by: text({ notNull: true }),
  kind: text({ notNull: true }),
  slug: text({ notNull: true }),
  name: text({ notNull: true }),
  url: text({ notNull: true }),
  auth: json({ notNull: true }),
  disabled_tools: json({ notNull: true, default: '[]' }),
  launch: json(),
  idle_stop: json(),
  project_key: text(),
  project_name: text(),
  off_in_projects: json({ notNull: true, default: '[]' }),
  codebase_id: text(),
  codebase_name: text(),
  off_in_codebases: json({ notNull: true, default: '[]' }),
  created_at: text({ notNull: true }),
  updated_at: text({ notNull: true }),
}, {
  indexes: [{ name: 'integration_slug', columns: ['organization_id', 'created_by', 'slug'], unique: true }],
})

export const integrationServerFacts = defineTable('integration_server_facts', {
  integration_id: text({ notNull: true }),
  user_id: text({ notNull: true }),
  verdict: json(),
  verdict_at: bigint(),
  facts: json(),
  stored_at: bigint({ notNull: true }),
}, { primaryKey: ['integration_id', 'user_id'] })

export const integrationIcon = defineTable('integration_icon', {
  integration_id: text({ primaryKey: true }),
  icon: json({ notNull: true }),
  source_key: text({ notNull: true }),
  fetched_at: bigint({ notNull: true }),
})

export const mcpTask = defineTable('mcp_task', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true }),
  session_id: text({ notNull: true }),
  integration_id: text({ notNull: true }),
  user_id: text({ notNull: true }),
  tool: text({ notNull: true }),
  upstream_task_id: text({ notNull: true }),
  status: text({ notNull: true }),
  status_message: text(),
  traceparent: text(),
  created_at: bigint({ notNull: true }),
  updated_at: bigint({ notNull: true }),
  expires_at: bigint({ notNull: true }),
  delivered_at: bigint(),
}, {
  indexes: [{ name: 'mcp_task_by_session', columns: ['session_id', 'created_at'] }],
})

export const integrationResourceWatch = defineTable('integration_resource_watch', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true }),
  session_id: text({ notNull: true }),
  integration_id: text({ notNull: true }),
  user_id: text({ notNull: true }),
  uri: text({ notNull: true }),
  name: text({ notNull: true }),
  status: text({ notNull: true }),
  end_reason: text(),
  status_message: text(),
  wakes: integer({ notNull: true }),
  last_wake_at: bigint(),
  created_at: bigint({ notNull: true }),
  updated_at: bigint({ notNull: true }),
  expires_at: bigint({ notNull: true }),
}, {
  indexes: [{ name: 'integration_resource_watch_by_session', columns: ['session_id', 'created_at'] }],
})

export const integrationConnection = defineTable('integration_connection', {
  integration_id: text({ notNull: true }),
  user_id: text(),
  status: text({ notNull: true }),
  source: text({ notNull: true, default: 'host' }),
  label: text(),
  info: json(),
  error: text(),
  updated_at: text({ notNull: true }),
}, { primaryKey: ['integration_id', 'user_id'] })

export const pullRequestFacts = defineTable('pull_request_facts', {
  viewer: text({ notNull: true }),
  repository: text({ notNull: true }),
  user_id: text({ notNull: true }),
  facts: json({ notNull: true }),
  updated_at: bigint({ notNull: true }),
}, { primaryKey: ['viewer', 'repository', 'user_id'] })


export const savedMetricsQueries = defineTable('saved_metrics_queries', {
  id: text({ primaryKey: true }),
  created_by: text({ notNull: true }),
  name: text({ notNull: true }),
  form: text({ notNull: true }),
  spec: json(),
  sql: text(),
  created_at: bigint({ notNull: true }),
  updated_at: bigint({ notNull: true }),
}, {
  indexes: [{ name: 'saved_metrics_queries_by_creator', columns: ['created_by', 'updated_at'], descending: ['updated_at'] }],
})

export const turnFlags = defineTable('turn_flags', {
  created_by: text({ notNull: true }),
  trace_id: text({ notNull: true }),
  kind: text({ notNull: true }),
  note: text({ notNull: true, default: '' }),
  created_at: bigint({ notNull: true }),
  updated_at: bigint({ notNull: true }),
}, { primaryKey: ['created_by', 'trace_id'] })


export const sessionStorage = defineTable('session_storage', {
  session_id: text({ primaryKey: true }),
  repository: text({ notNull: true }),
  head: text(),
  turn_count: integer({ notNull: true, default: 0 }),
  error: text(),
  cloud_scope: text(),
  pushed_head: text(),
  reported_head: text(),
  push_due_at: bigint(),
  push_attempts: integer({ notNull: true, default: 0 }),
  push_error_reason: text(),
  push_refused_head: text(),
  push_stopped: integer({ notNull: true, default: 0 }),
  pushed_bytes: bigint({ notNull: true, default: 0 }),
  newer_copy_host_id: text(),
})

export const sessionStorageTurns = defineTable('session_storage_turns', {
  operation_id: text({ primaryKey: true }),
  session_id: text({ notNull: true }),
  created_at: bigint({ notNull: true }),
  facts: json({ notNull: true }),
}, { indexes: [{ name: 'session_storage_turns_by_session', columns: ['session_id', 'created_at'] }] })

export const sessionContinuations = defineTable('session_continuations', {
  session_id: text({ primaryKey: true }),
  continuation: json({ notNull: true }),
  actor: json({ notNull: true }),
  next_prompt: text(),
  updated_at: bigint({ notNull: true }),
})

export const serviceRun = defineTable('service_run', {
  run_id: text({ primaryKey: true }),
  installation_id: text(),
  owner_key: text(),
  session_id: text({ notNull: true }),
  state: text({ notNull: true }),
  claim: integer({ notNull: true }),
  created_at: bigint({ notNull: true }),
  trace_ids: json({ notNull: true, default: '[]' }),
  report: json(),
  report_version: integer({ notNull: true, default: 0 }),
  run: json(),
  idempotency_key: text(),
  request_hash: text(),
}, {
  indexes: [
    { name: 'service_run_by_created_at', columns: ['created_at'] },
    { name: 'service_run_by_owner', columns: ['owner_key', 'created_at'], where: 'owner_key IS NOT NULL' },
    { name: 'service_run_by_idempotency_key', columns: ['owner_key', 'idempotency_key'], unique: true, where: 'idempotency_key IS NOT NULL' },
  ],
})

export const serviceSession = defineTable('service_session', {
  session_id: text({ primaryKey: true }),
  installation_id: text(),
  service_name: text(),
  owner_key: text(),
  external_id: text(),
  instructions: text(),
  checkouts: json({ notNull: true }),
  repositories: json({ notNull: true, default: '[]' }),
  created_at: bigint({ notNull: true }),
  person_turns: json({ notNull: true, default: '{}' }),
}, { indexes: [{ name: 'service_session_by_external_id', columns: ['owner_key', 'external_id'], unique: true, where: 'external_id IS NOT NULL' }] })

export const HOST_TABLES = [
  transcriptIndex, sessionMessages, sessionFiles, sessionKeys, sessionLineageMembers, sessionThreadAliases,
  runs, runQueue, runExchanges, asyncQuestions,
  outboxOps, deliveryQueue, transcriptMirrorRows, activityMirrorRows,
  kv, projects, taskFolders, memberFolder, memberProjects, vaultItems, automations, automationRuns, browserProfiles, browserLibrary,
  integration, integrationConnection, integrationServerFacts, mcpTask, integrationResourceWatch, pullRequestFacts, savedMetricsQueries, turnFlags,
  sessionStorage, sessionStorageTurns, sessionContinuations, serviceRun, serviceSession,
] as const
