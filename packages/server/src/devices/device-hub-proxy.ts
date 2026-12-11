import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { z } from 'zod'
import { DEVICE_PLATFORMS, type DevicePlatform } from '@solus/contracts/device-types'
import { getAssetSigningSecret, readSignedToken, signToken } from '../admission/signed-token'
import { createLogger } from '../logger'
import { requestUrl } from '../transport/request-url'
import { refuseUpgrade } from '../transport/upgrade-refusal'
import type { DeviceControlTarget } from './device-control'

const log = createLogger('devices', 'device-hub-proxy.ts')


export const DEVICE_HUB_PREFIX = '/api/device-hub/'
const TOKEN_TTL_MS = 60_000
const MAX_PENDING_MESSAGES = 64
const IOS_MSG_HARDWARE_KEYBOARD = 0x0d

export type DeviceHubRoute = 'video.avcc' | 'video.mjpeg' | 'socket'

const tokenSchema = z.object({
  purpose: z.literal('device-hub'),
  deviceHostId: z.string(),
  deviceId: z.string(),
  platform: z.enum(DEVICE_PLATFORMS),
  clientId: z.string(),
  expiresAt: z.number(),
}).strict()
type DeviceHubToken = z.infer<typeof tokenSchema>

const keyframeRequestSchema = z.object({ type: z.literal('reset-video') })

export interface DeviceHubProxyDeps {
  hubOrigin: (target: DeviceControlTarget) => Promise<string>
  upstream?: (target: DeviceControlTarget, route: string) => Promise<{ url: string; headers: { authorization: string }; protocols?: string[] } | null | undefined>
  serveSimOnly?: (target: DeviceControlTarget) => boolean
  holdsControl: (target: DeviceControlTarget, clientId: string) => boolean
  secret?: () => Buffer
  now?: () => number
}

