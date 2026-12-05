import type { BrowserCloseResult } from '@solus/contracts/browser-types'
import type { RunningServer } from '@solus/contracts/running-servers'
import { runningServers } from '../host/running-servers/registry'
import { createLogger } from '../logger'
import { browserRegistry } from './browser-registry'

const log = createLogger('browser', 'served-pages.ts')

const CHECK_INTERVAL_MS = 3000
export const SERVER_RETURN_GRACE_MS = 15_000

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0'])

interface ServedPage {
  sessionId: string
  port: number
  pid: number
  goneAt: number | null
}

export interface ServedPagesDeps {
  servers: () => Promise<RunningServer[]>
  isAlive: (pid: number) => boolean
  pageUrl: (browserPageId: string) => string | null
  close: (browserPageId: string) => Promise<BrowserCloseResult>
  now: () => number
  schedule: (tick: () => Promise<void>, delayMs: number) => () => void
}

export class ServedPages {
  private readonly links = new Map<string, ServedPage>()
  private cancelCheck: (() => void) | null = null

  constructor(private readonly deps: ServedPagesDeps) {}

  async follow(browserPageId: string, url: string, sessionId: string): Promise<void> {
    const port = loopbackPort(url)
    if (port === null) return
    let servers: RunningServer[]
    try { servers = await this.deps.servers() } catch (error) {
      log.warn('browser_served_page_scan_failed', { browserPageId, error: String(error) })
      return
    }
    const server = serverOf(servers, port, sessionId)
    if (!server || this.deps.pageUrl(browserPageId) === null) return
    this.links.set(browserPageId, { sessionId, port, pid: server.process.pid, goneAt: null })
    log.info('browser_served_page_linked', { browserPageId, sessionId, port, pid: server.process.pid })
    this.scheduleCheck()
  }

  private scheduleCheck(): void {
    if (this.cancelCheck || !this.links.size) return
    this.cancelCheck = this.deps.schedule(async () => {
      this.cancelCheck = null
      try { await this.check() } finally { this.scheduleCheck() }
    }, CHECK_INTERVAL_MS)
  }

  private async check(): Promise<void> {
    const expired: [string, ServedPage][] = []
    for (const [browserPageId, link] of this.links) {
      const url = this.deps.pageUrl(browserPageId)
      if (url === null || showsOtherSite(url, link.port)) {
        this.links.delete(browserPageId)
        continue
      }
      if (link.goneAt === null && !this.deps.isAlive(link.pid)) link.goneAt = this.deps.now()
      if (link.goneAt !== null && this.deps.now() - link.goneAt >= SERVER_RETURN_GRACE_MS) expired.push([browserPageId, link])
    }
    if (!expired.length) return
    let servers: RunningServer[]
    try { servers = await this.deps.servers() } catch (error) {
      log.warn('browser_served_page_scan_failed', { error: String(error) })
      return
    }
    for (const [browserPageId, link] of expired) {
      const restarted = serverOf(servers, link.port, link.sessionId)
      if (restarted) {
        link.pid = restarted.process.pid
        link.goneAt = null
        log.info('browser_served_page_relinked', { browserPageId, sessionId: link.sessionId, port: link.port, pid: link.pid })
        continue
      }
      const result = await this.deps.close(browserPageId)
      if (!result.closed) continue
      this.links.delete(browserPageId)
      log.info('browser_served_page_closed', { browserPageId, sessionId: link.sessionId, port: link.port })
    }
  }
}

function loopbackPort(url: string): number | null {
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (!LOOPBACK_HOSTS.has(parsed.hostname)) return null
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  return Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80)
}

function showsOtherSite(url: string, port: number): boolean {
  if (!/^https?:/.test(url)) return false
  return loopbackPort(url) !== port
}

function serverOf(servers: RunningServer[], port: number, sessionId: string): RunningServer | undefined {
  return servers.find((server) => server.startedBy.kind === 'agent'
    && server.startedBy.sessionId === sessionId
    && server.endpoints.some((endpoint) => endpoint.port === port))
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

let served: ServedPages | null = null

export function servedPages(): ServedPages {
  served ??= new ServedPages({
    servers: () => runningServers().list(true),
    isAlive,
    pageUrl: (browserPageId) => browserRegistry().get(browserPageId)?.url ?? null,
    close: (browserPageId) => browserRegistry().close(browserPageId),
    now: Date.now,
    schedule: (tick, delayMs) => {
      const timer = setTimeout(() => void tick(), delayMs)
      timer.unref()
      return () => clearTimeout(timer)
    },
  })
  return served
}
