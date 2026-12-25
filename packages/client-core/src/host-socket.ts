import {
  CLIENT_MESSAGE_MAX_BYTES,
  decodeBrowserFrame,
  hostSocketUrl,
  HOST_SOCKET_CLOSE,
  HOST_SOCKET_PING_INTERVAL_MS,
  HOST_SOCKET_PING_TIMEOUT_MS,
  HOST_SOCKET_PROTOCOL_VERSION,
  isClientMessageTooLarge,
  serverFrameSchema,
  TEXT_FRAME_PART_MARK,
  type ClientFrame,
  type EventResume,
  type HelloFrame,
  type HostStateFrame,
  type RefusedFrame,
  type RpcResultFrame,
  type ServerFrame,
  type WelcomeFrame,
} from '@solus/contracts/host-socket'
import type { SocketHandshake } from '@solus/contracts/uplink'
import type { BrowserFrameHeader } from '@solus/contracts/browser-types'
import type { hostEventEnvelopeSchema } from '@solus/contracts/host-events'
import type { z } from 'zod'
import { openWebSocket, type ClientWebSocket } from './web-socket'

const TOO_LARGE_MESSAGE = `This is over the ${CLIENT_MESSAGE_MAX_BYTES / (1024 * 1024)} MB limit for one message. Remove some images or text and try again.`

export type HostEventEnvelope = z.infer<typeof hostEventEnvelopeSchema>

// oxlint-disable-next-line anti-slop/no-unknown-parameters
export type HostRequestHandler = (payload: unknown, reply: (answer: unknown) => void) => void

export interface HostSocketClose {
  opened: boolean
  welcomed: boolean
  code: number
  reason: string
}

export interface HostSocketListener {
  welcome(welcome: WelcomeFrame): void
  hostState?(state: HostStateFrame): void
  refused(refused: RefusedFrame): void
  closed(close: HostSocketClose): void
  result(result: RpcResultFrame): void
  event?(seq: number, event: HostEventEnvelope): void
  frame?(header: BrowserFrameHeader, data: Uint8Array): void
  request?(event: string): HostRequestHandler | undefined
  inbound?(): void
  traffic?(direction: 'in' | 'out', bytes: number): void
}

export class HostSocket {
  private readonly ws: ClientWebSocket
  private pendingHello: ClientFrame | null = null
  private opened = false
  private welcomed = false
  private finished = false
  private openTimer: ReturnType<typeof setTimeout> | null = null
  private silenceTimer: ReturnType<typeof setTimeout> | null = null
  private stopVisibilityListener: (() => void) | null = null
  private heldParts = ''

  constructor(serverUrl: string, private readonly listener: HostSocketListener, options: { openTimeoutMs?: number } = {}) {
    this.ws = openWebSocket(hostSocketUrl(serverUrl))
    if (options.openTimeoutMs !== undefined) {
      this.openTimer = setTimeout(() => this.finish({ code: 1006, reason: 'open timeout' }), options.openTimeoutMs)
    }
    this.watchVisibility()
    this.ws.addEventListener('open', () => {
      if (this.finished) return
      this.opened = true
      this.clearOpenTimer()
      this.expectPing()
      if (this.pendingHello) this.send(this.pendingHello)
      this.pendingHello = null
    })
    this.ws.addEventListener('message', (message) => {
      this.countInbound(message.data)
      this.receive(message.data)
    })
    this.ws.addEventListener('close', (close) => this.finish({ code: close.code, reason: close.reason }))
  }

  get isWelcomed(): boolean {
    return this.welcomed && !this.finished
  }

  hello(handshake: SocketHandshake, resume?: EventResume): void {
    if (this.finished) return
    const frame: HelloFrame = { t: 'hello', v: HOST_SOCKET_PROTOCOL_VERSION, frameParts: true, ...handshake }
    if (resume) frame.resume = resume
    if (this.opened) this.send(frame)
    else this.pendingHello = frame
  }

