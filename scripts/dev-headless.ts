import { spawn, type ChildProcess } from 'child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { createServer } from 'net'
import { dirname, join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { z } from 'zod'
import { bundleServerEntry } from './package-server'

const repoRoot = resolve(import.meta.dir, '..')
const devHome = resolve(process.env.SOLUS_DEV_HOME ?? join(repoRoot, '.solus-dev'))
const dataDir = join(devHome, 'headless')
const hostDir = join(devHome, 'host')
const stateFile = join(devHome, 'headless.json')
const children: ChildProcess[] = []
const LIFETIME_HOURS = 4

const serverLockSchema = z.object({ pid: z.number().int(), port: z.number().int() })

function log(message: string): void {
  console.log(`[dev:headless] ${message}`)
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = z.object({ port: z.number() }).parse(server.address())
      server.close(() => resolvePort(address.port))
    })
  })
}

function start(args: string[], env: NodeJS.ProcessEnv, logFile?: string): void {
  if (stopping) throw new Error('The launcher is stopping.')
  const guard = pathToFileURL(join(import.meta.dir, 'dev-headless-child.mjs')).href
  const child = spawn('node', ['--import', guard, ...args], {
    cwd: logFile ? repoRoot : join(repoRoot, 'apps/client'),
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  children.push(child)
  const prefix = `[${logFile ? 'host' : 'client'}] `
  const forward = (chunk: Buffer) => {
    if (logFile) writeFileSync(logFile, chunk, { flag: 'a' })
    else process.stdout.write(chunk.toString().replace(/^(?=.)/gm, prefix))
  }
  child.stdout?.on('data', forward)
  child.stderr?.on('data', forward)
  child.once('exit', (code) => {
    log(`${prefix.trim()} exited (${code ?? 'signal'})`)
    shutdown(code ?? 1)
  })
}

let stopping = false
function shutdown(code: number): void {
  if (stopping) return
  stopping = true
  rmSync(stateFile, { force: true })
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
  setTimeout(() => process.exit(code), 3_000).unref()
}

async function waitForHost(timeoutMs: number): Promise<number> {
  const deadline = Date.now() + timeoutMs
  const lockFile = join(dataDir, 'server.lock')
  while (Date.now() < deadline) {
    const lock = existsSync(lockFile) ? serverLockSchema.safeParse(JSON.parse(readFileSync(lockFile, 'utf-8'))) : null
    if (lock?.success && children[0]?.pid === lock.data.pid) {
      const healthy = await fetch(`http://127.0.0.1:${lock.data.port}/health`).then((response) => response.ok, () => false)
      if (healthy) return lock.data.port
    }
    await Bun.sleep(100)
  }
  throw new Error(`The host did not become healthy within ${timeoutMs / 1000}s. See ${join(devHome, 'headless-host.log')}.`)
}

async function main(): Promise<void> {
  const startedAt = Date.now()
  const args = process.argv.slice(2)
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })

  const seed = Bun.spawnSync(['bun', join(repoRoot, 'scripts', 'seed-dev-db.ts'), '--if-missing', ...args], {
    env: { ...process.env, SOLUS_DATA_DIR: dataDir },
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (seed.exitCode !== 0) process.exit(seed.exitCode ?? 1)

  await bundleServerEntry(join(repoRoot, 'apps', 'standalone-server', 'src', 'index.ts'), join(hostDir, 'standalone.js'))
  rmSync(join(hostDir, 'drizzle'), { recursive: true, force: true })
  cpSync(join(repoRoot, 'packages', 'server', 'drizzle'), join(hostDir, 'drizzle'), { recursive: true })

  const hostLog = join(devHome, 'headless-host.log')
  rmSync(hostLog, { force: true })
  start([join(hostDir, 'standalone.js'), '--data-dir', dataDir], {
    SOLUS_DATA_DIR: dataDir,
    SOLUS_PORT: '0',
    SOLUS_SECRET_STORE: 'file',
    SOLUS_ISOLATED_DEV: '1',
    SOLUS_NO_LAN_DISCOVERY: '1',
  }, hostLog)
  const hostPort = await waitForHost(30_000)
  const hostUrl = `http://127.0.0.1:${hostPort}`

  const clientPort = await freePort()
  const clientUrl = `http://127.0.0.1:${clientPort}`
  const vite = join(dirname(import.meta.resolveSync('vite/package.json')), 'bin/vite.js')
  start([vite, 'dev', '--host', '127.0.0.1', '--port', String(clientPort), '--strictPort'], { SOLUS_DEV_HOST: hostUrl })
  for (let i = 0; i < 300; i++) {
    if (await fetch(clientUrl).then((response) => response.ok, () => false)) break
    await Bun.sleep(100)
  }

  if (stopping) return
  writeFileSync(stateFile, JSON.stringify({ pid: process.pid, hostUrl, clientUrl, dataDir }, null, 2))
  log(`ready in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`)
  log(`client ${clientUrl}  (open this; it proxies the host)`)
  log(`host   ${hostUrl}  data ${dataDir}  log ${hostLog}`)
  log(`stops in ${LIFETIME_HOURS} hours; run it again to continue with the same data`)
  setTimeout(() => {
    log(`stopped after ${LIFETIME_HOURS} hours`)
    shutdown(0)
  }, LIFETIME_HOURS * 60 * 60 * 1_000).unref()
}

const launcherPid = process.ppid
setInterval(() => {
  if (process.ppid !== launcherPid) shutdown(0)
}, 1_000).unref()

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => shutdown(0))

main().catch((error) => {
  console.error(`[dev:headless] ${error instanceof Error ? error.message : String(error)}`)
  shutdown(1)
})
