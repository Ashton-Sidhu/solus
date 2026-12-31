import { createHash, randomBytes } from 'crypto'
import type { IncomingMessage, Server as HttpServer, ServerResponse } from 'http'
import type { Duplex } from 'stream'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { logClientRequest, type CallerCtx, type RpcInvocationArgs, type RpcInvocationResult, type SolusServer } from './server'
import type { ClientEventRegistry } from './events/client-event-registry'
import type { HostEvent } from '@solus/contracts/host-events'
import type { BrowserFrameHeader } from '@solus/contracts/browser-types'
import type { BrowserFrameChannel } from '../browser/browser-frame-channel'
import { RpcAccessError } from '../admission/access-policy'
import { PlaneDisabledError } from '../host/roles'
import { GithubConnectionRequiredError } from '../providers/github/connection-required'
import { RequestNotAnswerableError } from '../execution/sessions/pending-input'
import { WorkMovedError } from '../data/works/work'
import { ShareAccessError } from '../sharing/share-manager'
import { SeatRequiredError } from '../execution/seats/seat-manager'
import { TurnRefusedError } from '../execution/sessions/turn-refusal'
import { PolicyRefusedError } from '../host/policy/host-policy-store'
import { WorkspacePreparingError } from '../host/member-users'
import { CREDENTIAL_FREE_PRINCIPAL, principalExpiresAt, principalSchema, renewalExpiry, standingOf, type Principal } from '../admission/principal'
import { admissionRefusalMessage, type Admission, type Doors } from '../admission/doors'
import {
  CLIENT_MESSAGE_MAX_BYTES,
  clientFrameSchema,
  encodeBrowserFrame,
  HELLO_MAX_BYTES,
  HOST_SOCKET_CLOSE,
  HOST_SOCKET_PATH,
  HOST_SOCKET_PING_INTERVAL_MS,
  HOST_SOCKET_PING_TIMEOUT_MS,
  HOST_SOCKET_PROTOCOL_VERSION,
  splitTextFrame,
  type ClientFrame,
  type EventResume,
  type HelloFrame,
  type HostSocketRefusalCode,
  type ServerFrameInput,
} from '@solus/contracts/host-socket'
import type { TokenVerdict } from '../admission/access-tokens'
import { createLogger } from '../logger'
import { ResponseReceiptBudget, ResponseReceiptCache } from './response-receipt-cache'
import type { z } from 'zod'
import { couldBeForgedByWebPage, isDirectConnection, isProxiedRequest } from './web-page-requests'
import { refuseUpgrade } from './upgrade-refusal'

const log = createLogger('main', 'ws-transport')
const STREAM_TTL_MS = 6 * 60_000
const PAGE_GONE_CLOSE_CODE = 1001
const MAX_REPLAY_EVENTS = 5_000
const HELLO_TIMEOUT_MS = 30_000
const RESTART_CLOSE_TIMEOUT_MS = 1_000
export const FRAME_COMPRESSION_OPTIONS = { threshold: 1024 } as const

interface WsRequest {
  id: string
  method: string
  args: RpcInvocationArgs
}

interface WsResponse {
  result?: RpcInvocationResult
  error?: { message: string; code?: string }
}

interface WebSocketTransport {
  close: (options?: { isRestarting?: boolean }) => void
  sessions: Map<string, ClientSession>
  handleUpgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void
  disconnectWhere: (predicate: (principal: Principal) => boolean, reason: string) => number
  /** Answers until the client expires, because events wait for a client that may reconnect. */
  principalOf: (clientId: string) => Principal | null
  request: <Payload, Answer>(clientId: string, event: string, payload: Payload, answer: z.ZodType<Answer>, timeoutMs: number) => Promise<Answer>
}

const VIA_TUNNEL_HEADER = 'x-solus-via-tunnel'

interface ClientSession {
  id: string
  clientId: string
  socket: WebSocket
  deviceId: string | null
  deviceLabel: string
  principal: Principal
  isActingHost: boolean
  connectedAt: number
  end: (reason: string) => void
}

interface UpgradeFacts {
  address: string | undefined
  viaTunnel: boolean
  isDirectConnection: boolean
  couldBeForgedByWebPage: boolean
}