  rpc(id: string, method: string, args: unknown[]): void {
    this.send({ t: 'rpc', id, method, args })
  }

  close(): void {
    if (this.finished) return
    this.finished = true
    this.clearTimers()
    this.ws.close(1000)
  }

  private send(frame: ClientFrame): void {
    if (this.finished || this.ws.readyState !== WebSocket.OPEN) return
    const text = JSON.stringify(frame)
    // The host closes the socket on a larger message, and a request that is still waiting is sent again after a reconnect.
    if (isClientMessageTooLarge(text)) throw new Error(TOO_LARGE_MESSAGE)
    this.listener.traffic?.('out', text.length)
    this.ws.send(text)
  }

  private countInbound(data: ArrayBuffer | string): void {
    if (!this.finished) this.listener.traffic?.('in', data instanceof ArrayBuffer ? data.byteLength : data.length)
  }

  private receive(data: ArrayBuffer | string): void {
    if (this.finished) return
    this.listener.inbound?.()
    this.expectPing()
    if (data instanceof ArrayBuffer) {
      const frame = decodeBrowserFrame(data)
      if (frame) this.listener.frame?.(frame.header, frame.data)
      return
    }
    if (data.startsWith(TEXT_FRAME_PART_MARK) || this.heldParts) {
      this.send({ t: 'pong' })
      this.expectPing()
    }
    if (data.startsWith(TEXT_FRAME_PART_MARK)) {
      this.heldParts += data.slice(TEXT_FRAME_PART_MARK.length)
      return
    }
    const text = this.heldParts + data
    this.heldParts = ''
    let json: unknown
    try { json = JSON.parse(text) } catch { return }
    const parsed = serverFrameSchema.safeParse(json)
    if (!parsed.success) return
    this.dispatchFrame(parsed.data)
  }

  private dispatchFrame(frame: ServerFrame): void {
    switch (frame.t) {
      case 'welcome':
        this.welcomed = true
        this.listener.welcome(frame)
        return
      case 'refused':
        this.listener.refused(frame)
        return
      case 'result':
        this.listener.result(frame)
        return
      case 'event':
        this.listener.event?.(frame.seq, frame.event)
        return
      case 'request':
        this.listener.request?.(frame.event)?.(frame.payload, (answer) => this.send({ t: 'reply', id: frame.id, payload: answer }))
        return
      case 'ping':
        this.send({ t: 'pong' })
        this.expectPing()
        return
      case 'host-state':
        this.expectPing()
        this.listener.hostState?.(frame)
    }
  }

  private expectPing(): void {
    this.clearSilenceTimer()
    if (this.finished || !this.opened || isDocumentHidden()) return
    this.silenceTimer = setTimeout(() => {
      this.ws.close(HOST_SOCKET_CLOSE.silent)
      this.finish({ code: HOST_SOCKET_CLOSE.silent, reason: 'ping timeout' })
    }, HOST_SOCKET_PING_INTERVAL_MS + HOST_SOCKET_PING_TIMEOUT_MS)
  }

  private watchVisibility(): void {
    if (!('document' in globalThis) || !document?.addEventListener) return
    const onVisibilityChange = () => {
      if (this.finished || !this.opened) return
      if (isDocumentHidden()) this.clearSilenceTimer()
      else this.expectPing()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    this.stopVisibilityListener = () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }

  private finish(close: { code: number; reason: string }): void {
    if (this.finished) return
    const welcomed = this.welcomed
    this.finished = true
    this.clearTimers()
    if (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN) this.ws.close()
    this.listener.closed({ opened: this.opened, welcomed, ...close })
  }

  private clearOpenTimer(): void {
    if (this.openTimer) clearTimeout(this.openTimer)
    this.openTimer = null
  }

  private clearSilenceTimer(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer)
    this.silenceTimer = null
  }

