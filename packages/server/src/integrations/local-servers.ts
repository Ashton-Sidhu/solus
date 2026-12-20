import { basename } from 'node:path'
import { z } from 'zod'
import type { FoundServerList, Integration } from '@solus/contracts/integration-types'
import { loopbackServerPort, type FoundPortPlace, type IntegrationReachable } from '@solus/contracts/integrations/local-servers'
import type { RunningServer, ServerEndpoint } from '@solus/contracts/running-servers'
import type { RunningServerRegistry, RunningServerScan } from '../host/running-servers/registry'
import { createLogger } from '../logger'
import type { IntegrationGateway } from './gateway'

const log = createLogger('integrations', 'local-servers.ts')

const PROBE_TIMEOUT_MS = 1500
const MAX_ANSWER_BYTES = 16 * 1024
const MAX_PROBES = 4
const FRESH_MS = 10_000
const SETTLE_MS = 2000
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1'])
const DISCOVER_BODY = JSON.stringify({
  jsonrpc: '2.0',
  id: 0,
  method: 'server/discover',
  params: { _meta: {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
    'io.modelcontextprotocol/clientInfo': { name: 'solus', version: '1.0.0' },
  } },
})

export type LocalProbeAnswer = { isMcp: true; serverInfo?: FoundPortPlace['serverInfo'] } | { isMcp: false }
export type LocalProbe = (target: URL) => Promise<LocalProbeAnswer>

export interface RunningMcpServer {
  url: string
  place: FoundPortPlace
}

interface Candidate {
  key: string
  server: RunningServer
  endpoint: ServerEndpoint
  origin: string
  paths: string[]
  isTcp: boolean
}

type Verdict =
  | { state: 'checking'; port: number; serverId: string; done: Promise<void> }
  | { state: 'mcp'; port: number; serverId: string; url: string; serverInfo?: FoundPortPlace['serverInfo'] }
  | { state: 'not-mcp'; port: number; serverId: string }

type Scan = { at: number; servers: RunningServer[]; listeningPorts: ReadonlySet<number> } | { at: number; error: string }

interface PortState {
  reachable: IntegrationReachable
  holder: string | null
}

type ServerInfo = NonNullable<FoundPortPlace['serverInfo']>

export interface LocalMcpServersDeps {
  integrations: () => Integration[]
  gateway: Pick<IntegrationGateway, 'invalidate'>
  factsChanged: (integrationId: string) => void
  probe?: LocalProbe
  now?: () => number
}

export class LocalMcpServers {
  private readonly verdicts = new Map<string, Verdict>()
  private tcpFirstSeen = new Map<string, number>()
  private scan: Scan | null = null
  private running = 0
  private readonly queue: Array<() => void> = []
  private registry: Pick<RunningServerRegistry, 'list' | 'observeScans'> | null = null
  private stopObserving: () => void = () => undefined

  constructor(private readonly deps: LocalMcpServersDeps) {}

  follow(registry: Pick<RunningServerRegistry, 'list' | 'observeScans'>): void {
    this.stopObserving()
    this.registry = registry
    this.stopObserving = registry.observeScans((scan) => this.scanned(scan))
  }

  async runningNow(): Promise<{ servers: RunningMcpServer[]; portScan: NonNullable<FoundServerList['portScan']> }> {
    if (!this.registry) return { servers: [], portScan: { state: 'unavailable', reason: 'This host has no list of its running servers.' } }
    if (!this.isFresh()) {
      try {
        await this.registry.list()
      } catch (error) {
        this.scanned({ at: this.now(), error: error instanceof Error ? error.message : String(error) })
      }
    }
    await Promise.all([...this.verdicts.values()].flatMap((verdict) => verdict.state === 'checking' ? [verdict.done] : []))
    const scan = this.scan
    if (!scan || 'error' in scan) return { servers: [], portScan: { state: 'unavailable', reason: scan && 'error' in scan ? scan.error : 'This host did not list its running servers.' } }
    return { servers: this.runningIn(scan.servers), portScan: { state: 'ready' } }
  }

  reachable(integration: Pick<Integration, 'kind' | 'url'>): IntegrationReachable | undefined {
    const port = integration.kind === 'mcp' ? loopbackServerPort(integration.url) : null
    return port === null ? undefined : this.portState(port).reachable
  }

  stop(): void {
    this.stopObserving()
    this.verdicts.clear()
    this.tcpFirstSeen.clear()
  }

  private scanned(scan: RunningServerScan): void {
    const before = this.loopbackStates()
    this.scan = scan
    if (!('error' in scan)) {
      const holders = portHolders(scan.servers)
      for (const [key, verdict] of this.verdicts) {
        const holder = holders.get(verdict.port)
        if (!scan.listeningPorts.has(verdict.port) || (holder && holder !== verdict.serverId)) this.verdicts.delete(key)
      }
      const firstSeen = new Map<string, number>()
      for (const candidate of candidatesOf(scan.servers)) {
        if (this.verdicts.has(candidate.key)) continue
        if (candidate.isTcp) {
          if ([...this.verdicts.values()].some((verdict) => verdict.serverId === candidate.server.serverId && verdict.port === candidate.endpoint.port)) continue
          const since = this.tcpFirstSeen.get(candidate.key) ?? scan.at
          if (scan.at - since < SETTLE_MS) {
            firstSeen.set(candidate.key, since)
            continue
          }
        }
        this.check(candidate)
      }
      this.tcpFirstSeen = firstSeen
    }
    this.followIntegrations(before)
  }

