import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync as NodeDatabaseSync } from 'node:sqlite'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { runSqliteSchemaMigrations } from '@solus/server/db/sqlite-migrations'
import { migrationsFolder } from '@solus/server/db/migration-files'

// The test preload maps `node:sqlite` to its Bun adapter; a static import would resolve before that.
const { DatabaseSync } = await import('node:sqlite')
type DatabaseSync = NodeDatabaseSync

// WHY: `0025_schema_cleanup` drops and renames columns on every host's
// `solus.db`, where people's real sessions, plans, works, and webhooks live.
// Each fact a dropped column held must arrive in its new place before the drop,
// or an upgrade loses it: a bookmark, a work's linked doc, a webhook's address
// choice, an upload a provider already has, a person's read mark.

const CLEANUP = '0025_schema_cleanup'
const FULL_ADDRESSES = '["solus","tailscale-funnel","custom","tailscale-serve","tailnet","lan","localhost"]'
const OWNER = 'local:owner-1'

let dir = ''
let db: DatabaseSync

/** A `solus.db` as the release before this migration left it: every earlier file applied and recorded as the runner records it. */
function databaseBeforeCleanup(): DatabaseSync {
  const file = new DatabaseSync(join(dir, 'solus.db'))
  const migrations = readMigrationFiles({ migrationsFolder: migrationsFolder('sqlite') })
  // The newest file is this migration: the one left to run.
  expect(migrations.at(-1)?.sql.join('\n')).toContain('`active_since`')
  file.exec('CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at NUMERIC)')
  for (const migration of migrations.slice(0, -1)) {
    for (const statement of migration.sql) file.exec(statement)
    const hash = createHash('sha256').update(migration.sql.join('--> statement-breakpoint')).digest('hex')
    file.prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)').run(hash, migration.folderMillis)
  }
  return file
}

