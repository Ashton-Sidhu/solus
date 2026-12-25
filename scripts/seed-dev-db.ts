import { Database } from 'bun:sqlite'
import { randomBytes } from 'crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join, resolve } from 'path'
import { z } from 'zod'

const AUTO_SEED_MAX_BYTES = 500 * 1024 * 1024

// Rows that would make a dev copy act for the live host: resume its runs, fire its schedules,
// deliver its outbox, write its pending session archives into the real repositories, push them,
// remove its task folders from disk, accept its paired devices, or reach its other hosts.
const CLEARED_TABLES = [
  'runs', 'run_queue', 'run_exchanges', 'session_continuations', 'async_questions',
  'session_storage', 'session_storage_turns', 'app_workflow_runs', 'app_workflow_steps',
  'automations', 'automation_runs', 'app_schedules', 'webhooks', 'webhook_deliveries',
  'outbox_ops', 'delivery_queue', 'runner_delivery_cursors', 'mcp_task', 'integration_resource_watch',
  'task_folders', 'host_device', 'host_list', 'vault_items',
]

// Rows the copy keeps, without the state that makes a starting host prompt a real agent session:
// a running session counts as interrupted by the restart and reports to its parent, and a pull request watch wakes its session.
const QUIETED_ROWS = [
  { table: 'session_records', update: "UPDATE session_records SET status = 'interrupted' WHERE status = 'running'" },
  { table: 'resource_links', update: 'UPDATE resource_links SET watch_id = NULL, watch_started_at = NULL, watch_user_id = NULL, watch_state = NULL WHERE watch_id IS NOT NULL' },
]

interface Options {
  ifMissing: boolean
  noSeed: boolean
  source: string
  liveHome: string
}

function parseArgs(argv: string[]): Options {
  const liveHome = resolve(homedir(), '.solus')
  const options: Options = { ifMissing: false, noSeed: process.env.SOLUS_DEV_SEED === '0', source: join(liveHome, 'solus.db'), liveHome }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--if-missing') options.ifMissing = true
    else if (arg === '--no-seed') options.noSeed = true
    else if (arg === '--source') options.source = resolve(argv[++i] ?? '')
    else if (arg.startsWith('--source=')) options.source = resolve(arg.slice('--source='.length))
  }
  return options
}

function canonical(path: string): string {
  try { return realpathSync(path).toLowerCase() } catch { return resolve(path).toLowerCase() }
}

function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch { return false }
}

const serverLockSchema = z.object({ pid: z.number().int() })
const serverKeysSchema = z.object({ hostId: z.string() })
const hostUserSchema = z.object({ hostUser: z.object({ localId: z.string() }) })

function readJson<T>(file: string, schema: z.ZodType<T>): T | undefined {
  if (!existsSync(file)) return undefined
  const parsed = schema.safeParse(JSON.parse(readFileSync(file, 'utf-8')))
  return parsed.success ? parsed.data : undefined
}

function assertNotRunning(dataDir: string): void {
  const pid = readJson(join(dataDir, 'server.lock'), serverLockSchema)?.pid
  if (pid !== undefined && isAlive(pid)) throw new Error(`A dev server (pid ${pid}) is using ${dataDir}. Stop it first.`)
}

function readHostId(dataDir: string): string | undefined {
  return readJson(join(dataDir, 'server-keys.json'), serverKeysSchema)?.hostId
}

function ensureDevHostId(dataDir: string): string {
  const existing = readHostId(dataDir)
  if (existing) return existing
  const keys = { hostId: randomBytes(16).toString('hex'), signingKey: randomBytes(32).toString('hex') }
  writeFileSync(join(dataDir, 'server-keys.json'), JSON.stringify(keys, null, 2), { mode: 0o600 })
  return keys.hostId
}