  private followIntegrations(before: Map<string, PortState>): void {
    for (const [integrationId, now] of this.loopbackStates()) {
      const was = before.get(integrationId)
      if (was && was.reachable === now.reachable && was.holder === now.holder) continue
      const cameBack = now.reachable === 'running' && (was?.reachable === 'not-running' || (!!was?.holder && !!now.holder && was.holder !== now.holder))
      if (cameBack) {
        this.deps.gateway.invalidate(integrationId)
        log.info('integration_local_server_back', { integrationId })
      }
      this.deps.factsChanged(integrationId)
    }
  }

  private loopbackStates(): Map<string, PortState> {
    const states = new Map<string, PortState>()
    for (const integration of this.deps.integrations()) {
      const port = integration.kind === 'mcp' ? loopbackServerPort(integration.url) : null
      if (port !== null) states.set(integration.id, this.portState(port))
    }
    return states
  }

  private portState(port: number): PortState {
    const scan = this.scan
    if (!scan || 'error' in scan || !this.isFresh()) return { reachable: 'unknown', holder: null }
    if (!scan.listeningPorts.has(port)) return { reachable: 'not-running', holder: null }
    return { reachable: 'running', holder: portHolders(scan.servers).get(port) ?? null }
  }

  private isFresh(): boolean {
    return this.scan !== null && this.now() - this.scan.at <= FRESH_MS
  }

  private runningIn(servers: RunningServer[]): RunningMcpServer[] {
    return servers.flatMap((server) => server.endpoints.flatMap((endpoint) => {
      const verdict = this.verdicts.get(keyOf(server, endpoint))
      return verdict?.state === 'mcp' ? [{ url: verdict.url, place: placeOf(server, endpoint, verdict.serverInfo) }] : []
    }))
  }

  private check(candidate: Candidate): void {
    const entry: Verdict = { state: 'checking', port: candidate.endpoint.port, serverId: candidate.server.serverId, done: Promise.resolve() }
    this.verdicts.set(candidate.key, entry)
    entry.done = this.verdictOf(candidate).then((verdict) => {
      if (this.verdicts.get(candidate.key) !== entry) return
      this.verdicts.set(candidate.key, verdict)
      log.info('integration_local_server_checked', { port: candidate.endpoint.port, isMcp: verdict.state === 'mcp', isTcp: candidate.isTcp })
    })
  }

  private async verdictOf(candidate: Candidate): Promise<Verdict> {
    const at = { port: candidate.endpoint.port, serverId: candidate.server.serverId }
    for (const path of candidate.paths) {
      const target = new URL(path, candidate.origin)
      const answer = await this.inSlot(() => (this.deps.probe ?? discoverOnLoopback)(target)).catch((): LocalProbeAnswer => ({ isMcp: false }))
      if (answer.isMcp) return { state: 'mcp', ...at, url: target.href, serverInfo: answer.serverInfo }
    }
    return { state: 'not-mcp', ...at }
  }

  private async inSlot<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= MAX_PROBES) await new Promise<void>((resolve) => this.queue.push(resolve))
    this.running++
    try {
      return await work()
    } finally {
      this.running--
      this.queue.shift()?.()
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}

export function sameLocalAddress(a: string, b: string): boolean {
  const port = loopbackServerPort(a)
  if (port === null || port !== loopbackServerPort(b)) return false
  const path = (url: string) => {
    const parsed = new URL(url)
    return `${parsed.pathname.replace(/\/+$/, '') || '/'}${parsed.search}`
  }
  return path(a) === path(b)
}

function candidatesOf(servers: RunningServer[]): Candidate[] {
  return servers.flatMap((server) => server.endpoints.flatMap((endpoint): Candidate[] => {
    if (!LOOPBACK_ADDRESSES.has(endpoint.address) || !URL.canParse(endpoint.url)) return []
    const host = endpoint.address.includes(':') ? `[${endpoint.address}]` : endpoint.address
    const at = { key: keyOf(server, endpoint), server, endpoint, origin: `http://${host}:${endpoint.port}` }
    if (endpoint.response === null) {
      const startedBySolus = server.startedBy.kind === 'agent' || server.startedBy.kind === 'terminal'
      return startedBySolus ? [{ ...at, paths: ['/mcp'], isTcp: true }] : []
    }
    if (endpoint.response.protocol !== 'http') return []
    const named = new URL(endpoint.url)
    const path = `${named.pathname}${named.search}`
    const isPage = endpoint.response.contentType?.toLowerCase().includes('text/html') ?? false
    return [{ ...at, paths: path !== '/' ? [path] : isPage ? ['/mcp'] : ['/mcp', '/'], isTcp: false }]
  }))
}

