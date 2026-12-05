import { bigint, defineTable, integer, json, text } from './schema/define-table'

/**
 * The host's own tables (docs/database-schema.md): the transcript index, the
 * execution ledger, the delivery queues, and host-local settings. They live in
 * `solus.db` on every machine whatever its records engine, and are read
 * synchronously through `getDb()`. Declared here once; drizzle-kit generates
 * their migrations into `packages/server/drizzle/sqlite` through `./schema/host.ts`.
 * `session_fts`, an FTS5 virtual table, is hand-written in that folder's
 * `0000_baseline.sql`.
 */

// --- Transcript index -------------------------------------------------------

/**
 * One row per provider thread this host has indexed from its own disk: the
 * indexer's state (file facts, timestamp, size) and the per-thread facts the
 * host's synchronous readers need (`getIndexedSession`, the transcript search,
 * the task and PR readers). The session's own facts live on the ported
 * `session` row (plans/029 §4.1); `custom_title` and `branch` are copies the
 * synchronous readers project from. Keyed by the provider thread id: one
 * session has several rows after a handoff.
 */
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
    // `listProjectRoots` and the search's project scope.
    { name: 'transcript_index_by_project_root', columns: ['project_root', 'last_timestamp'], descending: ['last_timestamp'] },
    // The PR-sync tick (`recentBranchSessions`): recent threads on a branch.
    { name: 'transcript_index_recent_branches', columns: ['last_timestamp'], where: "branch IS NOT NULL AND branch <> ''" },
  ],
})

/** The indexed messages of a thread; `id` is the FTS rowid. */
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

/** How far the indexer has read each transcript file. */
export const sessionFiles = defineTable('session_files', {
  path: text({ primaryKey: true }),
  provider: text(),
  last_offset: bigint({ default: 0 }),
})

/** A short number for each session, for the keyboard. */
export const sessionKeys = defineTable('session_keys', {
  number: integer({ primaryKey: true }),
  session_id: text({ notNull: true, unique: true }),
})

/** The provider threads a Solus session has run as, in order (handoffs). */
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

/** A provider thread id that names a Solus session. */
export const sessionThreadAliases = defineTable('session_thread_aliases', {
  provider: text({ notNull: true }),
  provider_session_id: text({ notNull: true }),
  session_id: text({ notNull: true }),
}, { primaryKey: ['provider_session_id', 'provider'] })

// --- Execution ledger -------------------------------------------------------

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
  /** When a settled question may be pruned; null while it is open (plan 029 §7). */
  retained_until: bigint(),
}, {
  indexes: [
    { name: 'async_questions_by_session', columns: ['session_id', 'state', 'created_at'] },
    { name: 'async_questions_by_agent', columns: ['agent_session_id', 'state', 'created_at'] },
    { name: 'async_questions_retained', columns: ['retained_until'], where: 'retained_until IS NOT NULL' },
  ],
})

// --- Sync: outbox, delivery, mirrors ---------------------------------------

export const outboxOps = defineTable('outbox_ops', {
  id: text({ primaryKey: true }),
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
    { name: 'outbox_ops_by_resource', columns: ['domain', 'resource_id', 'id'] },
  ],
})

