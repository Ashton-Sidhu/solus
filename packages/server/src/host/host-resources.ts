import { execFile } from 'node:child_process'
import { readFile, statfs } from 'node:fs/promises'
import { cpus, freemem, totalmem } from 'node:os'
import type { HostDiskSpace, HostResources } from '@solus/contracts/host-resources'
import { solusDir } from '../platform/paths'

const READ_TTL_MS = 5_000
const CPU_WINDOW_MS = 200
const VM_STAT_TIMEOUT_MS = 1_000

export interface CpuCounters {
  idle: number
  total: number
  count: number
}

export function readCpuCounters(): CpuCounters {
  const list = cpus()
  let idle = 0
  let total = 0
  for (const { times } of list) {
    idle += times.idle
    total += times.user + times.nice + times.sys + times.idle + times.irq
  }
  return { idle, total, count: list.length }
}

export function cpuUtilizationBetween(before: CpuCounters, after: CpuCounters): number | null {
  const total = after.total - before.total
  const idle = after.idle - before.idle
  if (before.count !== after.count || total <= 0 || idle < 0) return null
  return Math.min(1, Math.max(0, 1 - idle / total))
}

export function linuxAvailableMemory(meminfo: string): number | null {
  const kilobytes = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo)?.[1]
  return kilobytes ? Number(kilobytes) * 1024 : null
}

export function darwinAvailableMemory(output: string): number | null {
  const pageSize = /page size of (\d+) bytes/.exec(output)?.[1]
  const free = /^Pages free:\s+(\d+)\./m.exec(output)?.[1]
  const inactive = /^Pages inactive:\s+(\d+)\./m.exec(output)?.[1]
  const speculative = /^Pages speculative:\s+(\d+)\./m.exec(output)?.[1]
  if (!pageSize || !free || !inactive || !speculative) return null
  const available = (Number(free) + Number(inactive) + Number(speculative)) * Number(pageSize)
  return Number.isSafeInteger(available) && Number(pageSize) > 0 ? available : null
}

function vmStat(): Promise<string> {
  return new Promise((resolve) => {
    execFile('/usr/bin/vm_stat', { timeout: VM_STAT_TIMEOUT_MS }, (error, stdout) => resolve(error ? '' : stdout))
  })
}

export async function readAvailableMemory(): Promise<number> {
  const fallback = freemem()
  if (process.platform === 'linux') return linuxAvailableMemory(await readFile('/proc/meminfo', 'utf8').catch(() => '')) ?? fallback
  if (process.platform === 'darwin') return darwinAvailableMemory(await vmStat()) ?? fallback
  return fallback
}

export function diskSpaceOf(stats: { bavail: number; blocks: number; bsize: number }): HostDiskSpace | null {
  const availableBytes = stats.bavail * stats.bsize
  const totalBytes = stats.blocks * stats.bsize
  if (!Number.isSafeInteger(availableBytes) || !Number.isSafeInteger(totalBytes) || totalBytes <= 0) return null
  return { availableBytes: Math.max(0, Math.min(availableBytes, totalBytes)), totalBytes }
}

let pendingDisk: Promise<HostDiskSpace | null> | undefined

export function readDiskSpace(): Promise<HostDiskSpace | null> {
  pendingDisk ??= new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 1000)
    void statfs(solusDir()).then((stats) => resolve(diskSpaceOf(stats)), () => resolve(null)).finally(() => {
      clearTimeout(timer)
      pendingDisk = undefined
    })
  })
  return pendingDisk
}

async function sampleHostResources(): Promise<HostResources> {
  const before = readCpuCounters()
  await new Promise((resolve) => setTimeout(resolve, CPU_WINDOW_MS))
  const after = readCpuCounters()
  const totalMemoryBytes = totalmem()
  const disk = await readDiskSpace()
  return {
    sampledAt: Date.now(),
    cpuUtilization: cpuUtilizationBetween(before, after),
    cpuCount: after.count,
    availableMemoryBytes: Math.min(totalMemoryBytes, Math.max(0, await readAvailableMemory())),
    totalMemoryBytes,
    disk,
  }
}

export class HostResourceReader {
  private cached: { at: number; value: HostResources } | null = null
  private pending: Promise<HostResources> | null = null

  constructor(
    private readonly sample: () => Promise<HostResources> = sampleHostResources,
    private readonly now: () => number = () => performance.now(),
  ) {}

  read(): Promise<HostResources> {
    if (this.cached && this.now() - this.cached.at < READ_TTL_MS) return Promise.resolve(this.cached.value)
    this.pending ??= this.sample()
      .then((value) => {
        this.cached = { at: this.now(), value }
        return value
      })
      .finally(() => { this.pending = null })
    return this.pending
  }
}