function rows<T>(query: string): T[] {
  // SAFETY: each query below names the columns its caller's type lists.
  return db.prepare(query).all() as T[]
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'solus-schema-cleanup-'))
  db = databaseBeforeCleanup()
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe(CLEANUP, () => {
  test('moves every fact a dropped column held into its new place', () => {
    db.exec(`
      -- 4: a work's upstream link rode the meta JSON.
      INSERT INTO works (id, content_hash, created_by, meta) VALUES
        ('linked', 'h', '${OWNER}', '{"mirroredDoc":{"provider":"gdrive","fileId":"f1","url":"https://docs.example/f1"}}'),
        ('plain', 'h', '${OWNER}', '{}');

      -- 5 and 7: the two activity times, the delegation id, and a task settle.
      INSERT INTO session_records (session_id, created_by, created_at, unsettled_at, last_prompt_at, delegation_message_id, settled_at, settled_by) VALUES
        ('prompted', '${OWNER}', 1, 100, 300, 'exchange-1', 5, 'task'),
        ('unsettled', '${OWNER}', 1, 400, NULL, NULL, NULL, NULL),
        ('quiet', '${OWNER}', 1, NULL, NULL, NULL, NULL, NULL);

      -- 6: bookmarked without a time, bookmarked with one, and a stale time on an unbookmarked plan.
      INSERT INTO plan_annotations (session_id, plan_tool_use_id, bookmarked, bookmarked_at, updated_at) VALUES
        ('s', 'no-time', 1, NULL, 700),
        ('s', 'timed', 1, 650, 700),
        ('s', 'stale', 0, 600, 700);

      -- 7: kind values from before tasks were issues.
      INSERT INTO personal_resource_state (resource_kind, resource_id, created_by, snoozed_until) VALUES ('task', 'github:I_1', '${OWNER}', 9);
      INSERT INTO comment_threads (subject_kind, subject_id, thread_id, body, created_by, author, created_at, updated_at, position)
        VALUES ('task', 'github:I_1', 't1', 'hi', '${OWNER}', '{}', 1, 1, 0);
      INSERT INTO resource_links (source_kind, source_id, target_kind, target_key, relation, created_by, created_at, via_session_id) VALUES
        ('task', 'github:I_1', 'work', 'w1', 'output', '${OWNER}', 1, 'prompted'),
        ('session', 'prompted', 'task', 'github:I_1', 'reference', '${OWNER}', 1, NULL);
      INSERT INTO activity (id, subject_kind, subject_id, at, kind, by_kind, created_by, by)
        VALUES ('a1', 'task', 'github:I_1', 1, 'task_changed', 'user', '${OWNER}', '{}');
      INSERT INTO notifications (id, organization_id, user_id, event_id, kind, resource_key, facts, resource, by, summary, created_at)
        VALUES ('n1', 'local', '${OWNER}', 'e1', 'task.assigned', 'task:github:I_1', '{"kind":"task.assigned"}', '{"kind":"task","taskId":"github:I_1"}', '{}', '{}', 1);

      -- 9: the host-wide read time of an issue, and one never read.
      INSERT INTO issues (id, provider, kind, title, state_name, state_category, category, home, updated_at, fetched_at, last_read_at) VALUES
        ('github:I_1', 'github', 'issue', 'Read', 'Open', 'todo', 'todo', '{}', 1, 1, 800),
        ('github:I_2', 'github', 'issue', 'Unread', 'Open', 'todo', 'todo', '{}', 1, 1, NULL);

      -- 8: every address (in another order), and a chosen subset.
      INSERT INTO webhooks (id, created_by, name, verification, actions, author, created_at, updated_at, addresses) VALUES
        ('all', '${OWNER}', 'All', '{}', '[]', '{}', 1, 1, '["localhost","lan","tailnet","tailscale-serve","custom","tailscale-funnel","solus"]'),
        ('default', '${OWNER}', 'Default', '{}', '[]', '{}', 1, 1, '${FULL_ADDRESSES}'),
        ('some', '${OWNER}', 'Some', '{}', '[]', '{}', 1, 1, '["solus","lan"]');

      -- 11: an upload GitHub already has.
      INSERT INTO asset_publications (asset_id, provider, target_key, remote_url, created_at)
        VALUES ('sha-1', 'github', 'solus/desktop', 'https://github.com/user-attachments/assets/1', 1);

      -- 12: one active, one superseded, one building, one failed version.
      INSERT INTO apps (id, created_by, slug, name, repository, author, created_at, updated_at, active_version)
        VALUES ('app', '${OWNER}', 'app', 'App', 'app', '{}', 1, 1, 2);
      INSERT INTO app_versions (app_id, number, source_commit, build_commit, descriptor, has_backend, has_ui, state, author, created_at) VALUES
        ('app', 1, 'c', 'c', '{}', 0, 1, 'superseded', '{}', 1),
        ('app', 2, 'c', 'c', '{}', 0, 1, 'active', '{}', 1),
        ('app', 3, 'c', 'c', '{}', 0, 1, 'building', '{}', 1),
        ('app', 4, 'c', 'c', '{}', 0, 1, 'failed', '{}', 1);
    `)

    runSqliteSchemaMigrations(db, 'sqlite', 'solus.db')

    // 4
    expect(rows<{ id: string; mirrored_doc: string | null }>('SELECT id, mirrored_doc FROM works ORDER BY id').map((row) => [row.id, row.mirrored_doc && JSON.parse(row.mirrored_doc)]))
      .toEqual([['linked', { provider: 'gdrive', fileId: 'f1', url: 'https://docs.example/f1' }], ['plain', null]])
    // 5 and 7
    expect(rows('SELECT session_id, active_since, delegation_exchange_id, settled_by FROM session_records ORDER BY session_id')).toEqual([
      { session_id: 'prompted', active_since: 300, delegation_exchange_id: 'exchange-1', settled_by: 'issue' },
      { session_id: 'quiet', active_since: null, delegation_exchange_id: null, settled_by: null },
      { session_id: 'unsettled', active_since: 400, delegation_exchange_id: null, settled_by: null },
    ])
    // 6
    expect(rows('SELECT plan_tool_use_id, bookmarked_at FROM plan_annotations ORDER BY plan_tool_use_id')).toEqual([
      { plan_tool_use_id: 'no-time', bookmarked_at: 700 },
      { plan_tool_use_id: 'stale', bookmarked_at: null },
      { plan_tool_use_id: 'timed', bookmarked_at: 650 },
    ])
    // 7 and 9: the snooze kept its row under the new kind, and the owner's read joined it.
    expect(rows('SELECT organization_id, resource_kind, resource_id, created_by, snoozed_until, viewed_at FROM personal_resource_state')).toEqual([
      { organization_id: 'local', resource_kind: 'issue', resource_id: 'github:I_1', created_by: OWNER, snoozed_until: 9, viewed_at: 800 },
    ])
    expect(rows('SELECT subject_kind FROM comment_threads')).toEqual([{ subject_kind: 'issue' }])
    expect(rows('SELECT source_kind, target_kind, owner_session_id FROM resource_links ORDER BY source_kind')).toEqual([
      { source_kind: 'issue', target_kind: 'work', owner_session_id: 'prompted' },
      { source_kind: 'session', target_kind: 'issue', owner_session_id: null },
    ])
    expect(rows('SELECT subject_kind FROM activity')).toEqual([{ subject_kind: 'issue' }])
    const [notification] = rows<{ kind: string; resource_key: string; facts: string; resource: string }>('SELECT kind, resource_key, facts, resource FROM notifications')
    expect(notification?.kind).toBe('issue.assigned')
    expect(notification?.resource_key).toBe('issue:github:I_1')
    expect(JSON.parse(notification?.facts ?? '')).toEqual({ kind: 'issue.assigned' })
    expect(JSON.parse(notification?.resource ?? '')).toEqual({ kind: 'issue', issueId: 'github:I_1' })
    // 8
    expect(rows('SELECT id, addresses FROM webhooks ORDER BY id')).toEqual([
      { id: 'all', addresses: null },
      { id: 'default', addresses: null },
      { id: 'some', addresses: '["solus","lan"]' },
    ])
    // 11
    expect(rows('SELECT scope, namespace, key, result_id, expires_at FROM operation_receipts')).toEqual([
      { scope: 'github:solus/desktop', namespace: 'asset-publication', key: 'sha-1', result_id: 'https://github.com/user-attachments/assets/1', expires_at: null },
    ])
    // 12
    expect(rows('SELECT number, state FROM app_versions ORDER BY number')).toEqual([
      { number: 1, state: 'built' }, { number: 2, state: 'built' }, { number: 3, state: 'building' }, { number: 4, state: 'failed' },
    ])
  })

  test('drops what it replaced', () => {
    runSqliteSchemaMigrations(db, 'sqlite', 'solus.db')
    const columns = (table: string) => rows<{ name: string }>(`PRAGMA table_info(${table})`).map((row) => row.name)
    expect(columns('session_records')).not.toContain('unsettled_at')
    expect(columns('session_records')).not.toContain('last_prompt_at')
    expect(columns('session_records')).not.toContain('delegation_message_id')
    expect(columns('session_repositories')).not.toContain('running_since')
    expect(columns('personal_documents')).not.toContain('source')
    expect(columns('issues')).not.toContain('assignee')
    expect(columns('issues')).not.toContain('assignee_avatar_url')
    expect(columns('issues')).not.toContain('last_read_at')
    expect(columns('works')).not.toContain('meta')
    expect(columns('plan_annotations')).not.toContain('bookmarked')
    expect(columns('resource_links')).not.toContain('via_session_id')
    expect(rows("SELECT name FROM sqlite_master WHERE name = 'asset_publications'")).toEqual([])
  })

  test('a newer issue row wins over the task row of the same identity', () => {
    db.exec(`
      INSERT INTO personal_resource_state (resource_kind, resource_id, created_by, snoozed_until) VALUES
        ('task', 'github:I_1', '${OWNER}', 1),
        ('issue', 'github:I_1', '${OWNER}', 2);
    `)
    runSqliteSchemaMigrations(db, 'sqlite', 'solus.db')
    expect(rows('SELECT resource_kind, snoozed_until FROM personal_resource_state')).toEqual([{ resource_kind: 'issue', snoozed_until: 2 }])
  })
})