function keyOf(server: RunningServer, endpoint: ServerEndpoint): string {
  return `${server.serverId}\u0000${endpoint.endpointId}`
}

function portHolders(servers: RunningServer[]): Map<number, string> {
  return new Map(servers.flatMap((server) => server.endpoints.map((endpoint) => [endpoint.port, server.serverId] as const)))
}

function placeOf(server: RunningServer, endpoint: ServerEndpoint, serverInfo: FoundPortPlace['serverInfo']): FoundPortPlace {
  const place: FoundPortPlace = { kind: 'port', runningServerId: server.serverId, endpointId: endpoint.endpointId, port: endpoint.port, processName: server.process.name }
  const folder = server.location.worktreePath ?? server.location.projectRoot
  const checkout = server.location.branch ?? (folder ? basename(folder) : null)
  if (checkout) place.checkout = checkout
  if (serverInfo) place.serverInfo = serverInfo
  if (server.startedBy.kind === 'agent' && server.startedBy.sessionId) place.startedBySessionId = server.startedBy.sessionId
  return place
}

const shortText = z.string().trim().min(1).max(200)
const serverInfoSchema = z.object({ name: shortText, title: shortText.optional().catch(undefined), version: shortText.optional().catch(undefined) })
const solusResourceSchema = z.object({ resource_name: z.literal('Solus'), resource: z.string() })

// A Solus host and each of its dev proxies advertise the same outside-app endpoint.
// Only check the known loopback path, never follow a URL supplied by a listener.
async function isSolusHost(target: URL, challenge: string, signal: AbortSignal): Promise<boolean> {
  const metadata = new URL('/.well-known/oauth-protected-resource/mcp', target.origin)
  if (target.pathname !== '/mcp' || !challenge.includes(`resource_metadata="${metadata.href}"`)) return false
  try {
    const response = await fetch(metadata, { redirect: 'error', credentials: 'omit', signal })
    const body = await readBounded(response, () => false)
    return response.ok && solusResourceSchema.safeParse(JSON.parse(body)).data?.resource === target.href
  } catch {
    return false
  }
}

const jsonRpcAnswerSchema = z.object({
  jsonrpc: z.literal('2.0'),
  result: z.object({ _meta: z.object({ 'io.modelcontextprotocol/serverInfo': serverInfoSchema.optional().catch(undefined) }).optional().catch(undefined) }).optional(),
  error: z.unknown().optional(),
}).refine((answer) => answer.result !== undefined || answer.error !== undefined)

export async function discoverOnLoopback(target: URL): Promise<LocalProbeAnswer> {
  const hostname = target.hostname.replace(/^\[|\]$/g, '')
  if (target.protocol !== 'http:' || !LOOPBACK_ADDRESSES.has(hostname)) return { isMcp: false }
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS)
  try {
    const response = await fetch(target, {
      method: 'POST',
      redirect: 'manual',
      credentials: 'omit',
      signal,
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', 'mcp-method': 'server/discover' },
      body: DISCOVER_BODY,
    })
    const media = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
    if (response.status === 401) {
      await response.body?.cancel().catch(() => undefined)
      const challenge = response.headers.get('www-authenticate') ?? ''
      return { isMcp: /resource_metadata/i.test(challenge) && !await isSolusHost(target, challenge, signal) }
    }
    if (media === 'text/event-stream') {
      const text = await readBounded(response, (sofar) => sofar.includes('data:') && /\r?\n\r?\n/.test(sofar.slice(sofar.indexOf('data:'))))
      return mcpAnswer(jsonRpcAnswerOf(text.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('')))
    }
    const answer = jsonRpcAnswerOf(await readBounded(response, () => false))
    return answer ? mcpAnswer(answer) : { isMcp: false }
  } catch {
    return { isMcp: false }
  }
}

type JsonRpcAnswer = z.infer<typeof jsonRpcAnswerSchema>

function jsonRpcAnswerOf(text: string): JsonRpcAnswer | null {
  try {
    const answer = jsonRpcAnswerSchema.safeParse(JSON.parse(text))
    return answer.success ? answer.data : null
  } catch {
    return null
  }
}

function mcpAnswer(answer: JsonRpcAnswer | null): LocalProbeAnswer {
  const info = answer?.result?._meta?.['io.modelcontextprotocol/serverInfo']
  if (!info) return { isMcp: true }
  const serverInfo: ServerInfo = { name: info.name }
  if (info.title) serverInfo.title = info.title
  if (info.version) serverInfo.version = info.version
  return { isMcp: true, serverInfo }
}

async function readBounded(response: Response, enough: (sofar: string) => boolean): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  try {
    while (text.length < MAX_ANSWER_BYTES && !enough(text)) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return text.slice(0, MAX_ANSWER_BYTES)
}
