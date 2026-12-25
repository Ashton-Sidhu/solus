import { encodeVoiceUpload, VOICE_UPLOAD_CONTENT_TYPE, type VoiceTranscriptionOptions } from '@solus/contracts/voice-dictionary'
import { solusApiOverSocket } from './sdk/solus-api'
import { workspaceRecordMethods } from './workspace-records'
import { HostSocket, type HostEventEnvelope, type HostRequestHandler, type HostSocketClose } from './host-socket'
import { RPC_INVOKE_METHODS } from '@solus/contracts/rpc'
import type { RpcInvokeMethod } from '@solus/contracts/rpc'
import type { IpcContext } from '@solus/contracts/types'
import type { SolusAPI } from '@solus/contracts/host-api'
import { HostEventSubscriber } from './host-event-subscriber'
import { HostGoneError, HostRpcError, HostUnreachableError, TransportDisconnectedError } from './rpc-error'
import { BrowserFrameSubscriber } from './browser-frame-subscriber'
import { isHostEvent, type HostEvent } from '@solus/contracts/host-events'
import {
  encodePcm16Wav,
  MAX_VOICE_RECORDING_MINUTES,
  MAX_VOICE_SAMPLES,
} from '@solus/contracts/voice-audio'
import { z } from 'zod'
import { randomId } from './random-id'
import { refreshHostSession } from './host-http'
import type { DialError } from './host-diagnostics'
import type { DialOutcome } from './host-supervisor'
import { type HandshakeCredential, type SocketHandshake } from '@solus/contracts/uplink'
import { HOST_SOCKET_CLOSE, type EventResume, type HostStateFrame, type RefusedFrame, type RpcResultFrame, type WelcomeFrame } from '@solus/contracts/host-socket'


export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'blocked' | 'identity-mismatch'


export { HostGoneError, HostUnreachableError, TransportDisconnectedError }

export interface WsTransportOptions {
  serverUrl: string
  serverId?: string
  sessionToken?: () => string
  grants?: GrantSource
  guest?: GuestCredential
  onStatusChange?: (status: ConnectionStatus, attempt: number) => void
  onSessionTokenRefreshed?: (sessionToken: string, previous: string) => void | Promise<void>
  onAuthFailed?: () => void
  verifyConnectedHost?: () => Promise<boolean>
  proveRoute?: (serverUrl: string) => Promise<boolean> | null
  onDialOutcome?: (outcome: DialOutcome) => void
  refreshToken?: () => Promise<{ result: RefreshResult; sessionToken?: string }>
  organizationId?: () => string | null
  dialOrganizationId?: () => string | null
  accountToken?: () => Promise<string | null>
}

interface RequestEntry {
  method: RpcInvokeMethod
  args: unknown[]
  state: 'queued' | 'sent'
  resolve?: (value: RpcInvocationResult) => void
  reject?: (err: Error) => void
  queuedAt: number
}

type RpcInvocationResult = Awaited<ReturnType<SolusAPI[RpcInvokeMethod]>>

export interface GuestCredential {
  shareSecret: string
  guestId: string
  displayName: string
}

type DialCredential =
  | { kind: 'present'; credential: HandshakeCredential | undefined }
  | { kind: 'missing'; missing: MissingGrant }

export interface GrantSource {
  acquire(options?: { refused?: string }): Promise<string | null>
  refusal?(): GrantRefusal | null
  isSignedOut(): boolean
  tokenKind?: 'access-token' | 'session-token'
}

type MissingGrant =
  | { kind: 'refused'; refusal: GrantRefusal }
  | { kind: 'signed-out' }
  | { kind: 'unanswered' }

export interface GrantRefusal {
  lasting: boolean
  reason: string
}

export const SOCKET_CONNECT_TIMEOUT_MS = 5_000

interface DialPreparation {
  credential: Promise<DialCredential>
  identity: Promise<boolean>
  proven: Promise<boolean>
}

