import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createLogger } from '../logger'
import { resolveResourceMonitorPath } from '../host/resource-monitor'

const log = createLogger('ProcessTree', 'process-tree.ts')
const STOP_GRACE_MS = 3_000
const WINDOWS_READY_LIMIT_MS = 1_000

const startWindows = new WeakMap<ChildProcess, { after: number; before: number }>()

export function startOwned<Child extends ChildProcess>(start: () => Child): Child {
  const after = Date.now()
  const child = start()
  startWindows.set(child, { after, before: Date.now() })
  return child
}

function parseDescendantGroups(table: string, rootPid: number): Set<number> {
  const groupOf = new Map<number, number>()
  const childrenOf = new Map<number, number[]>()
  for (const line of table.split('\n')) {
    const [pid, ppid, pgid] = line.trim().split(/\s+/).map(Number)
    if (!pid || !pgid) continue
    groupOf.set(pid, pgid)
    const children = childrenOf.get(ppid) ?? []
    children.push(pid)
    childrenOf.set(ppid, children)
  }
  const groups = new Set<number>()
  const pending = [rootPid]
  for (let pid = pending.pop(); pid !== undefined; pid = pending.pop()) {
    const group = groupOf.get(pid)
    if (group) groups.add(group)
    pending.push(...(childrenOf.get(pid) ?? []))
  }
  const ownGroup = groupOf.get(process.pid)
  if (ownGroup !== undefined) groups.delete(ownGroup)
  groups.delete(1)
  return groups
}

export function descendantGroups(rootPid: number): Set<number> {
  const table = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8' })
  return parseDescendantGroups(table, rootPid)
}

function signalGroups(groups: Set<number>, signal: NodeJS.Signals): void {
  for (const group of groups) {
    try { process.kill(-group, signal) } catch {}
  }
}

/**
 * Ends the hidden processes that a stopped agent leaves on Windows, after the agent itself exits.
 * Resolves when the helper holds the tree, so the caller can then stop the agent.
 */
export function endWindowsTreeAfterExit(child: ChildProcess): Promise<void> {
  const pid = child.pid
  const started = startWindows.get(child)
  const helper = resolveResourceMonitorPath()
  if (pid === undefined || !started || child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  if (!helper) {
    log.warn('windows_process_tree_helper_missing', { pid })
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    // Detached: the cleanup continues when the host quits.
    const run = spawn(helper, ['--end-tree', String(pid), String(started.after), String(started.before)], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, detached: true })
    const timer = setTimeout(resolve, WINDOWS_READY_LIMIT_MS)
    const ready = () => {
      clearTimeout(timer)
      resolve()
    }
    let output = ''
    run.stdout.setEncoding('utf8')
    run.stdout.on('data', (chunk: string) => {
      output += chunk
      ready()
    })
    run.once('error', (error) => {
      log.warn('windows_process_tree_failed', { pid, error: error.message })
      ready()
    })
    run.once('close', (code) => {
      ready()
      const ended = Number(/^ended (\d+)$/m.exec(output)?.[1])
      if (code !== 0) log.warn('windows_process_tree_failed', { pid, code })
      else if (ended) log.info('windows_process_tree_ended', { pid, ended })
    })
    run.unref()
  })
}

export function endTreeAfterExit(child: ChildProcess, graceMs = STOP_GRACE_MS): void {
  const pid = child.pid
  if (process.platform === 'win32' || pid === undefined || child.exitCode !== null || child.signalCode !== null) return
  let groups: Set<number> | null = null
  let exited = false
  const terminate = () => {
    if (!groups || !exited) return
    const targets = groups
    groups = null
    signalGroups(targets, 'SIGTERM')
    setTimeout(() => signalGroups(targets, 'SIGKILL'), graceMs).unref()
  }
  child.once('exit', () => {
    exited = true
    terminate()
  })
  execFile('ps', ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8' }, (error, stdout) => {
    if (error) {
      log.warn('process_tree_read_failed', { pid, error: error.message })
      return
    }
    groups = parseDescendantGroups(stdout, pid)
    terminate()
  })
}