interface Connection {
  ws: WebSocket
  sendingFrame?: boolean
  waitingFrames?: Map<string, { header: BrowserFrameHeader; data: Uint8Array }>
  facts: UpgradeFacts
  state: 'awaiting-hello' | 'admitting' | 'admitted' | 'closed'
  lastInboundAt: number
  joinsFrameParts: boolean
  ctx: CallerCtx | null
  // oxlint-disable-next-line anti-slop/no-unknown-parameters
  pending: Map<string, { resolve: (answer: unknown) => void; reject: (error: Error) => void }>
  onClosed: Array<(reason: string, code: number) => void>
  connectedAt: number
}

const serializedEventPayloads = new WeakMap<HostEvent, string>()

function serializedEventPayload(event: HostEvent): string {
  let json = serializedEventPayloads.get(event)
  if (json === undefined) {
    json = JSON.stringify(event)
    serializedEventPayloads.set(event, json)
  }
  return json
}

class ClientEventLog {
  readonly epoch = randomBytes(8).toString('hex')
  private seq = 0
  private readonly entries: Array<{ seq: number; at: number; frame: string }> = []

  get lastSeq(): number {
    return this.seq
  }

  append(event: HostEvent): string {
    const seq = ++this.seq
    const frame = `{"t":"event","seq":${seq},"event":${serializedEventPayload(event)}}`
    const at = Date.now()
    this.entries.push({ seq, at, frame })
    while (this.entries.length > MAX_REPLAY_EVENTS || (this.entries[0] && this.entries[0].at < at - STREAM_TTL_MS)) this.entries.shift()
    return frame
  }

  since(seq: number): string[] | null {
    if (seq > this.seq) return null
    if (seq === this.seq) return []
    const first = this.entries[0]
    if (!first || first.seq > seq + 1) return null
    return this.entries.slice(seq + 1 - first.seq).map((entry) => entry.frame)
  }
}

