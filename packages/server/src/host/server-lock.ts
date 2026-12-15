import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import { connect } from 'net'
import { join } from 'path'
import { z } from 'zod'
import { solusDir } from '../platform/paths'
import { createLogger } from '../logger'

const log = createLogger('main', 'server-lock')

export interface ServerLock {
  pid: number
  port: number
  host: string
  startedAt: number
}

const serverLockSchema = z.object({
  pid: z.number().int().positive(),
  port: z.number().int().positive().max(65535),
  host: z.string(),
  startedAt: z.number(),
}).strict()

function lockFile(): string {
  return join(solusDir(), 'server.lock')
}

function readLock(): ServerLock | null {
  if (!existsSync(lockFile())) return null
  try {
    return serverLockSchema.parse(JSON.parse(readFileSync(lockFile(), 'utf-8')))
  } catch {
    return null
  }
}

function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch { return false }
}

function portAccepts(host: string, port: number, timeoutMs = 1000): Promise<boolean> {
  const target = host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host
  return new Promise((resolve) => {
    const socket = connect({ host: target, port })
    const done = (accepted: boolean) => { socket.destroy(); resolve(accepted) }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

export async function otherServerOnDataFolder(): Promise<ServerLock | null> {
  const existing = readLock()
  if (!existing || existing.pid === process.pid || !isAlive(existing.pid)) return null
  return (await portAccepts(existing.host, existing.port)) ? existing : null
}

export function dataFolderInUseMessage(owner: ServerLock): string {
  return `Another Solus server (process ${owner.pid}, port ${owner.port}) is using this data folder. `
    + 'Stop that server, or start this one with SOLUS_DATA_DIR set to another folder.'
}

export function acquireLock(host: string, port: number): { release(): void } | null {
  const stateDir = solusDir()
  if (!existsSync(stateDir)) mkdirSync(stateDir, { recursive: true })

  const existing = readLock()
  if (existing && isAlive(existing.pid)) {
    log.warn('solus_already_running', { pid: existing.pid, host: existing.host, port: existing.port })
    return null
  }

  const body: ServerLock = { pid: process.pid, port, host, startedAt: Date.now() }
  writeFileSync(lockFile(), JSON.stringify(body, null, 2), { mode: 0o600 })

  let released = false
  return {
    release: () => {
      if (released) return
      released = true
      try { if (existsSync(lockFile())) unlinkSync(lockFile()) } catch {}
    },
  }
}