  private clearTimers(): void {
    this.clearOpenTimer()
    this.clearSilenceTimer()
    this.stopVisibilityListener?.()
    this.stopVisibilityListener = null
  }
}

function isDocumentHidden(): boolean {
  return 'document' in globalThis && document.visibilityState === 'hidden'
}

export type RpcEnvelope = Omit<RpcResultFrame, 't' | 'id'>

export interface DialedHostSocket {
  call(method: string, args?: unknown[], timeoutMs?: number): Promise<RpcEnvelope>
  onEvent(listener: (event: HostEventEnvelope, seq: number) => void): () => void
  onClose(listener: (close: HostSocketClose) => void): () => void
  readonly isOpen: boolean
  readonly welcome: WelcomeFrame
  close(): void
}

export type HostSocketDial =
  | { ok: true; socket: DialedHostSocket }
  | { ok: false; code: string | null; message: string }

export function dialHostSocket(serverUrl: string, handshake: SocketHandshake, options: { timeoutMs?: number; resume?: EventResume } = {}): Promise<HostSocketDial> {
  const pending = new Map<string, { resolve: (envelope: RpcEnvelope) => void; reject: (error: Error) => void }>()
  const eventListeners = new Set<(event: HostEventEnvelope, seq: number) => void>()
  const closeListeners = new Set<(close: HostSocketClose) => void>()
  let nextId = 1
  let open = false
  const timeoutMs = options.timeoutMs ?? 10_000
  return new Promise((resolve) => {
    let refusal: RefusedFrame | null = null
    const answerTimer = setTimeout(() => {
      socket.close()
      resolve({ ok: false, code: null, message: 'timed out' })
    }, timeoutMs)
    const socket: HostSocket = new HostSocket(serverUrl, {
      welcome: (welcome) => {
        clearTimeout(answerTimer)
        open = true
        resolve({ ok: true, socket: dialed(welcome) })
      },
      refused: (refused) => { refusal = refused },
      closed: (close) => {
        clearTimeout(answerTimer)
        const wasOpen = open
        open = false
        for (const request of pending.values()) request.reject(new Error('The host socket closed'))
        pending.clear()
        if (!wasOpen) {
          resolve(refusal ? { ok: false, code: refusal.code, message: refusal.message } : { ok: false, code: null, message: close.reason || `closed (${close.code})` })
          return
        }
        for (const listener of closeListeners) listener(close)
      },
      result: ({ id, result, error }) => {
        const request = pending.get(id)
        pending.delete(id)
        request?.resolve(error ? { result, error } : { result })
      },
      event: (seq, event) => { for (const listener of eventListeners) listener(event, seq) },
    })
    socket.hello(handshake, options.resume)

    const dialed = (welcome: WelcomeFrame): DialedHostSocket => ({
      welcome,
      get isOpen() { return open },
      call: (method, args = [], timeoutMs = 15_000) => new Promise((resolveCall, rejectCall) => {
        if (!open) { rejectCall(new Error('The host socket is closed')); return }
        const id = String(nextId++)
        const timer = setTimeout(() => {
          pending.delete(id)
          rejectCall(new Error(`The ${method} request timed out`))
        }, timeoutMs)
        pending.set(id, {
          resolve: (envelope) => { clearTimeout(timer); resolveCall(envelope) },
          reject: (error) => { clearTimeout(timer); rejectCall(error) },
        })
        socket.rpc(id, method, args)
      }),
      onEvent: (listener) => { eventListeners.add(listener); return () => eventListeners.delete(listener) },
      onClose: (listener) => { closeListeners.add(listener); return () => closeListeners.delete(listener) },
      close: () => {
        if (!open) return
        open = false
        socket.close()
        for (const request of pending.values()) request.reject(new Error('The host socket closed'))
        pending.clear()
        for (const listener of closeListeners) listener({ opened: true, welcomed: true, code: 1000, reason: 'client close' })
      },
    })
  })
}