export function attachWebSocketTransport(
  http: HttpServer,
  server: SolusServer,
  opts: {
    clientEvents: ClientEventRegistry
    browserFrames?: BrowserFrameChannel
    requireAuth?: boolean | (() => boolean)
    isTrustedRequester?: (address: string | undefined) => Promise<boolean>
    allowRemoteAddress?: (address: string | undefined) => boolean
    isTunnelRequest?: (request: IncomingMessage) => boolean
    responseBudget?: ResponseReceiptBudget
    isVerifyingUpdate?: () => boolean
    verifyAccessToken?: (token: string) => Promise<TokenVerdict>
    doors?: Doors
    onClientConnected?: (client: { clientId: string; deviceId: string | null }) => void
    onClientDisconnected?: (client: { clientId: string; deviceId: string | null }) => void
    onClientExpired?: (client: { clientId: string; deviceId: string | null }) => void
  },
): WebSocketTransport {
  const requireAuth = (): boolean => {
    if (opts.requireAuth === false) return false
    if (opts.requireAuth === true || opts.requireAuth === undefined) return true
    return opts.requireAuth()
  }
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: FRAME_COMPRESSION_OPTIONS, maxPayload: HELLO_MAX_BYTES })
  const sessions = new Map<string, ClientSession>()
  const connections = new Set<Connection>()
  const responseCaches = new Map<string, ResponseReceiptCache<WsResponse>>()
  const responseBudget = opts.responseBudget ?? new ResponseReceiptBudget()
  const clientSockets = new Map<string, Set<Connection>>()
  const principals = new Map<string, Principal>()
  const eventLogs = new Map<string, ClientEventLog>()
  const eventUnregisters = new Map<string, () => void>()
  const frameUnregisters = new Map<string, () => void>()
  const cleanupTimers = new Map<string, ReturnType<typeof setTimeout>>()
  let closing = false

  const sendText = (connection: Connection, text: string): void => {
    if (connection.ws.readyState !== WebSocket.OPEN) return
    if (!connection.joinsFrameParts) {
      connection.ws.send(text)
      return
    }
    for (const part of splitTextFrame(text)) connection.ws.send(part)
  }
  const sendFrame = (connection: Connection, frame: ServerFrameInput): void => sendText(connection, JSON.stringify(frame))

  const heartbeat = setInterval(() => {
    const now = Date.now()
    for (const connection of connections) {
      if (now - connection.lastInboundAt > HOST_SOCKET_PING_INTERVAL_MS + HOST_SOCKET_PING_TIMEOUT_MS) connection.ws.terminate()
      else sendFrame(connection, { t: 'ping' })
    }
  }, HOST_SOCKET_PING_INTERVAL_MS)
  heartbeat.unref?.()

  const handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (opts.allowRemoteAddress?.(request.socket.remoteAddress) === false) {
      refuseUpgrade(socket, 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    if (opts.isVerifyingUpdate?.()) {
      refuseUpgrade(socket, 'HTTP/1.1 503 Service Unavailable\r\nRetry-After: 1\r\nConnection: close\r\n\r\n')
      return
    }
    if (opts.isTunnelRequest?.(request)) request.headers[VIA_TUNNEL_HEADER] = '1'
    else delete request.headers[VIA_TUNNEL_HEADER]
    const viaTunnel = request.headers[VIA_TUNNEL_HEADER] === '1' || isProxiedRequest(request.socket.remoteAddress, request.headers)
    // cloudflared, Tailscale Serve, and reverse proxies also connect from loopback, but their clients are on a network.
    if (isLoopbackAddress(request.socket.remoteAddress) && !viaTunnel) delete request.headers['sec-websocket-extensions']
    const facts: UpgradeFacts = {
      address: request.socket.remoteAddress,
      viaTunnel,
      isDirectConnection: isDirectConnection(request.socket.remoteAddress, request.headers, request.headers[VIA_TUNNEL_HEADER] === '1'),
      couldBeForgedByWebPage: couldBeForgedByWebPage(request.headers),
    }
    wss.handleUpgrade(request, socket, head, (ws) => accept(ws, facts))
  }

  const onHttpUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (isHostSocketPath(request.url)) handleUpgrade(request, socket, head)
  }
  http.on('upgrade', onHttpUpgrade)
  const requestListeners = http.listeners('request')
  const onHttpRequest = (request: IncomingMessage, response: ServerResponse): void => {
    if (opts.allowRemoteAddress?.(request.socket.remoteAddress) === false) {
      response.writeHead(403).end()
      return
    }
    if (isHostSocketPath(request.url)) {
      response.writeHead(426, { upgrade: 'websocket', connection: 'Upgrade' }).end()
      return
    }
    for (const listener of requestListeners) listener.call(http, request, response)
  }
  http.removeAllListeners('request')
  http.on('request', onHttpRequest)

  function accept(ws: WebSocket, facts: UpgradeFacts): void {
    if (closing) {
      ws.terminate()
      return
    }
    const connection: Connection = { ws, facts, state: 'awaiting-hello', lastInboundAt: Date.now(), joinsFrameParts: false, ctx: null, pending: new Map(), onClosed: [], connectedAt: Date.now() }
    connections.add(connection)
    const helloTimer = setTimeout(() => {
      if (connection.state === 'awaiting-hello') ws.close(HOST_SOCKET_CLOSE.protocol, 'no hello')
    }, HELLO_TIMEOUT_MS)
    helloTimer.unref?.()
    ws.on('message', (data, isBinary) => {
      connection.lastInboundAt = Date.now()
      receive(connection, data, isBinary)
    })
    ws.on('close', (code, reason) => {
      clearTimeout(helloTimer)
      connections.delete(connection)
      connection.state = 'closed'
      for (const request of connection.pending.values()) request.reject(new Error('The socket closed'))
      connection.pending.clear()
      connection.waitingFrames?.clear()
      const why = reason.toString() || String(code)
      for (const closed of connection.onClosed.splice(0)) closed(why, code)
    })
    ws.on('error', (error) => log.info('ws_socket_error', { error: error.message }))
  }

  function refuse(connection: Connection, code: HostSocketRefusalCode, message: string): void {
    connection.state = 'closed'
    sendFrame(connection, { t: 'refused', code, message })
    connection.ws.close(HOST_SOCKET_CLOSE.refused, message)
  }

  function receive(connection: Connection, data: RawData, isBinary: boolean): void {
    if (connection.state === 'closed') return
    const frame = isBinary ? null : parseClientFrame(data)
    if (frame?.t === 'pong') return
    if (connection.state === 'admitted') {
      if (frame?.t === 'rpc') void answerRpc(connection, frame.id, frame.method, frame.args)
      else if (frame?.t === 'reply') {
        const request = connection.pending.get(frame.id)
        connection.pending.delete(frame.id)
        request?.resolve(frame.payload)
      }
      return
    }
    if (connection.state !== 'awaiting-hello' || frame?.t !== 'hello') {
      refuse(connection, 'PROTOCOL', 'hello first')
      return
    }
    if (frame.v !== HOST_SOCKET_PROTOCOL_VERSION) {
      refuse(connection, 'PROTOCOL', 'unsupported protocol')
      return
    }
    connection.state = 'admitting'
    connection.joinsFrameParts = frame.frameParts === true
    void admitHello(connection, frame)
  }

  async function admitHello(connection: Connection, hello: HelloFrame): Promise<void> {
    const admitted = await admissionOf(hello, connection.facts)
    if (connection.state !== 'admitting') return
    if (!admitted?.ok || admitted.principal.kind === 'runner') {
      refuse(connection, 'UNAUTHORIZED', admitted && !admitted.ok ? admissionRefusalMessage(admitted.reason) : 'unauthorized')
      return
    }
    const principal = principalSchema.safeParse(admitted.principal)
    if (!principal.success) {
      refuse(connection, 'UNAUTHORIZED', 'unauthorized')
      return
    }
    admit(connection, principal.data, admitted.actingHostId, hello.clientInstanceId ?? randomBytes(16).toString('hex'), hello.resume)
  }

  async function admissionOf(hello: HelloFrame, facts: UpgradeFacts): Promise<Admission | null> {
    if (hello.credential) {
      const admission = opts.doors ? await opts.doors.admitCredential(hello.credential).catch(() => null) : null
      if (admission?.ok) return admission
      log.info('ws_credential_refused', { credential: hello.credential.kind, reason: admission ? admission.reason : 'no-door' })
      return admission
    }
    if (facts.viaTunnel) return null
    if (facts.couldBeForgedByWebPage) return null
    if (!requireAuth()) return { ok: true, principal: CREDENTIAL_FREE_PRINCIPAL }
    const trusted = await Promise.resolve(opts.isTrustedRequester?.(facts.address) ?? false).catch(() => false)
    return trusted ? { ok: true, principal: CREDENTIAL_FREE_PRINCIPAL } : null
  }

  function admit(connection: Connection, principal: Principal, actingHostId: string | undefined, instanceId: string, resume: EventResume | undefined): void {
    if (principal.kind === 'runner') return
    const deviceId = principal.kind === 'system' ? null : principal.deviceId
    const deviceLabel = principal.kind === 'system' ? 'Web' : principal.deviceLabel
    const clientId = clientIdOf(principal, deviceId, instanceId)
    const { ws } = connection
    connection.state = 'admitted'
    principals.set(clientId, principal)
    allowFullMessages(ws)
    const eventLog = joinClient(clientId, connection)

    const id = randomBytes(8).toString('hex')
    const end = (reason: string): void => ws.close(HOST_SOCKET_CLOSE.ended, reason)
    const session: ClientSession = { id, clientId, socket: ws, deviceId, deviceLabel, principal, isActingHost: actingHostId !== undefined, connectedAt: connection.connectedAt, end }
    sessions.set(id, session)
    const lifetime = grantLifetime(principal, opts.verifyAccessToken, end, { id, clientId })
    connection.ctx = { clientId, principal, deviceLabel, deviceId: deviceId ?? undefined, actingHostId, isDirectConnection: connection.facts.isDirectConnection, renewAccess: lifetime.renewAccess }

    const replay = resume && resume.epoch === eventLog.epoch ? eventLog.since(resume.seq) : null
    const recovered = replay !== null
    sendFrame(connection, { t: 'welcome', epoch: eventLog.epoch, seq: replay && resume ? resume.seq : eventLog.lastSeq, recovered })
    for (const frame of replay ?? []) sendText(connection, frame)

    connection.onClosed.push((reason, code) => {
      lifetime.stop()
      sessions.delete(id)
      leaveClient(clientId, deviceId, connection, code === PAGE_GONE_CLOSE_CODE)
      log.info('ws_session_closed', { id, clientId, deviceLabel, reason, connectedMs: Date.now() - session.connectedAt, recovered })
    })

    opts.onClientConnected?.({ clientId, deviceId })
    log.info('ws_session_opened', { id, clientId, deviceLabel, deviceId, principal: principal.kind, recovered })
  }

  function sendBrowserFrame(connection: Connection, header: BrowserFrameHeader, data: Uint8Array, compress = false): void {
    if (connection.state !== 'admitted' || connection.ws.readyState !== WebSocket.OPEN) return
    if (connection.sendingFrame) {
      connection.waitingFrames ??= new Map()
      connection.waitingFrames.set(header.browserPageId, { header, data })
      return
    }
    connection.sendingFrame = true
    connection.ws.send(encodeBrowserFrame(header, data), { compress }, (error) => {
      connection.sendingFrame = false
      if (error) {
        connection.waitingFrames?.clear()
        return
      }
      const next = connection.waitingFrames?.values().next().value
      if (!next) return
      connection.waitingFrames?.delete(next.header.browserPageId)
      sendBrowserFrame(connection, next.header, next.data, true)
    })
  }

  function joinClient(clientId: string, connection: Connection): ClientEventLog {
    const cleanupTimer = cleanupTimers.get(clientId)
    if (cleanupTimer) clearTimeout(cleanupTimer)
    cleanupTimers.delete(clientId)

    const sockets = clientSockets.get(clientId) ?? new Set<Connection>()
    clientSockets.set(clientId, sockets)
    sockets.add(connection)
    const eventLog = eventLogs.get(clientId) ?? new ClientEventLog()
    eventLogs.set(clientId, eventLog)
    if (!eventUnregisters.has(clientId)) {
      eventUnregisters.set(clientId, opts.clientEvents.register(clientId, (event) => {
        const frame = eventLog.append(event)
        for (const socket of clientSockets.get(clientId) ?? []) sendText(socket, frame)
      }))
    }
    if (opts.browserFrames && !frameUnregisters.has(clientId)) {
      frameUnregisters.set(clientId, opts.browserFrames.register(clientId, (header, data) => {
        const targets = clientSockets.get(clientId)
        if (!targets?.size) return
        for (const socket of targets) sendBrowserFrame(socket, header, data)
      }))
    }
    return eventLog
  }

  function leaveClient(clientId: string, deviceId: string | null, connection: Connection, isPageGone: boolean): void {
    const sockets = clientSockets.get(clientId)
    sockets?.delete(connection)
    if (sockets && sockets.size > 0) return
    clientSockets.delete(clientId)
    if (closing) return
    opts.onClientDisconnected?.({ clientId, deviceId })
    if (isPageGone) {
      expireClient(clientId, deviceId)
      return
    }
    const timer = setTimeout(() => {
      cleanupTimers.delete(clientId)
      if ((clientSockets.get(clientId)?.size ?? 0) > 0) return
      expireClient(clientId, deviceId)
    }, STREAM_TTL_MS)
    timer.unref?.()
    cleanupTimers.set(clientId, timer)
  }

  function expireClient(clientId: string, deviceId: string | null): void {
    eventUnregisters.get(clientId)?.()
    eventUnregisters.delete(clientId)
    frameUnregisters.get(clientId)?.()
    frameUnregisters.delete(clientId)
    eventLogs.delete(clientId)
    principals.delete(clientId)
    responseCaches.get(clientId)?.close()
    responseCaches.delete(clientId)
    opts.onClientExpired?.({ clientId, deviceId })
  }

  async function answerRpc(connection: Connection, id: string, method: string, args: unknown[]): Promise<void> {
    const ctx = connection.ctx
    if (!ctx) return
    const request: WsRequest = { id, method, args: args as RpcInvocationArgs }
    const response = await getCachedResponse(responseCaches, responseBudget, ctx.clientId, request, server, ctx)
    sendFrame(connection, { t: 'result', id, ...response })
  }

  return {
    handleUpgrade,
    disconnectWhere: (predicate, reason) => {
      let count = 0
      for (const session of sessions.values()) {
        if (!predicate(session.principal)) continue
        log.info('ws_session_ended_by_host', { id: session.id, clientId: session.clientId, reason })
        session.end(reason)
        count += 1
      }
      return count
    },
    principalOf: (clientId) => principals.get(clientId) ?? null,
    request: async (clientId, event, payload, answer, timeoutMs) => {
      let newest: Connection | undefined
      for (const connection of clientSockets.get(clientId) ?? []) {
        if (!newest || connection.connectedAt >= newest.connectedAt) newest = connection
      }
      if (!newest) throw new Error(`No socket for ${clientId}`)
      const target = newest
      const id = randomBytes(8).toString('hex')
      const reply = await new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          target.pending.delete(id)
          reject(new Error('operation has timed out'))
        }, timeoutMs)
        target.pending.set(id, {
          resolve: (value) => { clearTimeout(timer); resolve(value) },
          reject: (error) => { clearTimeout(timer); reject(error) },
        })
        sendFrame(target, { t: 'request', id, event, payload })
      })
      return answer.parse(reply)
    },
    close: ({ isRestarting = false } = {}) => {
      if (closing) return
      closing = true
      clearInterval(heartbeat)
      http.off('upgrade', onHttpUpgrade)
      http.off('request', onHttpRequest)
      for (const listener of requestListeners) http.on('request', listener)
      const disconnectedClients = new Map<string, string | null>()
      for (const session of sessions.values()) disconnectedClients.set(session.clientId, session.deviceId)
      for (const [clientId, deviceId] of disconnectedClients) opts.onClientDisconnected?.({ clientId, deviceId })
      for (const timer of cleanupTimers.values()) clearTimeout(timer)
      cleanupTimers.clear()
      for (const unregister of eventUnregisters.values()) unregister()
      eventUnregisters.clear()
      for (const unregister of frameUnregisters.values()) unregister()
      frameUnregisters.clear()
      for (const cache of responseCaches.values()) cache.close()
      responseCaches.clear()
      eventLogs.clear()
      principals.clear()
      clientSockets.clear()
      sessions.clear()
      for (const connection of connections) {
        if (isRestarting && connection.ws.readyState === WebSocket.OPEN) closeForRestart(connection.ws)
        else connection.ws.terminate()
      }
      connections.clear()
      wss.close()
    },
    sessions,
  }
}