// The copied sessions belong to the live host's local user; the dev host must be that user to list them.
function ensureDevHostUser(options: Options, dataDir: string): void {
  const settingsFile = join(dataDir, 'server-settings.json')
  if (existsSync(settingsFile)) return
  const live = readJson(join(options.liveHome, 'server-settings.json'), hostUserSchema)
  if (live) writeFileSync(settingsFile, JSON.stringify({ hostUser: live.hostUser }, null, 2), { mode: 0o600 })
}

function removeDatabase(path: string): void {
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${path}${suffix}`, { force: true })
}

function seed(options: Options, dataDir: string): void {
  const databasePath = join(dataDir, 'solus.db')
  const snapshotPath = `${databasePath}.seed-tmp`
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  assertNotRunning(dataDir)
  removeDatabase(snapshotPath)

  console.log(`[seed-dev-db] Copying ${options.source} (read-only)...`)
  // SQLite cannot open a WAL database read-only without its -shm file. With no -wal file either,
  // no connection holds the database and the file alone is complete.
  if (!existsSync(`${options.source}-shm`) && !existsSync(`${options.source}-wal`)) {
    copyFileSync(options.source, snapshotPath)
  } else {
    const source = new Database(options.source, { readonly: true })
    try {
      source.run('VACUUM INTO ?', [snapshotPath])
    } finally {
      source.close()
    }
  }

  try {
    const snapshot = new Database(snapshotPath)
    try {
      const tables = new Set(snapshot.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(({ name }) => name))
      snapshot.transaction(() => {
        for (const table of CLEARED_TABLES) if (tables.has(table)) snapshot.run(`DELETE FROM "${table}"`)
        for (const { table, update } of QUIETED_ROWS) if (tables.has(table)) snapshot.run(update)
        const liveHostId = readHostId(options.liveHome)
        if (liveHostId) {
          const devHostId = ensureDevHostId(dataDir)
          for (const table of tables) {
            const columns = snapshot.query<{ name: string }, [string]>('SELECT name FROM pragma_table_info(?)').all(table)
            for (const { name } of columns) {
              if (name.endsWith('host_id')) snapshot.run(`UPDATE "${table}" SET "${name}" = ? WHERE "${name}" = ?`, [devHostId, liveHostId])
            }
          }
        }
      })()
      snapshot.run('PRAGMA journal_mode = WAL')
    } finally {
      snapshot.close()
    }
    assertNotRunning(dataDir)
    ensureDevHostUser(options, dataDir)
    removeDatabase(databasePath)
    renameSync(snapshotPath, databasePath)
    chmodSync(databasePath, 0o600)
  } finally {
    removeDatabase(snapshotPath)
  }
  console.log(`[seed-dev-db] Seeded ${databasePath} (${(statSync(databasePath).size / (1024 * 1024)).toFixed(1)} MB). The server migrates it on start.`)
}

function main(): void {
  const options = parseArgs(process.argv.slice(2))
  const dataDir = process.env.SOLUS_DATA_DIR
  if (!dataDir) throw new Error('Set SOLUS_DATA_DIR to the dev data directory to seed.')
  if (canonical(dataDir) === canonical(options.liveHome)) throw new Error(`Refusing to seed the live data directory ${options.liveHome}.`)
  if (canonical(join(dataDir, 'solus.db')) === canonical(options.source)) throw new Error('The source database is the destination.')

  if (options.ifMissing && existsSync(join(dataDir, 'solus.db'))) return
  if (options.noSeed) {
    if (options.ifMissing) console.log('[seed-dev-db] Seeding skipped; the dev server starts with an empty database.')
    return
  }
  if (!existsSync(options.source)) {
    console.log(`[seed-dev-db] No database at ${options.source}; the dev server starts with an empty database.`)
    return
  }
  const size = statSync(options.source).size
  if (options.ifMissing && size > AUTO_SEED_MAX_BYTES) {
    console.log(`[seed-dev-db] ${options.source} is over 500 MB; skipping the automatic seed. Run \`bun run dev:seed\` to copy it anyway.`)
    return
  }
  seed(options, dataDir)
}

try {
  main()
} catch (error) {
  console.error(`[seed-dev-db] ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
