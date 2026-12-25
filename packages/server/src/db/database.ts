import { AsyncLocalStorage } from 'node:async_hooks'
import type { SQLInputValue } from 'node:sqlite'
import { DrizzleQueryError, sql, type SQL } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { drizzle as drizzleSqliteProxy, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy'
import type postgres from 'postgres'
import { z } from 'zod'
import { closeDbForShutdown, getDb, withAsyncTx } from '.'
import { resolveEngine, type DatabaseEngine } from './engine'
import { migrationsFolder } from './migration-files'
import { assertTestDatabase } from './test-safety'
import { rebuildMirroredSearch } from './session-search-rebuild'

export interface Db {
  readonly engine: DatabaseEngine['kind']
  all<T>(query: SQL): Promise<T[]>
  get<T>(query: SQL): Promise<T | undefined>
  run(query: SQL): Promise<{ changes: number }>
  transaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T>
}

export interface DbTransaction extends Db {
  /** Work that can fail and roll back alone. On Postgres, the driver rolls the whole transaction back when a query outside this method fails, also when the caller catches the error. */
  savepoint<T>(fn: () => Promise<T>): Promise<T>
}

interface RootDb extends Db {
  close(): Promise<void>
}

const activeTransaction = new AsyncLocalStorage<DbTransaction>()
const commitCallbacks = new AsyncLocalStorage<(() => Promise<void>)[]>()

export interface QueryTally {
  queries: number
  queryMs: number
}

const queryTally = new AsyncLocalStorage<QueryTally>()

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

export async function afterDatabaseCommit(callback: () => Promise<void>): Promise<void> {
  const callbacks = commitCallbacks.getStore()
  if (callbacks) callbacks.push(callback)
  else await callback()
}

async function withCommitCallbacks<T>(commit: () => Promise<T>): Promise<T> {
  const callbacks: (() => Promise<void>)[] = []
  const result = await commitCallbacks.run(callbacks, commit)
  await Promise.allSettled(callbacks.map(callback => callback()))
  return result
}

async function driverReason<T>(query: () => Promise<T>): Promise<T> {
  try {
    return await query()
  } catch (error) {
    if (!(error instanceof DrizzleQueryError) || !error.cause) throw error
    throw new Error(error.cause.message, { cause: error })
  }
}

// Postgres refuses these values on every attempt: a number out of range, a NUL byte in text or in JSON,
// and text that is too long for its search index. Connection, lock, timeout and constraint errors are not here.
const UNSTORABLE_VALUE_STATES: ReadonlySet<string> = new Set(['22003', '22021', '22P05', '54000'])
const sqlStateSchema = z.object({ code: z.string() })

export function isUnstorableValueError(error: Error): boolean {
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    const state = sqlStateSchema.safeParse(current)
    if (state.success) return UNSTORABLE_VALUE_STATES.has(state.data.code)
  }
  return false
}

function nullForUndefined(params: unknown[]): SQLInputValue[] {
  return params.map((value) => (value === undefined ? null : value)) as SQLInputValue[]
}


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

  transaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
    const open = activeTransaction.getStore()
    if (open) return fn(open)
    const tx = new SqliteTransaction(this.drizzle)
    return withCommitCallbacks(() => withAsyncTx(() => activeTransaction.run(tx, () => fn(tx))))
  }

  async close(): Promise<void> {
  }
}

class SqliteTransaction implements DbTransaction {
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

  transaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
    return fn(this)
  }

  async savepoint<T>(fn: () => Promise<T>): Promise<T> {
    await this.run(sql`SAVEPOINT work`)
    try {
      const result = await fn()
      await this.run(sql`RELEASE SAVEPOINT work`)
      return result
    } catch (error) {
      await this.run(sql`ROLLBACK TO SAVEPOINT work`)
      await this.run(sql`RELEASE SAVEPOINT work`)
      throw error
    }
  }
}


type PgExecutor = Pick<PostgresJsDatabase, 'execute' | 'transaction'>

class PostgresTransaction implements DbTransaction {
  readonly engine = 'postgres' as const

  constructor(private readonly executor: PgExecutor) {}

  async all<T>(query: SQL): Promise<T[]> {
    const result = await tallied(() => driverReason(() => this.executor.execute(query)))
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

  transaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
    return fn(this)
  }

  savepoint<T>(fn: () => Promise<T>): Promise<T> {
    return this.executor.transaction((nested) => activeTransaction.run(new PostgresTransaction(nested), fn))
  }
}

interface PostgresRuntime {
  client: ReturnType<typeof postgres>
  drizzle: PostgresJsDatabase
  root: PostgresTransaction
}

class PostgresDb implements RootDb {
  readonly engine = 'postgres' as const
  private readonly ready: Promise<PostgresRuntime>

  constructor(url: string, migrate: boolean) {
    this.ready = openPostgresRuntime(url, migrate)
  }

  private async executor(): Promise<Db> {
    const runtime = await this.ready
    return activeTransaction.getStore() ?? runtime.root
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

  async transaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
    const runtime = await this.ready
    const open = activeTransaction.getStore()
    if (open) return fn(open)
    return withCommitCallbacks(() => runtime.drizzle.transaction((drizzleTx) => {
      const tx = new PostgresTransaction(drizzleTx)
      return activeTransaction.run(tx, () => fn(tx))
    }))
  }

  async close(): Promise<void> {
    const runtime = await this.ready.catch(() => null)
    await runtime?.client.end()
  }
}

async function openPostgresRuntime(url: string, migrate: boolean): Promise<PostgresRuntime> {
  const [{ default: createPostgres }, { drizzle: drizzlePostgres }] = await Promise.all([
    import('postgres'),
    import('drizzle-orm/postgres-js'),
  ])
  const client = createPostgres(url, {
    max: 3,
    idle_timeout: 30,
    fetch_types: false,
    onnotice: () => {},
    types: { bigint: { to: 20, from: [20], serialize: (value: number) => String(value), parse: Number } },
    connection: { statement_timeout: 5_000, lock_timeout: 1_000, idle_in_transaction_session_timeout: 10_000 },
  })
  const drizzle = drizzlePostgres(client)
  const root = new PostgresTransaction(drizzle)
  if (migrate) {
    try {
      await migrateWithoutLimits(url, createPostgres, drizzlePostgres)
    } catch (error) {
      await client.end().catch(() => undefined)
      throw error
    }
  }
  return { client, drizzle, root }
}

async function migrateWithoutLimits(
  url: string,
  createPostgres: typeof postgres,
  drizzlePostgres: typeof import('drizzle-orm/postgres-js').drizzle,
): Promise<void> {
  const { migrate: migratePostgres } = await import('drizzle-orm/postgres-js/migrator')
  const client = createPostgres(url, { max: 1, onnotice: () => {} })
  try {
    await migratePostgres(drizzlePostgres(client), { migrationsFolder: migrationsFolder('postgres') })
    await rebuildMirroredSearch(new PostgresTransaction(drizzlePostgres(client)))
  } finally {
    await client.end()
  }
}


let database: RootDb | null = null
let isClosedForShutdown = false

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

export async function closeDatabaseForShutdown(): Promise<void> {
  isClosedForShutdown = true
  await closeDatabase()
  closeDbForShutdown()
}
