import { execFile, execFileSync, type ChildProcess } from 'node:child_process'
import { createLogger } from '../logger'

const log = createLogger('ProcessTree', 'process-tree.ts')
const STOP_GRACE_MS = 3_000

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
