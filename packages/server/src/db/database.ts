import { AsyncLocalStorage } from 'node:async_hooks'
import type { SQLInputValue } from 'node:sqlite'
import { DrizzleQueryError, type SQL } from 'drizzle-orm'
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { migrate as migratePostgres } from 'drizzle-orm/postgres-js/migrator'
import { drizzle as drizzleSqliteProxy, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy'
import postgres from 'postgres'
import { closeDbForShutdown, getDb, withAsyncTx } from '.'
import { resolveEngine, type DatabaseEngine } from './engine'
import { migrationsFolder } from './migration-files'
import { assertTestDatabase } from './test-safety'
import { rebuildMirroredSearch } from './session-search-rebuild'

/**
 * The one database handle a ported domain uses (docs/plans/cloud-service-model.md).
 *
 * A query is a `sql` template naming the domain's schema tables; the handle
 * renders it for the engine chosen at boot and runs it. SQLite runs on the
 * host's existing connection through Drizzle's proxy driver, so legacy tables
 * and ported tables share one file and one connection; Postgres runs through
 * postgres-js. Both are async, so a domain written against `Db` is the same
 * code on a laptop and in the cloud.
 *
 * A transaction body receives the transaction as its `Db`, and the active
 * transaction is also carried on the async context: a call that reaches
 * `getDatabase()` from inside a body joins the open transaction instead of
 * running beside it, and a nested `transaction()` reuses the outer one.
 */
export interface Db {
  readonly engine: DatabaseEngine['kind']
  all<T>(query: SQL): Promise<T[]>
  get<T>(query: SQL): Promise<T | undefined>
  run(query: SQL): Promise<{ changes: number }>
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>
}

interface RootDb extends Db {
  close(): Promise<void>
}

const activeTransaction = new AsyncLocalStorage<Db>()
const commitCallbacks = new AsyncLocalStorage<(() => Promise<void>)[]>()

/** The queries one operation sent and the time it waited for them, summed. */
export interface QueryTally {
  queries: number
  queryMs: number
}

const queryTally = new AsyncLocalStorage<QueryTally>()

/** Runs `operation` and adds every query it sends to `tally`, so a slow call shows whether the database is why. */
export function tallyQueries<T>(tally: QueryTally, operation: () => Promise<T>): Promise<T> {
  return queryTally.run(tally, operation)
}

async function tallied<T>(query: () => Promise<T>): Promise<T> {
  const tally = queryTally.getStore()
  if (!tally) return query()
  const startedAt = performance.now()
  try {
    return await query()
  } finally {
    tally.queries += 1
    tally.queryMs += performance.now() - startedAt
  }
}

/** Notifications must not escape an outer transaction that can still roll back. */
export async function afterDatabaseCommit(callback: () => Promise<void>): Promise<void> {
  const callbacks = commitCallbacks.getStore()
  if (callbacks) callbacks.push(callback)
  else await callback()
}

async function withCommitCallbacks<T>(commit: () => Promise<T>): Promise<T> {
  const callbacks: (() => Promise<void>)[] = []
  const result = await commitCallbacks.run(callbacks, commit)
  // The commit already succeeded. A failed notification cannot turn its receipt
  // into a failure; reconnect reads the durable snapshot again.
  await Promise.allSettled(callbacks.map(callback => callback()))
  return result
}

/**
 * Report what the driver said, not what Drizzle wrapped it in.
 *
 * Drizzle raises `DrizzleQueryError`, whose message is the statement and every
 * bound value. That message is what a failed turn shows a person: the reason —
 * `no such column`, `database is locked` — is buried in its cause, and the
 * payload of the write is printed in its place. The wrapper stays as the cause,
 * so a log still has the statement.
 */
async function driverReason<T>(query: () => Promise<T>): Promise<T> {
  try {
    return await query()
  } catch (error) {
    if (!(error instanceof DrizzleQueryError) || !error.cause) throw error
    throw new Error(error.cause.message, { cause: error })
  }
}

/** postgres-js sends `undefined` as an error and SQLite refuses it; every absent value is NULL. */
function nullForUndefined(params: unknown[]): SQLInputValue[] {
  // SAFETY: Drizzle binds the primitives a `sql` template carries; SQLite accepts each of them.
  return params.map((value) => (value === undefined ? null : value)) as SQLInputValue[]
}

// --- SQLite -----------------------------------------------------------------

class SqliteDb implements RootDb {
  readonly engine = 'sqlite' as const
  private readonly drizzle: SqliteRemoteDatabase

  constructor() {
    this.drizzle = drizzleSqliteProxy((query, params, method) => tallied(async () => {
      const statement = getDb().prepare(query)
      const bound = nullForUndefined(params)
      switch (method) {
        case 'run': {
          const result = statement.run(...bound)
          return { rows: [Number(result.changes)] }
        }
        // `get` is never issued: this handle reads one row through `all` (see `SqliteDb.get`).
        case 'get':
        case 'all':
          return { rows: statement.all(...bound) }
        case 'values':
          return { rows: statement.all(...bound).map((row) => Object.values(row)) }
      }
    }))
  }

  all<T>(query: SQL): Promise<T[]> {
    return activeTransaction.getStore()?.all<T>(query) ?? driverReason(() => this.drizzle.all<T>(query))
  }

  async get<T>(query: SQL): Promise<T | undefined> {
    return (await this.all<T>(query))[0]
  }

  async run(query: SQL): Promise<{ changes: number }> {
    const tx = activeTransaction.getStore()
    if (tx) return tx.run(query)
    const result = await driverReason(() => this.drizzle.run(query))
    return { changes: Number(result.rows?.[0] ?? 0) }
  }

  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const open = activeTransaction.getStore()
    if (open) return fn(open)
    const tx = new SqliteTransaction(this.drizzle)
    return withCommitCallbacks(() => withAsyncTx(() => activeTransaction.run(tx, () => fn(tx))))
  }

  async close(): Promise<void> {
    // The file belongs to `getDb()`; `closeDb()` closes it.
  }
}

