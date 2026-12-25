import { spawn as nodeSpawn, spawnSync, type ChildProcess } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createLogger } from '../../../logger'
import { resolveHomePath } from '../../../platform/paths'
import { launchedProcess, memberUserOfCommand, type ProcessUser } from '../../../cli-env'
import { endWindowsTreeAfterExit, startOwned } from '../../../platform/process-tree'

const log = createLogger('AcpBackend', 'acp-process.ts')

const TEMP_PREFIX = 'run-'
const STOP_GRACE_MS = 2_000

export type SpawnAgent = (file: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => ChildProcess

export const defaultSpawn: SpawnAgent = (file, args, options) => startOwned(() => nodeSpawn(file, args, {
  cwd: resolveHomePath(options.cwd),
  env: options.env,
  stdio: ['pipe', 'pipe', 'pipe'],
  detached: process.platform !== 'win32',
  windowsHide: true,
}))

function removeTemp(folder: string): void {
  void rm(folder, { recursive: true, force: true }).catch((error: Error) => log.warn('acp_temp_remove_failed', { folder, error: error.message }))
}

export function sweepLeftoverTemp(root: string, sweptRoots: Set<string>): void {
  if (sweptRoots.has(root)) return
  sweptRoots.add(root)
  let entries: string[]
  try {
    entries = readdirSync(root)
  } catch {
    return
  }
  for (const entry of entries) if (entry.startsWith(TEMP_PREFIX)) removeTemp(join(root, entry))
}

export function stderrSummary(lines: string[]): string {
  const tail = lines.slice(-3).join('\n').trim()
  return tail ? `\n${tail}` : ''
}

function signalAsMember(user: ProcessUser, group: number, name: NodeJS.Signals): void {
  const run = launchedProcess({ env: { PATH: '/usr/local/bin:/usr/bin:/bin' }, user }, 'kill', [`-${name.replace(/^SIG/, '')}`, '--', `-${group}`])
  const result = spawnSync(run.file, run.args, { env: run.env, stdio: 'ignore', timeout: 5_000 })
  if (result.status !== 0 && result.status !== 1) log.warn('acp_member_signal_failed', { group, signal: name, status: result.status, error: result.error?.message ?? null })
}

export function stopChild(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return
  if (process.platform === 'win32') {
    // Windows ends the agent at once, so the helper must hold its commands first.
    void endWindowsTreeAfterExit(child).then(() => signalChild(child))
    return
  }
  signalChild(child)
}

function signalChild(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return
  const member = memberUserOfCommand(child.spawnargs ?? [])
  const signal = (name: NodeJS.Signals) => {
    if (process.platform !== 'win32' && child.pid) {
      if (member) return signalAsMember(member, child.pid, name)
      try { process.kill(-child.pid, name); return } catch {  }
    }
    child.kill(name)
  }
  child.stdin?.end()
  signal('SIGTERM')
  const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) signal('SIGKILL') }, STOP_GRACE_MS)
  timer.unref?.()
}
