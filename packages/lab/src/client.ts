import { randomBytes } from 'node:crypto'
import { SOLUS_API_ORGANIZATION_HEADER } from '@solus/contracts/solus-api/request'
import { httpClient } from '@solus/client-core/http-request'
import { solusApi, solusApiOverSocket, type SolusApi } from '@solus/client-core/sdk/solus-api'
import { workspaceRecordMethods } from '@solus/client-core/workspace-records'
import { dialHostSocket, type DialedHostSocket } from '@solus/client-core/host-socket'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { RpcInvokeMethod } from '@solus/contracts/rpc'
import { isHostEvent, type HostEvent } from '@solus/contracts/host-events'
import { type HandshakeCredential, type HostKind, type SocketHandshake } from '@solus/contracts/uplink'
import type { LabIssuer } from './issuer'
import type { Persona } from './personas'


export class LabRpcError extends Error {
  constructor(readonly method: string, readonly code: string | undefined, message: string) {
    super(message)
    this.name = 'LabRpcError'
  }
}

export type DialOutcome =
  | { ok: true }
  | { ok: false; stage: 'socket'; code: string | null }

export interface LabClientOptions {
  persona: Persona
  hostUrl: string
  issuer?: LabIssuer
  accessToken?: () => Promise<string | null>
  sessionToken?: () => Promise<string>
  hostId: string
  hostKind: HostKind
  hostOwnerUserId?: string
  shareSecret?: string
  organizationId?: string
  credentialFree?: boolean
  localOwnerToken?: () => Promise<string>
  grantTtlSeconds?: number
  onTimeline?: (entry: TimelineEntry) => void
}

export interface TimelineEntry {
  at: number
  persona: string
  kind: 'dial' | 'rpc' | 'event' | 'disconnect'
  method?: string
  ok?: boolean
  code?: string
  detail?: unknown
}

type RpcArgs<M extends RpcInvokeMethod> = Parameters<SolusAPI[M]>
type RpcResult<M extends RpcInvokeMethod> = Awaited<ReturnType<SolusAPI[M]>>

export class LabClient {
  readonly persona: Persona
  readonly api: SolusApi
  readonly records: ReturnType<typeof workspaceRecordMethods>
  private socket: DialedHostSocket | null = null
  readonly events: HostEvent[] = []
  private readonly eventWaiters: Array<(event: HostEvent) => void> = []
  private disconnectedAt: number | null = null
  private readonly disconnectWaiters: Array<() => void> = []
  private readonly clientInstanceId = `lab-${randomBytes(12).toString('hex')}`

  constructor(private readonly options: LabClientOptions) {
    this.persona = options.persona
    const { persona } = options
    this.api = persona.kind === 'guest'
      ? solusApiOverSocket({ contextKey: () => persona.id, send: (request) => this.rpc('solusApiRequest', request) })
      : solusApi(httpClient({
        baseUrl: options.hostUrl,
        timeoutMs: 30_000,
        token: async () => options.credentialFree ? (await options.localOwnerToken?.()) ?? null : this.grant(),
        headers: () => persona.kind === 'org-member' ? [[SOLUS_API_ORGANIZATION_HEADER, persona.organizationId]] : [],
      }))
    this.records = workspaceRecordMethods(this.api)
  }

  get connected(): boolean {
    return this.socket?.isOpen ?? false
  }

  private async grant(): Promise<string | null> {
    const persona = this.persona
    if (persona.kind === 'guest') return null
    if (this.options.accessToken) return this.options.accessToken()
    if (!this.options.issuer) throw new Error('A LabClient needs an issuer or an access token source')
    return this.options.issuer.mint(persona, {
      hostId: this.options.hostId,
      hostKind: this.options.hostKind,
      hostOwnerUserId: this.options.hostOwnerUserId,
      ttlSeconds: this.options.grantTtlSeconds,
    })
  }

  async credential(): Promise<HandshakeCredential | undefined> {
    const persona = this.persona
    if (this.options.credentialFree) return undefined
    if (persona.kind === 'guest') {
      return this.options.shareSecret ? { kind: 'share-secret', secret: this.options.shareSecret, guestId: persona.guestId, displayName: persona.displayName } : undefined
    }
    if (this.options.sessionToken) return { kind: 'session-token', token: await this.options.sessionToken() }
    const token = await this.grant()
    if (!token) return undefined
    const organizationId = persona.kind === 'org-member' ? persona.organizationId : this.options.organizationId
    return organizationId ? { kind: 'access-token', token, organizationId } : { kind: 'access-token', token }
  }