class SqliteTransaction implements Db {
  readonly engine = 'sqlite' as const

  constructor(private readonly drizzle: SqliteRemoteDatabase) {}

  all<T>(query: SQL): Promise<T[]> {
    return driverReason(() => this.drizzle.all<T>(query))
  }

  async get<T>(query: SQL): Promise<T | undefined> {
    return (await this.all<T>(query))[0]
  }

  async run(query: SQL): Promise<{ changes: number }> {
    const result = await driverReason(() => this.drizzle.run(query))
    return { changes: Number(result.rows?.[0] ?? 0) }
  }

  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return fn(this)
  }
}

// --- Postgres ---------------------------------------------------------------

type PgExecutor = Pick<PostgresJsDatabase, 'execute'>

class PostgresTransaction implements Db {
  readonly engine = 'postgres' as const

  constructor(private readonly executor: PgExecutor) {}

  async all<T>(query: SQL): Promise<T[]> {
    const result = await tallied(() => driverReason(() => this.executor.execute(query)))
    // SAFETY: the caller's row schema validates the shape; the driver returns plain objects.
    return [...result] as T[]
  }

  async get<T>(query: SQL): Promise<T | undefined> {
    const rows = await this.all<T>(query)
    return rows[0]
  }

  async run(query: SQL): Promise<{ changes: number }> {
    const result = await tallied(() => driverReason(() => this.executor.execute(query)))
    return { changes: result.count }
  }

  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return fn(this)
  }
}

class PostgresDb implements RootDb {
  readonly engine = 'postgres' as const
  private readonly client: ReturnType<typeof postgres>
  private readonly drizzle: PostgresJsDatabase
  private readonly root: PostgresTransaction
  private readonly ready: Promise<void>

  constructor(url: string, migrate: boolean) {
    this.client = postgres(url, {
      // The Postgres is shared with the account site and has few slots (25 on the small
      // PlanetScale sizes): three at most, closed after 30 idle seconds. Not longer: an idle
      // connection is dropped on the way without the pool seeing it, and a query sent on it
      // hangs until TCP gives up (2026-10-24).
      max: 3,
      idle_timeout: 30,
      onnotice: () => {},
      // Every timestamp is a bigint of milliseconds; a JS number holds it exactly.
      types: { bigint: { to: 20, from: [20], serialize: (value: number) => String(value), parse: Number } },
      // Limits on database work, lock waits included, set once for each connection, so a
      // request sends nothing to set them. `withWorkspaceBudget` turns a limit into a retryable API error.
      connection: { statement_timeout: 5_000, lock_timeout: 1_000, idle_in_transaction_session_timeout: 10_000 },
    })
    this.drizzle = drizzlePostgres(this.client)
    this.root = new PostgresTransaction(this.drizzle)
    this.ready = migrate ? migrateWithoutLimits(url) : Promise.resolve()
  }

  private async executor(): Promise<Db> {
    await this.ready
    return activeTransaction.getStore() ?? this.root
  }

  async all<T>(query: SQL): Promise<T[]> {
    return (await this.executor()).all<T>(query)
  }

  async get<T>(query: SQL): Promise<T | undefined> {
    return (await this.executor()).get<T>(query)
  }

  async run(query: SQL): Promise<{ changes: number }> {
    return (await this.executor()).run(query)
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    await this.ready
    const open = activeTransaction.getStore()
    if (open) return fn(open)
    return withCommitCallbacks(() => this.drizzle.transaction((drizzleTx) => {
      const tx = new PostgresTransaction(drizzleTx)
      return activeTransaction.run(tx, () => fn(tx))
    }))
  }

  async close(): Promise<void> {
    await this.ready.catch(() => undefined)
    await this.client.end()
  }
}

/** Migrations run on their own connection, without the request limits: one may rewrite a large table. */
async function migrateWithoutLimits(url: string): Promise<void> {
  const client = postgres(url, { max: 1, onnotice: () => {} })
  try {
    await migratePostgres(drizzlePostgres(client), { migrationsFolder: migrationsFolder('postgres') })
    await rebuildMirroredSearch(new PostgresTransaction(drizzlePostgres(client)))
  } finally {
    await client.end()
  }
}

// --- The singleton ----------------------------------------------------------

let database: RootDb | null = null
let isClosedForShutdown = false

/** The process's database, opened on first use for the engine `resolveEngine()` chose. */
export function getDatabase({ migrate = true }: { migrate?: boolean } = {}): Db {
  if (database) return database
  if (isClosedForShutdown) throw new Error('The database is closed because the host shut down')
  const engine = resolveEngine()
  assertTestDatabase(engine)
  database = engine.kind === 'postgres' ? new PostgresDb(engine.url, migrate) : new SqliteDb()
  return database
}

export async function closeDatabase(): Promise<void> {
  if (!database) return
  const open = database
  database = null
  await open.close()
}

/** Close both connections for good when the host shuts down. A writer that
 *  runs later (a provider event in flight) fails instead of reopening them. */
export async function closeDatabaseForShutdown(): Promise<void> {
  isClosedForShutdown = true
  await closeDatabase()
  closeDbForShutdown()
}
