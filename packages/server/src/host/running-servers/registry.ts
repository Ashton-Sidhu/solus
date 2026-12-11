import type { RunningServer, StopRunningServerResult } from '@solus/contracts/running-servers'
import { ServerDiscovery } from './discovery'

const REFRESH_MS = 3000
const IDLE_REFRESH_MS = 10_000
const MIN_VISIBLE_AGE_MS = 15_000

export type RunningServerScan = { at: number; servers: RunningServer[]; listeningPorts: ReadonlySet<number> } | { at: number; error: string }

export interface RunningServerRegistryDeps {
  discovery: Pick<ServerDiscovery, 'discover' | 'identityMatches' | 'stopJob' | 'checkoutRoots'> & Partial<Pick<ServerDiscovery, 'listeningPorts'>>
  publish: (clientIds: string[], servers: RunningServer[], error: string | null) => void
  now: () => number
  schedule: (tick: () => Promise<void>, delayMs: number) => () => void
}

export class RunningServerRegistry {
  private readonly subscribers = new Map<string, { paths: string[] }>()
  private servers: RunningServer[] = []
  private watchedServers: RunningServer[] = []
  private watchedSignature = ''
  private firstSeenByPort = new Map<string, number>()
  private inFlight: Promise<RunningServer[]> | null = null
  private timer: (() => void) | null = null
  private scannedAt = -Infinity
  private unchangedScans = 0
  private generation = 0
  private readonly scanObservers = new Set<(scan: RunningServerScan) => void>()

  constructor(private readonly deps: RunningServerRegistryDeps) {}

  async list(force = false): Promise<RunningServer[]> {
    if (this.inFlight) return this.inFlight
    if (!force && this.deps.now() - this.scannedAt < REFRESH_MS) return this.servers
    const generation = this.generation
    this.inFlight = this.deps.discovery.discover([...new Set([...this.subscribers.values()].flatMap((watch) => watch.paths))]).then((servers) => {
      if (generation !== this.generation) return servers
      this.scannedAt = this.deps.now()
      this.servers = servers
      this.observed({ at: this.scannedAt, servers, listeningPorts: this.deps.discovery.listeningPorts?.() ?? new Set(servers.flatMap((server) => server.endpoints.map((endpoint) => endpoint.port))) })
      this.updateWatchedServers(servers, this.scannedAt)
      return servers
    }).finally(() => { this.inFlight = null })
    return this.inFlight
  }

  async watch(clientId: string, paths: string[] = []): Promise<RunningServer[]> {
    const changed = JSON.stringify(this.subscribers.get(clientId)?.paths ?? []) !== JSON.stringify(paths)
    this.subscribers.set(clientId, { paths })
    if (changed) this.unchangedScans = 0
    if (changed && this.inFlight) await this.inFlight
    try {
      await this.list(changed)
      return this.watchedServers
    } finally { this.schedule() }
  }

  private updateWatchedServers(servers: RunningServer[], scannedAt: number): void {
    const firstSeenByPort = new Map<string, number>()
    this.watchedServers = servers.flatMap((server) => {
      const endpoints = server.endpoints.filter((endpoint) => {
        const key = `${server.serverId}:${endpoint.port}`
        const firstSeen = this.firstSeenByPort.get(key) ?? scannedAt
        firstSeenByPort.set(key, firstSeen)
        return endpoint.response !== null || scannedAt - firstSeen >= MIN_VISIBLE_AGE_MS
      })
      if (!endpoints.length) return []
      return [endpoints.length === server.endpoints.length ? server : { ...server, endpoints }]
    })
    this.firstSeenByPort = firstSeenByPort
    const signature = JSON.stringify(this.watchedServers)
    if (signature !== this.watchedSignature) {
      this.watchedSignature = signature
      this.unchangedScans = 0
      this.deps.publish([...this.subscribers.keys()], this.watchedServers, null)
    } else {
      this.unchangedScans += 1
    }
  }

  unwatch(clientId: string): void {
    this.subscribers.delete(clientId)
    if (!this.subscribers.size && this.timer) {
      this.timer()
      this.timer = null
    }
  }

  stop(): void {
    this.generation++
    this.subscribers.clear()
    if (this.timer) this.timer()
    this.timer = null
  }

  async stopServer(serverId: string): Promise<StopRunningServerResult> {
    const selected = this.servers.find((server) => server.serverId === serverId)
    if (!selected) return { status: 'already-exited' }
    if (!selected.actions.canStop) return { status: 'refused', reason: 'not-permitted' }
    const current = await this.list(true)
    const server = current.find((candidate) => candidate.serverId === serverId)
    if (!server) return current.some((candidate) => candidate.process.pid === selected.process.pid)
      ? { status: 'refused', reason: 'identity-changed' }
      : { status: 'already-exited' }
    if (!server.actions.canStop || !await this.deps.discovery.identityMatches(server)) return { status: 'refused', reason: 'identity-changed' }
    const result = await this.deps.discovery.stopJob(server)
    this.scannedAt = -Infinity
    await this.list(true)
    return result
  }

  observeScans(observer: (scan: RunningServerScan) => void): () => void {
    this.scanObservers.add(observer)
    return () => { this.scanObservers.delete(observer) }
  }

  private observed(scan: RunningServerScan): void {
    for (const observer of this.scanObservers) observer(scan)
  }

  checkoutRoots(paths: string[]) { return this.deps.discovery.checkoutRoots(paths) }

  identityMatches(server: RunningServer): Promise<boolean> { return this.deps.discovery.identityMatches(server) }

  private schedule(): void {
    if (this.timer || !this.subscribers.size) return
    const delayMs = this.unchangedScans >= 2 ? IDLE_REFRESH_MS : REFRESH_MS
    this.timer = this.deps.schedule(async () => {
      this.timer = null
      await this.tick()
    }, delayMs)
  }

  private async tick(): Promise<void> {
    if (!this.subscribers.size) return
    try { await this.list(true) } catch (error) {
      this.watchedSignature = ''
      this.observed({ at: this.deps.now(), error: error instanceof Error ? error.message : 'Cannot scan running servers.' })
      this.deps.publish([...this.subscribers.keys()], [], error instanceof Error ? error.message : 'Cannot scan running servers.')
    } finally { this.schedule() }
  }
}

let registry: RunningServerRegistry | null = null
export function initRunningServers(publish: RunningServerRegistryDeps['publish'], runAsHost: <Result>(operation: () => Promise<Result>) => Promise<Result>): RunningServerRegistry {
  registry?.stop()
  const discovery = new ServerDiscovery()
  registry = new RunningServerRegistry({
    discovery: {
      discover: (paths) => runAsHost(() => discovery.discover(paths)),
      checkoutRoots: (paths) => runAsHost(() => discovery.checkoutRoots(paths)),
      listeningPorts: () => discovery.listeningPorts(),
      identityMatches: (server) => runAsHost(() => discovery.identityMatches(server)),
      stopJob: (server) => runAsHost(() => discovery.stopJob(server)),
    }, publish,
    now: Date.now,
    schedule: (tick, delayMs) => {
      const timer = setTimeout(() => void tick(), delayMs)
      timer.unref()
      return () => clearTimeout(timer)
    },
  })
  return registry
}
export function runningServers(): RunningServerRegistry {
  if (!registry) throw new Error('Running server discovery is not initialized')
  return registry
}