  async connect(): Promise<DialOutcome> {
    return this.dial(await this.credential())
  }

  async dial(credential: HandshakeCredential | undefined): Promise<DialOutcome> {
    const handshake: SocketHandshake = credential ? { credential, clientInstanceId: this.clientInstanceId } : { clientInstanceId: this.clientInstanceId }
    this.disconnectedAt = null
    const dialed = await dialHostSocket(this.options.hostUrl, handshake, { timeoutMs: 10_000 })
    const outcome: DialOutcome = dialed.ok ? { ok: true } : { ok: false, stage: 'socket', code: dialed.code ?? dialed.message }
    this.timeline({ kind: 'dial', ok: outcome.ok, code: outcome.ok ? undefined : outcome.code ?? undefined })
    if (!dialed.ok) return outcome
    const socket = dialed.socket
    this.socket = socket
    socket.onEvent((event) => {
      if (!isHostEvent(event)) return
      this.events.push(event)
      this.timeline({ kind: 'event', method: event.type, detail: event.payload })
      for (const waiter of Array.from(this.eventWaiters)) waiter(event)
    })
    socket.onClose((close) => {
      this.disconnectedAt = Date.now()
      this.timeline({ kind: 'disconnect', detail: close.reason || close.code })
      for (const waiter of this.disconnectWaiters.splice(0)) waiter()
    })
    return outcome
  }

  async rpc<M extends RpcInvokeMethod>(method: M, ...args: RpcArgs<M>): Promise<RpcResult<M>> {
    const socket = this.socket
    if (!socket?.isOpen) throw new LabRpcError(method, 'DISCONNECTED', `${this.persona.id} is not connected`)
    const envelope = await socket.call(method, args, 30_000).catch((error: Error) => {
      throw new LabRpcError(method, 'TIMEOUT', error.message)
    })
    if (envelope.error) {
      this.timeline({ kind: 'rpc', method, ok: false, code: envelope.error.code })
      throw new LabRpcError(method, envelope.error.code, envelope.error.message ?? `${method} failed`)
    }
    this.timeline({ kind: 'rpc', method, ok: true })
    return envelope.result as RpcResult<M>
  }

  received<K extends HostEvent['type']>(type: K): Array<Extract<HostEvent, { type: K }>> {
    return this.events.filter((event): event is Extract<HostEvent, { type: K }> => event.type === type)
  }

  waitForEvent<K extends HostEvent['type']>(type: K, matches: (event: Extract<HostEvent, { type: K }>) => boolean = () => true, timeoutMs = 5_000): Promise<Extract<HostEvent, { type: K }>> {
    const already = this.received(type).find(matches)
    if (already) return Promise.resolve(already)
    return new Promise((resolveEvent, reject) => {
      const timeout = setTimeout(() => {
        const index = this.eventWaiters.indexOf(waiter)
        if (index >= 0) this.eventWaiters.splice(index, 1)
        reject(new Error(`${this.persona.id} did not receive ${type} within ${timeoutMs} ms`))
      }, timeoutMs)
      const isAwaited = (event: HostEvent): event is Extract<HostEvent, { type: K }> => event.type === type
      const waiter = (event: HostEvent) => {
        if (!isAwaited(event) || !matches(event)) return
        clearTimeout(timeout)
        const index = this.eventWaiters.indexOf(waiter)
        if (index >= 0) this.eventWaiters.splice(index, 1)
        resolveEvent(event)
      }
      this.eventWaiters.push(waiter)
    })
  }

  waitForDisconnect(timeoutMs: number): Promise<number> {
    if (this.disconnectedAt !== null) return Promise.resolve(this.disconnectedAt)
    if (!this.socket) return Promise.reject(new Error(`${this.persona.id} never connected`))
    return new Promise((resolveAt, reject) => {
      const timeout = setTimeout(() => reject(new Error(`${this.persona.id}'s socket stayed open for ${timeoutMs} ms`)), timeoutMs)
      this.disconnectWaiters.push(() => { clearTimeout(timeout); resolveAt(this.disconnectedAt ?? Date.now()) })
    })
  }

  close(): void {
    this.socket?.close()
    this.socket = null
  }

  private timeline(entry: Omit<TimelineEntry, 'at' | 'persona'>): void {
    this.options.onTimeline?.({ at: Date.now(), persona: this.persona.id, ...entry })
  }
}