export const deliveryQueue = defineTable('delivery_queue', {
  seq: integer({ primaryKey: true }),
  kind: text({ notNull: true }),
  key: text({ notNull: true }),
  payload: json({ notNull: true }),
  organization_id: text({ notNull: true }),
  /** The person whose delegated token delivers the row; '' is the person who linked the host. */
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

// --- Host settings and local state -----------------------------------------

export const kv = defineTable('kv', {
  key: text({ primaryKey: true }),
  value: text(),
})

/**
 * One local host record per installation (docs/plans/host-ownership.md): its
 * client-safe listing, SSH and introduction settings, or a forgotten refusal.
 * Tokens are in secure storage. The account document shares listings only.
 */
export const hostList = defineTable('host_list', {
  id: text({ primaryKey: true }),
  listing: json({ notNull: true }),
  last_connected: bigint({ notNull: true }),
})

/**
 * The devices this host admits by its own decision (plans/033 §4.4): each
 * device it paired (`paired`, with the SHA-256 hash of its token, never the
 * token), and each account grant (`grant`) or acting host (`host`) the owner
 * revoked. `admission/auth.ts` reads it on every pairing token; the Access tab
 * lists the paired rows. A revoked row stays: pairing again makes a new device.
 */
export const hostDevice = defineTable('host_device', {
  device_id: text({ primaryKey: true }),
  kind: text({ notNull: true }),
  label: text({ notNull: true, default: '' }),
  token_hash: text({ unique: true }),
  paired_at: bigint(),
  last_seen_at: bigint(),
  revoked_at: bigint(),
  /** An outside app's grant (kind `app`, plans/035 §10): which app, its access, and who approved it. */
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

/**
 * One task folder on this host (docs/plans/codebases.md §7): the folder that a
 * worktree session of several repositories works in. `git/task-folder-store.ts`
 * owns it. The row is written before the first checkout, so an interrupted
 * creation is found. `real_root` is `root` after links are resolved: a lookup
 * accepts either spelling. `repositories` is the JSON list of
 * `TaskFolderRepository`. Two sessions can share one row.
 *
 * `session_id` is the session that the folder was made for, written when the
 * creation ends. A session that moves into a new task folder names it in its
 * own record only at its next turn, so this column is what keeps the folder
 * across a restart of the host in between.
 */
export const taskFolders = defineTable('task_folders', {
  root: text({ primaryKey: true }),
  real_root: text({ notNull: true }),
  /** Null for a session with no codebase. */
  codebase_id: text(),
  /** Null until the creation ends. */
  session_id: text(),
  anchor: text({ notNull: true }),
  primary_path: text({ notNull: true }),
  primary_repository_path: text({ notNull: true }),
  primary_is_worktree: integer({ notNull: true }),
  branch: text({ notNull: true }),
  repositories: json({ notNull: true }),
  created_at: bigint({ notNull: true }),
}, {
  // `findTaskFolderContaining`: a path that a process reports has its links resolved.
  indexes: [{ name: 'task_folders_by_real_root', columns: ['real_root'] }],
})

/**
 * The one folder name a member's things on this host live under
 * (`host/member-folders.ts`): fixed the first time it is known and kept
 * through a rename.
 */
export const memberFolder = defineTable('member_folder', {
  user_id: text({ primaryKey: true }),
  folder: text({ notNull: true, unique: true }),
})

/**
 * The vault's items (docs/plans/password-vault.md §4.1): names and field names
 * only. A saved item's values are one secret store entry, `vault-item-<id>`; a
 * linked item's values stay in 1Password.
 */
export const vaultItems = defineTable('vault_items', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true, default: 'local' }),
  name: text({ notNull: true }),
  kind: text({ notNull: true }),
  /** A linked item: `op://<vault id>/<item id>`. */
  reference: text(),
  field_names: json({ notNull: true }),
  always_allow_agents: integer({ notNull: true, default: 0 }),
  source: text({ notNull: true }),
  /** A linked item: the 1Password `updatedAt` at the last read, for the watcher. */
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
  /** The user id of who made the automation (plans/029 decision 2): also its owner. */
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

/** A person's named browser identity in a project; `created_by` is the person whose jar it is (member-isolation.md §6). */
export const browserProfiles = defineTable('browser_profiles', {
  created_by: text({ notNull: true }),
  project_root: text({ notNull: true }),
  profile_id: text({ notNull: true }),
  name: text({ notNull: true }),
  created_at: bigint({ notNull: true }),
  /** The one profile new pages in this person's project open as; none flagged means the built-in profile (plan 023). */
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
  /** The user id of who made the record (plans/029 decision 2): the one person who reads and changes it. */
  created_by: text({ notNull: true }),
  kind: text({ notNull: true }),
  slug: text({ notNull: true }),
  name: text({ notNull: true }),
  url: text({ notNull: true }),
  auth: json({ notNull: true }),
  disabled_tools: json({ notNull: true, default: '[]' }),
  /** The command of a `stdio` integration (docs/plans/mcp-first-class.md §7.1); null for the other kinds. */
  launch: json(),
  /** When the host stops a `stdio` integration's process without use: minutes or `"never"`; null stops it after 10 minutes. */
  idle_stop: json(),
  /** The project an integration joins the runs of (§8.4); null joins every run of its owner. */
  project_key: text(),
  /** The folder name of that project when the integration was added, for the row's "Only in <project>" (§8.4). */
  project_name: text(),
  /** The project keys where its owner turned it off: it joins no run of those projects (docs/plans/project-mcp-servers.md). */
  off_in_projects: json({ notNull: true, default: '[]' }),
  /** The codebase an integration joins the runs of (docs/plans/project-mcp-servers.md, "Codebases"); null with a project or for every run. */
  codebase_id: text(),
  /** The name of that codebase when the integration moved there, for the row's "Only in <codebase>". */
  codebase_name: text(),
  /** The codebase ids where its owner turned it off: it joins no run of a session in those codebases. */
  off_in_codebases: json({ notNull: true, default: '[]' }),
  created_at: text({ notNull: true }),
  updated_at: text({ notNull: true }),
}, {
  indexes: [{ name: 'integration_slug', columns: ['organization_id', 'created_by', 'slug'], unique: true }],
})

/**
 * What the gateway read from a `stdio` integration for one person and account
 * (docs/plans/mcp-first-class.md §7.5), so the command starts once and a run
 * start starts nothing. `verdict` is the SDK's `PriorDiscovery`, and
 * `verdict_at` the time a revision check made it; `facts` is the tool list,
 * the server instructions, and the capabilities. Never shared between people:
 * the SDK forbids it for a saved `DiscoverResult`.
 */
export const integrationServerFacts = defineTable('integration_server_facts', {
  integration_id: text({ notNull: true }),
  user_id: text({ notNull: true }),
  verdict: json(),
  verdict_at: bigint(),
  facts: json(),
  stored_at: bigint({ notNull: true }),
}, { primaryKey: ['integration_id', 'user_id'] })

/**
 * The icon an integration's server names in its `serverInfo` (MCP `Implementation.icons`),
 * fetched once by the host: `icon` is an `IntegrationIcon` of `data:` URIs,
 * `source_key` the addresses it came from, and `fetched_at` when. A cache of
 * the server's answer, not part of the record, so it is never synced.
 */
export const integrationIcon = defineTable('integration_icon', {
  integration_id: text({ primaryKey: true }),
  icon: json({ notNull: true }),
  source_key: text({ notNull: true }),
  fetched_at: bigint({ notNull: true }),
})

/**
 * One tool call that a server runs as an MCP task (docs/plans/mcp-first-class.md
 * §12.2). The host polls it as `user_id`, the person who made the call, and
 * gives its end to `session_id` once: `delivered_at` is set in the same write
 * that claims the delivery. `upstream_task_id` can act as a bearer token, so it
 * never leaves the host.
 */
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

/**
 * One session's subscription to one MCP resource (docs/plans/mcp-first-class.md
 * §11.5). The host keeps it open as `user_id`, the person whose agent asked,
 * with that person's connection, and a change starts the session's agent again.
 * `status` is `live` or `ended`; `end_reason` says why it ended. `wakes` and
 * `last_wake_at` hold the limits across a restart of the host.
 */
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

export const notificationPrObservations = defineTable('notification_pr_observations', {
  authority: text({ notNull: true }),
  repo: text({ notNull: true }),
  /** The person whose pending reviews and assignments the row remembers. */
  user_id: text({ notNull: true }),
  pending: json({ notNull: true }),
  observed_at: bigint({ notNull: true }),
}, { primaryKey: ['authority', 'repo', 'user_id'] })

// A saved query and a turn flag are a person's judgement (plans/029 P8): each
// carries the user key of the person who made it, `created_by` (`ownerKeyOf`,
// the key `automations.owner_key` holds), and a list read is theirs alone.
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

// --- Session repositories ----------------------------------------------------

/**
 * The local copy of a session repository (docs/plans/portable-sessions.md
 * §6.2): its name, fixed at the first turn, and the newest turn commit this
 * host wrote or fetched.
 */
export const sessionStorage = defineTable('session_storage', {
  session_id: text({ primaryKey: true }),
  repository: text({ notNull: true }),
  head: text(),
  /** Number of turn commits at head; a session list never opens the repository. */
  turn_count: integer({ notNull: true, default: 0 }),
  /** A safe text of the last failed turn commit; null after a commit that succeeded. */
  error: text(),
  cloud_scope: text(),
  pushed_head: text(),
  reported_head: text(),
  push_due_at: bigint(),
  push_attempts: integer({ notNull: true, default: 0 }),
  /** The last error of a push, retryable or not; null after a push that succeeded. */
  push_error_reason: text(),
  push_refused_head: text(),
  /** 1 when the push of this session stopped for good: a refusal of Solus Cloud that a retry cannot change, or the size limit. `push_error_reason` says why. */
  push_stopped: integer({ notNull: true, default: 0 }),
  /** The bytes of the Git objects this host pushed, before compression (docs/plans/session-storage.md §5). */
  pushed_bytes: bigint({ notNull: true, default: 0 }),
  /**
   * Installation id of a host with a newer copy (docs/plans/continue-on-another-host.md
   * decision 14): this host served or pushed the session to it. A prompt here syncs
   * from that host first; the sync clears it.
   */
  newer_copy_host_id: text(),
})

/**
 * Turns that ended and are not in the session repository yet. A row is written
 * when the turn ends and deleted with the write of its turn commit, so a restart
 * between the two loses no turn. `operation_id` is in the commit's manifest:
 * a row whose commit landed before a crash is found there and not written twice.
 */
export const sessionStorageTurns = defineTable('session_storage_turns', {
  operation_id: text({ primaryKey: true }),
  session_id: text({ notNull: true }),
  created_at: bigint({ notNull: true }),
  /** `PendingTurn` JSON (`sync/sessions/session-archive-writer.ts`). */
  facts: json({ notNull: true }),
}, { indexes: [{ name: 'session_storage_turns_by_session', columns: ['session_id', 'created_at'] }] })

/**
 * The continuation of each session on this host, its source host
 * (docs/plans/continue-on-another-host.md decision 8): one row per session, kept
 * across a restart. A `failed` or `continued` row stays until it is dismissed.
 */
export const sessionContinuations = defineTable('session_continuations', {
  session_id: text({ primaryKey: true }),
  /** `SessionContinuation` JSON. */
  continuation: json({ notNull: true }),
  /** The `Actor` JSON of the person who accepted: the run dials and prompts as them. */
  actor: json({ notNull: true }),
  /** The prompt that the target runs after it is current; it stays while the continuation runs. */
  next_prompt: text(),
  updated_at: bigint({ notNull: true }),
})

/** Every host table, in declaration order. */
export const HOST_TABLES = [
  transcriptIndex, sessionMessages, sessionFiles, sessionKeys, sessionLineageMembers, sessionThreadAliases,
  runs, runQueue, runExchanges, asyncQuestions,
  outboxOps, deliveryQueue, transcriptMirrorRows, activityMirrorRows,
  kv, projects, taskFolders, memberFolder, vaultItems, automations, automationRuns, browserProfiles,
  integration, integrationConnection, integrationServerFacts, mcpTask, integrationResourceWatch, notificationPrObservations, savedMetricsQueries, turnFlags,
  sessionStorage, sessionStorageTurns, sessionContinuations,
] as const