interface DialTiming {
  startedAt: number
  serverUrl: string
  credentialMs?: number
  identityMs?: number
  socketOpenMs?: number
}

export type DialAttemptOutcome = 'connected' | 'failed'

export const GRANT_RENEWAL_LEAD_MS = 50_000
const GRANT_RENEWAL_RETRY_MS = 5_000
const WAKE_PROBE_TIMEOUT_MS = 2_000
const REFRESH_TIMEOUT_MS = 10_000
const WAKE_PROBE_METHOD: RpcInvokeMethod = 'connectionsGetServerInfo'

export interface TrafficBytes {
  in: number
  out: number
}

export class WsTransport {
  readonly events = new HostEventSubscriber()
  readonly frames = new BrowserFrameSubscriber()
  private socket: HostSocket | null = null
  private resume: EventResume | null = null
  private recovered = false
  private readonly clientInstanceId = randomId()
  private nextId = 1
  private requests = new Map<string, RequestEntry>()
  private readonly resetListeners = new Set<() => void>()
  private status: ConnectionStatus = 'disconnected'
  private lastNotifiedAttempt = 0
  private attempt = 0
  private destroyed = false
  private closedReason: TransportDisconnectedError = new TransportDisconnectedError()
  private blocked = false
  private unreachable = false
  private dialError: DialError | null = null
  private hasOpened = false
  private authRefreshAttempted = false
  private refusedGrant: string | null = null
  private blockedSessionToken: string | null = null
  private authRefreshResetTimer: ReturnType<typeof setTimeout> | null = null
  private wakeProbeInFlight = false
  private lastInboundAt = 0
  private readonly trafficBytes: TrafficBytes = { in: 0, out: 0 }
  private connectedGeneration = 0
  private isAcceptedConnection = false
  private pendingHostEvents: HostEvent[] = []
  private dialPreparation: DialPreparation | null = null
  private dialTiming: DialTiming | null = null
  private readonly serverRequests = new Map<string, HostRequestHandler>()
  private presentationTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private opts: WsTransportOptions) {}

  private get isConnected(): boolean {
    return this.socket?.isWelcomed ?? false
  }

  get serverUrl(): string {
    return this.opts.serverUrl
  }

  private get sessionToken(): string {
    return this.opts.sessionToken?.() ?? ''
  }

  hasUntriedSessionToken(): boolean {
    const token = this.sessionToken
    return this.blocked && !!token && token !== this.blockedSessionToken
  }

  switchServerUrl(serverUrl: string): void {
    if (this.destroyed || serverUrl === this.opts.serverUrl) return
    this.logConnection('switching route', { from: this.opts.serverUrl, to: serverUrl })
    this.socket?.close()
    this.socket = null
    this.cancelPresentation()
    this.connectedGeneration += 1
    this.isAcceptedConnection = false
    this.dialPreparation = null
    this.requeueSentRequests()
    this.opts.serverUrl = serverUrl
  }

  onServerRequest<Payload, Reply>(event: string, payload: z.ZodType<Payload>, handle: (payload: Payload) => Promise<Reply>, unreadable: Reply): () => void {
    const listener: HostRequestHandler = (wire, reply) => {
      const parsed = payload.safeParse(wire)
      if (!parsed.success) { reply(unreadable); return }
      void handle(parsed.data).then(reply)
    }
    this.serverRequests.set(event, listener)
    return () => {
      if (this.serverRequests.get(event) === listener) this.serverRequests.delete(event)
    }
  }

  start(options: { hostConfirmed?: boolean } = {}): void {
    if (this.destroyed) return
    if (this.blocked) {
      this.blocked = false
      this.authRefreshAttempted = false
      this.attempt = 0
    }
    if (!this.isConnected) {
      this.setStatus(this.hasOpened ? 'reconnecting' : 'connecting')
      this.dialSocket(options.hostConfirmed ?? false)
    }
  }

  private dialSocket(hostConfirmed = false): void {
    this.socket?.close()
    const socket = this.openSocket()
    this.socket = socket
    const timing: DialTiming = { startedAt: Date.now(), serverUrl: this.opts.serverUrl }
    this.dialTiming = timing
    const proof = hostConfirmed ? null : this.opts.proveRoute?.(this.opts.serverUrl)?.catch(() => false) ?? null
    const preparation: DialPreparation = {
      credential: this.dialCredential(),
      identity: proof ?? (hostConfirmed ? Promise.resolve(true) : this.opts.verifyConnectedHost?.().catch(() => false) ?? Promise.resolve(true)),
      proven: proof ?? Promise.resolve(true),
    }
    this.dialPreparation = preparation
    void preparation.credential.then((dial) => {
      timing.credentialMs = Date.now() - timing.startedAt
      if (dial.kind === 'missing') this.refuseDial(preparation, dial.missing)
    })
    void preparation.identity.then(() => { timing.identityMs = Date.now() - timing.startedAt })
    void Promise.all([preparation.credential, preparation.proven.catch(() => false)]).then(([dial, isProven]) => {
      if (this.socket !== socket || dial.kind === 'missing') return
      const handshake: SocketHandshake = { clientInstanceId: this.clientInstanceId }
      if (isProven && dial.credential) handshake.credential = dial.credential
      socket.hello(handshake, this.resume ?? undefined)
    })
  }

  get traffic(): TrafficBytes {
    return { ...this.trafficBytes }
  }

  private openSocket(): HostSocket {
    const socket: HostSocket = new HostSocket(this.opts.serverUrl, {
      welcome: (welcome) => { if (this.socket === socket) this.handleWelcome(welcome) },
      hostState: (state) => { if (this.socket === socket) this.handleHostState(state) },
      refused: (refused) => { if (this.socket === socket) this.handleRefused(refused) },
      closed: (close) => {
        if (this.socket !== socket) return
        this.socket = null
        if (close.welcomed) this.handleDrop(close.reason || String(close.code), close.code === HOST_SOCKET_CLOSE.restarting)
        else this.handleDialError(close)
      },
      result: (result) => { if (this.socket === socket) this.handleResult(result) },
      event: (seq, event) => { if (this.socket === socket) this.receiveEvent(seq, event) },
      frame: (header, data) => { if (this.socket === socket && this.isAcceptedConnection) this.frames.receive(header, data) },
      request: (event) => this.socket === socket ? this.serverRequests.get(event) : undefined,
      inbound: () => { this.lastInboundAt = Date.now() },
      traffic: (direction, bytes) => { this.trafficBytes[direction] += bytes },
    }, { openTimeoutMs: SOCKET_CONNECT_TIMEOUT_MS })
    return socket
  }

  private hangUp(reason: string): void {
    const socket = this.socket
    if (!socket) return
    this.socket = null
    const wasConnected = socket.isWelcomed
    socket.close()
    if (wasConnected) this.handleDrop(reason)
  }

  private refuseDial(preparation: DialPreparation, missing: MissingGrant): void {
    if (this.dialPreparation !== preparation) return
    if (this.destroyed || this.blocked || this.isConnected) return
    this.dialPreparation = null
    this.socket?.close()
    this.socket = null
    if (missing.kind === 'signed-out') {
      this.logDialAttempt('failed', 'signed-out')
      this.blockAuthFailure()
      return
    }
    if (missing.kind === 'unanswered') {
      this.logDialAttempt('failed', 'no-grant')
      this.opts.onDialOutcome?.({ kind: 'dial-failed' })
      return
    }
    const { refusal } = missing
    this.logDialAttempt('failed', 'account-refused')
    console.warn('[solus:ws] account refused a grant for this host', {
      clientInstanceId: this.clientInstanceId,
      serverId: this.opts.serverId ?? null,
      reason: refusal.reason,
      lasting: refusal.lasting,
    })
    if (refusal.lasting) this.blockAuthFailure()
    else this.opts.onDialOutcome?.({ kind: 'dial-failed' })
  }

  destroy(finalStatus: ConnectionStatus = 'disconnected', reason = new TransportDisconnectedError()): void {
    if (this.destroyed) return
    this.destroyed = true
    this.closedReason = reason
    this.cancelPresentation()
    if (this.authRefreshResetTimer) clearTimeout(this.authRefreshResetTimer)
    this.authRefreshResetTimer = null
    this.hangUp('destroyed')
    this.rejectAllRequests()
    this.events.clear()
    this.pendingHostEvents = []
    this.resetListeners.clear()
    this.setStatus(finalStatus)
  }

  get lastDialError(): DialError | null {
    return this.dialError
  }

  get serverId(): string | undefined {
    return this.opts.serverId
  }

  buildSolusApi() {
    const api = {}

    const callOf = <M extends RpcInvokeMethod>(method: M) => (...args: Parameters<SolusAPI[M]>) => this.invoke(method, args)

    for (const method of RPC_INVOKE_METHODS) Reflect.set(api, method, callOf(method))

    Reflect.set(api, 'transcribeAudio', (audio: Float32Array | string, options?: VoiceTranscriptionOptions, ctx?: IpcContext) =>
      audio instanceof Float32Array
        ? this.transcribeAudio(audio, options, ctx)
        : this.invoke('transcribeAudio', [audio, options, ctx]))

    const contextKey = () => JSON.stringify([this.opts.serverUrl, this.opts.serverId, this.opts.organizationId?.() ?? null])
    const records = workspaceRecordMethods(solusApiOverSocket({
      contextKey,
      send: request => this.invoke('solusApiRequest', [request]),
    }), () => JSON.stringify([this.connectedGeneration, contextKey()]))
    return Object.assign(api, records)
  }

  onReset(callback: () => void): () => void {
    this.resetListeners.add(callback)
    return () => { this.resetListeners.delete(callback) }
  }

  attachDialOutcomeReporter(report: (outcome: DialOutcome) => void): void {
    this.opts.onDialOutcome = report
  }

  private async dialCredential(): Promise<DialCredential> {
    const { grants, guest } = this.opts
    const sessionToken = this.sessionToken
    if (sessionToken && !guest) return { kind: 'present', credential: { kind: 'session-token', token: sessionToken } }
    if (grants) {
      const refused = this.refusedGrant
      const token = await grants.acquire(refused ? { refused } : undefined).catch(() => null)
      if (!token) return { kind: 'missing', missing: missingGrantOf(grants) }
      this.refusedGrant = null
      if (grants.tokenKind === 'session-token') return { kind: 'present', credential: { kind: 'session-token', token } }
      const organizationId = this.opts.dialOrganizationId?.() ?? undefined
      return { kind: 'present', credential: organizationId ? { kind: 'access-token', token, organizationId } : { kind: 'access-token', token } }
    }
    if (guest) return { kind: 'present', credential: { kind: 'share-secret', secret: guest.shareSecret, guestId: guest.guestId, displayName: guest.displayName } }
    return { kind: 'present', credential: undefined }
  }

  private async presentToken(
    generation: number,
    presented: string | null,
    useAuthRenew: boolean,
    previousEndsAt: number | null = null,
  ): Promise<void> {
    const grants = useAuthRenew ? this.opts.grants : undefined
    const accountToken = this.opts.accountToken
    if (!grants && !accountToken) return
    let token = presented
    if (!token) {
      token = grants ? await grants.acquire().catch(() => null) : await accountToken!().catch(() => null)
      if (generation !== this.connectedGeneration) return
      if (!token) {
        this.retryPresentationBeforeExpiry(generation, useAuthRenew, previousEndsAt)
        return
      }
      try {
        await this.invoke(grants ? 'authRenew' : 'accountPresent', [{ accessToken: token }])
      } catch (error) {
        this.logConnection('token presentation refused', { message: error instanceof Error ? error.message : String(error) })
        this.retryPresentationBeforeExpiry(generation, useAuthRenew, previousEndsAt)
        return
      }
    }
    const endsAt = accessTokenEndsAt(token)
    if (endsAt === null || generation !== this.connectedGeneration) return
    const delayMs = endsAt - GRANT_RENEWAL_LEAD_MS - Date.now()
    const nextDelayMs = delayMs > 0 ? delayMs : GRANT_RENEWAL_RETRY_MS
    this.cancelPresentation()
    this.presentationTimer = setTimeout(() => {
      this.presentationTimer = null
      void this.presentToken(generation, null, useAuthRenew, endsAt)
    }, nextDelayMs)
  }

  private retryPresentationBeforeExpiry(generation: number, useAuthRenew: boolean, endsAt: number | null): void {
    if (generation !== this.connectedGeneration || endsAt === null) return
    if (Date.now() + GRANT_RENEWAL_RETRY_MS >= endsAt) return
    this.cancelPresentation()
    this.presentationTimer = setTimeout(() => {
      this.presentationTimer = null
      void this.presentToken(generation, null, useAuthRenew, endsAt)
    }, GRANT_RENEWAL_RETRY_MS)
  }

  private cancelPresentation(): void {
    if (this.presentationTimer) clearTimeout(this.presentationTimer)
    this.presentationTimer = null
  }

  private handleWelcome(welcome: WelcomeFrame): void {
    if (this.dialTiming) this.dialTiming.socketOpenMs = Date.now() - this.dialTiming.startedAt
    this.recovered = welcome.recovered
    this.resume = { epoch: welcome.epoch, seq: welcome.seq }
    const generation = ++this.connectedGeneration
    void this.acceptConnectedSocket(generation)
  }

  private receiveEvent(seq: number, event: HostEventEnvelope): void {
    if (this.resume) this.resume.seq = seq
    if (!isHostEvent(event)) return
    if (this.isAcceptedConnection) this.events.receive(event)
    else this.pendingHostEvents.push(event)
  }

  private handleDrop(reason: string, isRestart = false): void {
    this.dialError = { message: reason, code: null, at: Date.now() }
    this.cancelPresentation()
    this.connectedGeneration += 1
    this.isAcceptedConnection = false
    this.pendingHostEvents = []
    this.logConnection('socket closed', { reason, pendingRequests: this.pendingRequestSummary() })
    this.requeueSentRequests()
    if (this.destroyed || this.blocked) return
    this.setStatus('reconnecting')
    this.opts.onDialOutcome?.({ kind: 'dropped', isRestart })
  }

  private handleHostState(frame: HostStateFrame): void {
    if (this.destroyed || this.blocked) return
    this.opts.onDialOutcome?.({ kind: 'host-waiting', state: frame.state, phase: frame.phase ?? null })
  }

  private handleDialError(close: HostSocketClose): void {
    const isRestart = close.opened && close.code === HOST_SOCKET_CLOSE.restarting
    if (isRestart) {
      this.logConnection('waiting socket signaled ready', { reason: close.reason || String(close.code) })
      if (!this.destroyed && !this.blocked) {
        this.opts.onDialOutcome?.({ kind: 'dial-failed', isRestart: true, isWaitReady: close.reason === 'ready' })
      }
      return
    }
    const isUnavailable = close.opened && close.code === HOST_SOCKET_CLOSE.unavailable
    const message = close.reason || (close.opened ? `socket closed before welcome (${close.code})` : 'websocket error')
    this.dialError = { message, code: null, at: Date.now() }
    this.logConnection('socket connection error', { message, code: null })
    this.logDialAttempt('failed', 'socket-error')
    if (!this.destroyed && !this.blocked) {
      this.opts.onDialOutcome?.(isUnavailable ? { kind: 'dial-failed', isUnavailable: true } : { kind: 'dial-failed' })
    }
  }

  private handleRefused(refused: RefusedFrame): void {
    this.socket?.close()
    this.socket = null
    const { code, message } = refused
    this.dialError = { message, code, at: Date.now() }
    this.logConnection('socket connection error', { message, code })
    this.logDialAttempt('failed', code === 'UNAUTHORIZED' ? 'unauthorized' : 'socket-error')
    if (code !== 'UNAUTHORIZED') {
      if (!this.destroyed && !this.blocked) this.opts.onDialOutcome?.({ kind: 'dial-failed' })
      return
    }
    if ((this.opts.grants && !this.sessionToken) || this.opts.guest) {
      void this.dialPreparation?.credential.then((dial) => {
        if (dial.kind === 'present' && dial.credential?.kind === 'access-token') this.refusedGrant = dial.credential.token
      })
      this.blockAuthFailure()
      return
    }
    if (this.authRefreshAttempted) {
      this.blockAuthFailure()
      return
    }
    this.authRefreshAttempted = true
    void this.recoverAuthentication()
  }

  private async acceptConnectedSocket(generation: number): Promise<void> {
    const identity = this.dialPreparation?.identity
      ?? this.opts.verifyConnectedHost?.().catch(() => false)
      ?? Promise.resolve(true)
    const credential = this.dialPreparation?.credential
    this.dialPreparation = null
    const accepted = await identity
    if (this.destroyed || generation !== this.connectedGeneration || !this.isConnected) return
    if (!accepted) {
      this.logDialAttempt('failed', 'identity-mismatch')
      this.destroy('identity-mismatch')
      this.opts.onDialOutcome?.({ kind: 'identity-mismatch' })
      return
    }

    this.markAccepted()
    const dialed = credential ? await credential : null
    const admittedWith = dialed?.kind === 'present' && dialed.credential?.kind === 'access-token' ? dialed.credential.token : null
    void this.presentToken(generation, admittedWith, admittedWith !== null)
    if (this.authRefreshAttempted) {
      if (this.authRefreshResetTimer) clearTimeout(this.authRefreshResetTimer)
      this.authRefreshResetTimer = setTimeout(() => { this.authRefreshAttempted = false }, 30_000)
    }
  }

  private markAccepted(): void {
    this.dialError = null
    this.isAcceptedConnection = true
    for (const event of this.pendingHostEvents.splice(0)) this.events.receive(event)
    const shouldReset = this.hasOpened && !this.recovered
    this.hasOpened = true
    this.attempt = 0
    this.setStatus('connected')
    this.logConnection('socket opened', {
      recovered: this.recovered,
      pendingRequests: this.pendingRequestSummary(),
    })
    this.logDialAttempt('connected', null)
    if (shouldReset) for (const listener of this.resetListeners) listener()
    this.opts.onDialOutcome?.({ kind: 'accepted', recovered: this.recovered })
    this.flushQueuedRequests()
  }

  private async recoverAuthentication(): Promise<void> {
    let refreshResult: RefreshResult = 'unavailable'
    try { refreshResult = await this.refreshToken() } catch {}
    if (this.destroyed) return
    if (refreshResult === 'unavailable') {
      this.authRefreshAttempted = false
      if (!this.blocked) this.opts.onDialOutcome?.({ kind: 'dial-failed' })
      return
    }
    if (refreshResult !== 'refreshed') {
      this.blockAuthFailure()
      return
    }
    this.setStatus(this.hasOpened ? 'reconnecting' : 'connecting')
    this.dialSocket()
  }

  private async transcribeAudio(samples: Float32Array, options?: VoiceTranscriptionOptions, ctx?: IpcContext): Promise<{ error: string | null; transcript: string | null }> {
    if (samples.length > MAX_VOICE_SAMPLES) {
      return {
        error: `Voice recordings can be up to ${MAX_VOICE_RECORDING_MINUTES} minutes long.`,
        transcript: null,
      }
    }

    const wav = encodePcm16Wav(samples)
    if (this.opts.grants) {
      const bytes = new Uint8Array(wav)
      const chunks: string[] = []
      const chunkSize = 24_576
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))))
      }
      return this.invoke('transcribeAudio', [chunks.join(''), options, ctx])
    }
    let response = await this.postVoiceRecording(wav, options)
    if (response.status === 401 && await this.refreshToken() === 'refreshed') {
      response = await this.postVoiceRecording(wav, options)
    }

    const bodySchema = z.object({
      error: z.string().nullable().optional(),
      transcript: z.string().nullable().optional(),
    })
    let body: z.infer<typeof bodySchema> = {}
    try {
      const parsed = bodySchema.safeParse(await response.json())
      if (parsed.success) body = parsed.data
    } catch {}
    if (!response.ok) {
      return { error: body.error || `Voice upload failed (${response.status})`, transcript: null }
    }
    return {
      error: body.error ?? null,
      transcript: body.transcript ?? null,
    }
  }

  private postVoiceRecording(wav: ArrayBuffer, options?: VoiceTranscriptionOptions): Promise<Response> {
    const hasVocabulary = Boolean(options?.vocabulary.length)
    const body = options?.vocabulary.length ? encodeVoiceUpload(wav, options).buffer : wav
    const headers = { 'content-type': hasVocabulary ? VOICE_UPLOAD_CONTENT_TYPE : 'audio/wav' }
    if (this.sessionToken) Object.assign(headers, { authorization: `Bearer ${this.sessionToken}` })
    return fetch(`${this.opts.serverUrl}/voice/transcribe`, {
      method: 'POST',
      headers,
      body,
    })
  }

  invoke<M extends RpcInvokeMethod>(method: M, args: Parameters<SolusAPI[M]>): Promise<Awaited<ReturnType<SolusAPI[M]>>> {
    if (this.destroyed) return Promise.reject(this.closedReason)
    if (this.blocked) return Promise.reject(new TransportDisconnectedError())
    if (this.unreachable) return Promise.reject(new HostUnreachableError(this.opts.serverId ?? this.opts.serverUrl))
    const id = String(this.nextId++)
    return new Promise<Awaited<ReturnType<SolusAPI[M]>>>((resolve, reject) => {
      const entry: RequestEntry = {
        method,
        args,
        state: 'queued',
        resolve: resolve as (value: RpcInvocationResult) => void,
        reject,
        queuedAt: Date.now(),
      }
      this.requests.set(id, entry)
      if (this.isConnected) this.sendRequest(id, entry)
    })
  }

  private flushQueuedRequests(): void {
    for (const [id, request] of this.requests) {
      if (request.state === 'queued') this.sendRequest(id, request)
    }
  }

  setUnreachable(unreachable: boolean): void {
    this.unreachable = unreachable
    if (!unreachable) return
    const error = new HostUnreachableError(this.opts.serverId ?? this.opts.serverUrl)
    for (const [id, request] of this.requests) {
      this.requests.delete(id)
      request.reject?.(error)
    }
  }

  private sendRequest(id: string, request: RequestEntry): void {
    request.state = 'sent'
    try {
      this.socket?.rpc(id, request.method, request.args)
    } catch (error) {
      this.requests.delete(id)
      request.reject?.(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private handleResult({ id, result, error }: RpcResultFrame): void {
    const current = this.requests.get(id)
    if (!current) return
    this.requests.delete(id)
    if (error) {
      current.reject?.(new HostRpcError(error.message ?? 'rpc error', error.code))
    } else {
      current.resolve?.(result as RpcInvocationResult)
    }
  }

  private requeueSentRequests(): void {
    const queuedAt = Date.now()
    for (const request of this.requests.values()) {
      if (request.state !== 'sent') continue
      request.state = 'queued'
      request.queuedAt = queuedAt
    }
  }

  private rejectAllRequests(): void {
    const error = this.destroyed ? this.closedReason : new TransportDisconnectedError()
    for (const request of this.requests.values()) request.reject?.(error)
    this.requests.clear()
  }

  private async refreshToken(): Promise<RefreshResult> {
    const previous = this.sessionToken
    const refreshed = this.opts.refreshToken
      ? await this.opts.refreshToken()
      : await refreshHostSession(fetch, this.opts.serverUrl, previous, REFRESH_TIMEOUT_MS)
    if (refreshed.result !== 'refreshed' || !refreshed.sessionToken) return refreshed.result === 'refreshed' ? 'unavailable' : refreshed.result
    await this.opts.onSessionTokenRefreshed?.(refreshed.sessionToken, previous)
    return 'refreshed'
  }

  private blockAuthFailure(): void {
    if (this.blocked) return
    this.blocked = true
    this.blockedSessionToken = this.sessionToken
    this.hangUp('auth blocked')
    this.setStatus('blocked')
    this.rejectAllRequests()
    this.opts.onDialOutcome?.({ kind: 'auth-blocked' })
    this.opts.onAuthFailed?.()
  }

  reconnectNow(): void {
    if (this.destroyed || this.blocked) return
    this.hangUp('reconnect now')
    this.setStatus(this.hasOpened ? 'reconnecting' : 'connecting')
    this.dialSocket()
  }

  private setStatus(status: ConnectionStatus): void {
    if (this.status === status && this.lastNotifiedAttempt === this.attempt) return
    this.status = status
    this.lastNotifiedAttempt = this.attempt
    this.opts.onStatusChange?.(status, this.attempt)
  }

  private pendingRequestSummary(): Array<{ id: string; method: RpcInvokeMethod; state: RequestEntry['state']; ageMs: number }> {
    const now = Date.now()
    return [...this.requests].map(([id, request]) => ({
      id,
      method: request.method,
      state: request.state,
      ageMs: now - request.queuedAt,
    }))
  }

  private logConnection<Data extends object>(message: string, data: Data): void {
    console.info(`[solus:ws] ${message}`, {
      clientInstanceId: this.clientInstanceId,
      status: this.status,
      ...data,
    })
  }

  private logDialAttempt(outcome: DialAttemptOutcome, reason: string | null): void {
    const timing = this.dialTiming
    if (!timing) return
    this.dialTiming = null
    this.logConnection('connection attempt', {
      outcome,
      reason,
      serverUrl: timing.serverUrl,
      totalMs: Date.now() - timing.startedAt,
      credentialMs: timing.credentialMs ?? null,
      identityMs: timing.identityMs ?? null,
      socketOpenMs: timing.socketOpenMs ?? null,
    })
  }

  async probe(): Promise<void> {
    if (this.destroyed || this.blocked || this.wakeProbeInFlight) return
    if (!this.isConnected) {
      throw new Error('socket is not connected')
    }
    this.wakeProbeInFlight = true
    const startedAt = Date.now()
    try {
      await withTimeout(this.invoke(WAKE_PROBE_METHOD, []), WAKE_PROBE_TIMEOUT_MS)
    } catch (error) {
      if (this.isConnected && this.lastInboundAt >= startedAt) {
        this.logConnection('wake probe late, socket still receiving', { waitedMs: Date.now() - startedAt })
        return
      }
      this.hangUp('wake probe failed')
      throw error
    } finally {
      this.wakeProbeInFlight = false
    }
  }
}

export type RefreshResult = 'refreshed' | 'fresh' | 'unauthorized' | 'unavailable'

const accessTokenEndSchema = z.object({ exp: z.number() })

export function accessTokenEndsAt(token: string): number | null {
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '='))
    const claims = accessTokenEndSchema.safeParse(JSON.parse(json))
    return claims.success ? claims.data.exp * 1000 : null
  } catch {
    return null
  }
}

function missingGrantOf(grants: GrantSource): MissingGrant {
  const refusal = grants.refusal?.() ?? null
  if (refusal) return { kind: 'refused', refusal }
  return grants.isSignedOut() ? { kind: 'signed-out' } : { kind: 'unanswered' }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs)
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (err) => { clearTimeout(timer); reject(err) },
    )
  })
}