export class DeviceHubProxy {
  private readonly sockets = new Map<string, Set<WebSocket>>()
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 })
  private readonly secret: () => Buffer
  private readonly now: () => number

  constructor(private readonly deps: DeviceHubProxyDeps) {
    this.secret = deps.secret ?? getAssetSigningSecret
    this.now = deps.now ?? Date.now
  }

  mint(clientId: string, target: DeviceControlTarget, platform: DevicePlatform): string {
    const payload: DeviceHubToken = {
      purpose: 'device-hub',
      deviceHostId: target.deviceHostId,
      deviceId: target.deviceId,
      platform,
      clientId,
      expiresAt: this.now() + TOKEN_TTL_MS,
    }
    return `${DEVICE_HUB_PREFIX}${signToken(payload, this.secret())}`
  }

  private read(token: string): DeviceHubToken | null {
    const payload = readSignedToken(token, this.secret(), tokenSchema)
    return payload && payload.expiresAt > this.now() ? payload : null
  }

  private upstreamPath(payload: DeviceHubToken, route: string): string | null {
    const device = encodeURIComponent(payload.deviceId)
    if (payload.platform === 'ios' || this.deps.serveSimOnly?.(payload)) {
      if (route === 'video.avcc') return `/vendor/serve-sim/helper/${device}/stream.avcc`
      if (route === 'video.mjpeg') return `/vendor/serve-sim/helper/${device}/stream.mjpeg`
      if (route === 'socket') return `/vendor/serve-sim/helper/ws?device=${device}`
      return null
    }
    return route === 'socket' ? `/vendor/serve-emu/ws?device=${device}&frame-meta=1` : null
  }

  private async endpoint(payload: DeviceHubToken, route: string, path: string | null) {
    const routed = await this.deps.upstream?.(payload, route)
    if (routed !== undefined) return routed
    if (!path) return null
    const origin = await this.deps.hubOrigin(payload)
    return { url: `${origin}${path}`, headers: {}, protocols: [] }
  }

  async serve(token: string, route: string, signal: AbortSignal, request?: Request): Promise<Response> {
    const payload = this.read(token)
    if (!payload) return new Response('This device link expired.', { status: 403 })
    if (!['video.avcc', 'video.mjpeg'].includes(route)
      || (request?.method ?? 'GET') !== 'GET') return new Response('Not found', { status: 404 })
    const endpoint = await this.endpoint(payload, route, this.upstreamPath(payload, route)).catch(() => null)
    if (!endpoint) return new Response('This device route is unavailable.', { status: 404 })
    const requestHeaders = new Headers(endpoint.headers)
    const upstream = await fetch(endpoint.url, { signal, headers: requestHeaders }).catch(() => null)
    if (!upstream) return new Response('The device hub did not answer.', { status: 502 })
    const headers = new Headers({ 'cache-control': 'no-store, no-transform' })
    const type = upstream.headers.get('content-type')
    if (type) headers.set('content-type', type)
    return new Response(upstream.body, { status: upstream.status, headers })
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = requestUrl(request, 'http://proxy')
    if (!url?.pathname.startsWith(DEVICE_HUB_PREFIX)) return false
    const [token = '', route = ''] = url.pathname.slice(DEVICE_HUB_PREFIX.length).split('/')
    const payload = this.read(token)
    const path = payload && route === 'socket' ? this.upstreamPath(payload, route) : null
    if (!payload || !path) {
      refuseUpgrade(socket, 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return true
    }
    this.server.handleUpgrade(request, socket, head, (client) => this.pipe(client, payload, path, url.searchParams.get('video') === '0'))
    return true
  }

  private pipe(client: WebSocket, payload: DeviceHubToken, path: string, inputOnly = false): void {
    const owned = this.sockets.get(payload.clientId) ?? new Set<WebSocket>()
    this.sockets.set(payload.clientId, owned)
    owned.add(client)
    const pending: { data: RawData; isBinary: boolean }[] = []
    let upstream: WebSocket | null = null
    const end = () => {
      owned.delete(client)
      if (owned.size === 0 && this.sockets.get(payload.clientId) === owned) this.sockets.delete(payload.clientId)
      client.close()
      upstream?.close()
    }
    client.on('message', (data, isBinary) => {
      if (!this.passes(payload, data, isBinary)) return
      if (upstream?.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary })
      else if (pending.length < MAX_PENDING_MESSAGES) pending.push({ data, isBinary })
    })
    client.on('close', end)
    client.on('error', end)
    void (async () => {
      let endpoint: Awaited<ReturnType<DeviceHubProxy['endpoint']>>
      try {
        endpoint = await this.endpoint(payload, 'socket', path)
      } catch (error) {
        log.debug('device_hub_socket_unavailable', { deviceHostId: payload.deviceHostId, deviceId: payload.deviceId, error: error instanceof Error ? error.message : String(error) })
        end()
        return
      }
      if (client.readyState !== WebSocket.OPEN) return
      if (!endpoint) { end(); return }
      const socketUrl = new URL(endpoint.url.replace(/^http/, 'ws'))
      if (inputOnly && payload.platform === 'android' && !this.deps.serveSimOnly?.(payload)) socketUrl.searchParams.set('video', '0')
      const hub = new WebSocket(socketUrl, endpoint.protocols ?? [], { headers: endpoint.headers })
      upstream = hub
      hub.on('open', () => {
        for (const message of pending.splice(0)) hub.send(message.data, { binary: message.isBinary })
      })
      hub.on('message', (data, isBinary) => {
        if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary })
      })
      hub.on('close', end)
      hub.on('error', end)
    })()
  }

  private passes(payload: DeviceHubToken, data: RawData, isBinary: boolean): boolean {
    if (this.deps.holdsControl(payload, payload.clientId)) return true
    const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data)
    if (payload.platform === 'ios' || this.deps.serveSimOnly?.(payload)) return isBinary && bytes[0] === IOS_MSG_HARDWARE_KEYBOARD
    if (isBinary) return false
    try {
      return keyframeRequestSchema.safeParse(JSON.parse(bytes.toString('utf8'))).success
    } catch {
      return false
    }
  }

  dropClient(clientId: string): void {
    for (const socket of this.sockets.get(clientId) ?? []) socket.close()
  }
}
