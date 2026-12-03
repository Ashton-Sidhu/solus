import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync as NodeDatabaseSync } from 'node:sqlite'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { migrationsFolder } from '@solus/server/db/migration-files'

// The test preload maps `node:sqlite` to its Bun adapter; a static import would resolve before that.
const { DatabaseSync } = await import('node:sqlite')
type DatabaseSync = NodeDatabaseSync

// WHY: `0027_integration_one_account` ends "Add another account". A person's
// first account on each integration must survive the upgrade, and an added
// account must go, with its saved facts, tasks, and watches: two rows of one
// person and integration cannot share the new key, and a task or watch of an
// added account must not start to act as the first account.

const migrations = readMigrationFiles({ migrationsFolder: migrationsFolder('sqlite') })
const ONE_ACCOUNT = migrations.findIndex((migration) => migration.sql.join('\n').includes('__new_integration_connection'))

let dir = ''
let db: DatabaseSync

function rows<T>(query: string): T[] {
  // SAFETY: each query below names the columns its caller's type lists.
  return db.prepare(query).all() as T[]
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'solus-one-account-'))
  db = new DatabaseSync(join(dir, 'solus.db'))
  for (const migration of migrations.slice(0, ONE_ACCOUNT)) for (const statement of migration.sql) db.exec(statement)
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('keeps the first account of each person and drops every account added after it', () => {
  expect(ONE_ACCOUNT).toBeGreaterThan(0)
  db.exec(`
    INSERT INTO integration_connection (integration_id, user_id, account_id, status, source, label, updated_at) VALUES
      ('linear', 'alice', 'default', 'connected', 'host', 'alice@work', 't'),
      ('linear', 'alice', 'a1b2c3', 'connected', 'host', 'alice@home', 't'),
      ('linear', 'bob', 'default', 'needs-sign-in', 'cloud', NULL, 't');
    INSERT INTO integration_server_facts (integration_id, user_id, account_id, stored_at) VALUES
      ('linear', 'alice', 'default', 1),
      ('linear', 'alice', 'a1b2c3', 2);
    INSERT INTO mcp_task (id, organization_id, session_id, integration_id, user_id, account_id, tool, upstream_task_id, status, created_at, updated_at, expires_at) VALUES
      ('first', 'local', 's', 'linear', 'alice', 'default', 'search', 'u1', 'working', 1, 1, 9),
      ('added', 'local', 's', 'linear', 'alice', 'a1b2c3', 'search', 'u2', 'working', 1, 1, 9);
    INSERT INTO integration_resource_watch (id, organization_id, session_id, integration_id, user_id, account_id, uri, name, status, wakes, created_at, updated_at, expires_at) VALUES
      ('first', 'local', 's', 'linear', 'alice', 'default', 'linear://a', 'a', 'live', 0, 1, 1, 9),
      ('added', 'local', 's', 'linear', 'alice', 'a1b2c3', 'linear://b', 'b', 'live', 0, 1, 1, 9);
  `)

  for (const statement of migrations[ONE_ACCOUNT].sql) db.exec(statement)

  expect(rows<{ user_id: string; label: string | null; source: string }>('SELECT user_id, label, source FROM integration_connection ORDER BY user_id'))
    .toEqual([{ user_id: 'alice', label: 'alice@work', source: 'host' }, { user_id: 'bob', label: null, source: 'cloud' }])
  expect(rows<{ stored_at: number }>('SELECT stored_at FROM integration_server_facts')).toEqual([{ stored_at: 1 }])
  expect(rows<{ id: string }>('SELECT id FROM mcp_task')).toEqual([{ id: 'first' }])
  expect(rows<{ id: string }>('SELECT id FROM integration_resource_watch')).toEqual([{ id: 'first' }])
  // One person has one row per integration from now on.
  expect(() => db.exec("INSERT INTO integration_connection (integration_id, user_id, status, updated_at) VALUES ('linear', 'alice', 'connected', 't')")).toThrow()
})
