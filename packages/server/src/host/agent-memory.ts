import { execFile, type ChildProcess } from 'node:child_process'
import { z } from 'zod'
import type { AgentId, SessionRecord } from '@solus/contracts/types'
import type { HostMemoryReading } from '@solus/contracts/host-resources'
import { resolveResourceMonitorPath } from './resource-monitor'

interface AgentRoot {
  provider: AgentId
  sessionId?: string
  registeredAt: number
}

const roots = new Map<number, AgentRoot & { child: ChildProcess }>()

export function trackAgentProcess(child: ChildProcess, provider: AgentId, sessionId?: string): void {
  const pid = child.pid
  if (process.platform !== 'darwin' || !pid) return
  const previous = roots.get(pid)
  if (previous?.child === child) {
    if (previous.sessionId !== sessionId) previous.sessionId = undefined
    return
  }
  const root = { child, provider, sessionId, registeredAt: Date.now() }
  roots.set(pid, root)
  const release = () => {
    if (roots.get(pid) === root) roots.delete(pid)
  }
  child.once('exit', release)
  child.once('close', release)
}

const footprints = z.array(z.object({
  pid: z.int().positive(),
  ppid: z.int().nonnegative(),
  startedAt: z.int().positive(),
  bytes: z.int().nonnegative(),
}))

interface AgentMemory {
  provider: AgentId
  sessionId?: string
  bytes: number
}

export interface SolusFootprint {
  totalBytes: number
  agentBytes: number
  agents: AgentMemory[]
}

export function sumFootprints(rows: z.output<typeof footprints>, hostPid: number, agents: ReadonlyMap<number, AgentRoot>): SolusFootprint | null {
  if (rows[0]?.pid !== hostPid || !rows[0].bytes) return null
  const owners = new Map<number, AgentMemory | null>()
  const groups = new Map<string, AgentMemory>()
  let totalBytes = 0
  let agentBytes = 0
  for (const { pid, ppid, startedAt, bytes } of rows) {
    if (owners.has(pid) || (pid !== hostPid && !owners.has(ppid))) continue
    let owner = owners.get(ppid) ?? null
    const root = agents.get(pid)
    if (pid !== hostPid && root && startedAt <= root.registeredAt) {
      const { provider, sessionId } = root
      const key = provider + ':' + (sessionId ?? '')
      owner = groups.get(key) ?? { provider, sessionId, bytes: 0 }
      groups.set(key, owner)
    }
    owners.set(pid, owner)
    totalBytes += bytes
    if (owner) {
      owner.bytes += bytes
      agentBytes += bytes
    }
  }
  const largest = [...groups.values()].filter((agent) => agent.bytes > 0).sort((a, b) => b.bytes - a.bytes).slice(0, 3)
  return { totalBytes, agentBytes, agents: largest }
}

export async function readSolusFootprint(): Promise<SolusFootprint | null> {
  const path = resolveResourceMonitorPath()
  if (!path) return null
  const snapshot = new Map(roots)
  const output = await new Promise<string>((resolve) => {
    execFile(path, ['--footprints'], { timeout: 1_500, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      resolve(error ? '' : stdout)
    }).stdin?.end()
  })
  if (!output) return null
  for (const [pid, root] of snapshot) if (roots.get(pid) !== root) snapshot.delete(pid)
  return sumFootprints(footprints.parse(JSON.parse(output)), process.pid, snapshot)
}

export type VisibleSessions = (ids: string[]) => Promise<ReadonlyMap<string, Pick<SessionRecord, 'provider' | 'runnerHostId' | 'customTitle' | 'title'>>>

function estimate(bytes: number): number {
  const step = 16 * 1024 ** 2
  return Math.round(bytes / step) * step || bytes
}

export async function visibleFootprint(usage: SolusFootprint, readSessions?: VisibleSessions): Promise<HostMemoryReading['solus']> {
  const ids = usage.agents.flatMap(({ sessionId }) => sessionId ? [sessionId] : [])
  const records = ids.length ? await readSessions?.(ids).catch(() => null) : null
  return {
    totalBytes: estimate(usage.totalBytes),
    agentBytes: estimate(usage.agentBytes),
    agents: usage.agents.map(({ provider, bytes, sessionId }) => {
      const record = sessionId && records?.get(sessionId)
      const title = record && (record.customTitle || record.title)?.trim()
      const session = sessionId && record && title && record.provider === provider && !record.runnerHostId
        ? { id: sessionId, title: title.slice(0, 120) } : undefined
      return { provider, bytes: estimate(bytes), session }
    }),
  }
}