interface MessageLimits {
  _receiver: { _maxPayload: number; _extensions: { 'permessage-deflate'?: { _maxPayload: number } } }
}

// ws has no public way to change the limit of an open socket. Sockets start with the small limit, so if a
// ws update moves these fields, large messages or connections fail and the limit does not disappear.
function allowFullMessages(ws: WebSocket): void {
  // SAFETY: ws 8 sets _receiver when the upgrade completes, before this socket can say hello.
  const { _receiver: receiver } = ws as WebSocket & MessageLimits
  const deflate = receiver._extensions['permessage-deflate']
  receiver._maxPayload = CLIENT_MESSAGE_MAX_BYTES
  if (deflate) deflate._maxPayload = CLIENT_MESSAGE_MAX_BYTES
}

function closeForRestart(ws: WebSocket): void {
  ws.close(HOST_SOCKET_CLOSE.restarting, 'service restart')
  const cut = setTimeout(() => ws.terminate(), RESTART_CLOSE_TIMEOUT_MS)
  ws.once('close', () => clearTimeout(cut))
}

interface GrantLifetime {
  renewAccess: CallerCtx['renewAccess']
  stop: () => void
}

function grantLifetime(
  principal: Principal,
  verifyAccessToken: ((token: string) => Promise<TokenVerdict>) | undefined,
  end: (reason: string) => void,
  logFields: { id: string; clientId: string },
): GrantLifetime {
  let grantTimer: ReturnType<typeof setTimeout> | null = null
  const endAt = (expiresAt: number): void => {
    if (grantTimer) clearTimeout(grantTimer)
    grantTimer = setTimeout(() => {
      log.info('ws_session_grant_expired', logFields)
      end('grant expired')
    }, Math.max(0, expiresAt - Date.now()))
    grantTimer.unref?.()
  }
  const stop = (): void => { if (grantTimer) clearTimeout(grantTimer) }
  const expiresAt = principalExpiresAt(principal)
  if (expiresAt === null) return { renewAccess: undefined, stop }
  endAt(expiresAt)
  const renews = (principal.kind === 'owner' && principal.via === 'grant') || principal.kind === 'org-member'
  if (!verifyAccessToken || !renews) return { renewAccess: undefined, stop }
  const renewAccess = async (accessToken: string): Promise<number> => {
    const verdict = await verifyAccessToken(accessToken)
    const renewedAt = verdict.ok ? renewalExpiry(principal, verdict.claims) : null
    if (renewedAt === null) {
      log.info('ws_session_renewal_refused', { ...logFields, reason: verdict.ok ? 'other-standing' : verdict.reason })
      throw new Error('This token does not continue this connection.')
    }
    principal.expiresAt = renewedAt
    endAt(renewedAt)
    return renewedAt
  }
  return { renewAccess, stop }
}

// A client's event log and cached answers were decided for one standing. Another standing with the same device and instance is another client.
function clientIdOf(principal: Principal, deviceId: string | null, instanceId: string): string {
  const standing = standingOf(principal)
  const suffix = standing ? `:${createHash('sha256').update(standing).digest('hex').slice(0, 16)}` : ''
  return `ws:${deviceId ?? 'local'}:${instanceId}${suffix}`
}

export function isHostSocketPath(url: string | undefined): boolean {
  const path = (url ?? '').split('?')[0]
  return path === HOST_SOCKET_PATH || path === `${HOST_SOCKET_PATH}/`
}

function parseClientFrame(data: RawData): ClientFrame | null {
  try {
    const parsed = clientFrameSchema.safeParse(JSON.parse(data.toString()))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false
  const normalized = address.toLowerCase()
  if (normalized === '::1') return true
  const ipv4 = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized
  const firstOctet = Number(ipv4.split('.')[0])
  return Number.isInteger(firstOctet) && firstOctet === 127
}

function getCachedResponse(
  responseCaches: Map<string, ResponseReceiptCache<WsResponse>>,
  responseBudget: ResponseReceiptBudget,
  clientId: string,
  request: WsRequest,
  server: SolusServer,
  ctx: CallerCtx,
): Promise<WsResponse> {
  let cache = responseCaches.get(clientId)
  if (!cache) {
    cache = new ResponseReceiptCache<WsResponse>(() => ({
      error: { message: 'Too many RPC requests are already in progress' },
    }), responseBudget)
    responseCaches.set(clientId, cache)
  }

  return cache.getOrCreate(request.id, async (): Promise<WsResponse> => {
    try {
      if (!server.hasHandler(request.method)) {
        return { error: { message: `Unknown method "${request.method}"` } }
      }
      logClientRequest(request.method, request.args ?? [], ctx.clientId)
      return { result: await server.handle(request.method, request.args ?? [], ctx) }
    } catch (err) {
      if (err instanceof RpcAccessError) {
        log.info('rpc_access_refused', { clientId, method: request.method, principal: err.principalKind })
        return { error: { message: err.message, code: err.code } }
      }
      if (err instanceof SeatRequiredError) return { error: { message: err.message, code: err.code } }
      if (err instanceof WorkspacePreparingError) return { error: { message: err.message, code: err.code } }
      if (err instanceof TurnRefusedError || err instanceof PolicyRefusedError) return { error: { message: err.message, code: err.code } }
      if (err instanceof PlaneDisabledError) return { error: { message: err.message, code: err.code } }
      if (err instanceof GithubConnectionRequiredError) return { error: { message: err.message, code: err.code } }
      if (err instanceof WorkMovedError) return { error: { message: err.message, code: err.code } }
      if (err instanceof RequestNotAnswerableError) return { error: { message: err.message, code: err.code } }
      if (err instanceof ShareAccessError) return { error: { message: err.message, code: err.code } }
      const message = err instanceof Error ? err.message : String(err)
      log.warn('rpc_handler_error', { clientId, method: request.method, error: message })
      return { error: { message } }
    }
  })
}
