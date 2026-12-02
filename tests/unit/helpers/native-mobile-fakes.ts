import type { z } from 'zod'
import { BrowserFrameSubscriber } from '@solus/client-core/browser-frame-subscriber'
import { HostEventSubscriber } from '@solus/client-core/host-event-subscriber'
import type { DialError } from '@solus/client-core/host-diagnostics'
import type { DialOutcome } from '@solus/client-core/host-supervisor'
import type { WsTransportOptions } from '@solus/client-core/ws-transport'
import type { HostEventMap } from '@solus/contracts/host-events'
import type { WireNormalizedEvent } from '@solus/contracts/types'
import { HostConnections, type HostTransport } from '../../../apps/mobile/solus-core/features/hosts/host-connections'
import { HostRegistry } from '../../../apps/mobile/solus-core/features/hosts/host-registry'
import { deviceHostListSource } from '@solus/client-core/host-list-source'
import type { DirectoryHost, UplinkDirectory } from '@solus/contracts/uplink'
import { ACCOUNT_GRANT_KEY } from '../../../apps/mobile/solus-core/features/account/keychain-token-store'
import { memoryKeyValueStore, memorySecretStore, type SecretStore } from '../../../apps/mobile/solus-core/platform/ports'
import { healthBase, signedHealth } from './signing-host'

type Handler = (...args: never[]) => unknown

/** A host's RPC surface as a table of handlers; calls are recorded in order. */
export class FakeApi {
  readonly calls: Array<{ method: string; args: unknown[] }> = []
  readonly handlers = new Map<string, Handler>()

  on(method: string, handler: Handler): this {
    this.handlers.set(method, handler)
    return this
  }

  callsOf(method: string): unknown[][] {
    return this.calls.filter((call) => call.method === method).map((call) => call.args)
  }

  surface(): object {
    return new Proxy({}, {
      get: (_target, property) => {
        const method = String(property)
        return async (...args: unknown[]) => {
          this.calls.push({ method, args })
          const handler = this.handlers.get(method)
          if (!handler) throw new Error(`unexpected call ${method}`)
          return (handler as (...values: unknown[]) => unknown)(...args)
        }
      },
    })
  }
}

export class FakeTransport implements HostTransport {
  readonly events = new HostEventSubscriber()
  readonly frames = new BrowserFrameSubscriber()
  serverUrl: string
  dials = 0
  destroyed = false
  /** What the link last told the transport: past the grace, queued calls fail at once. */
  unreachable = false
  /** How the last dial failed, as `WsTransport` keeps it. */
  lastDialError: DialError | null = null
  private opened = false
  private report: ((outcome: DialOutcome) => void) | null = null
  private resetCallback: (() => void) | null = null
  private readonly dialWaiters: Array<{ count: number; resolve(): void }> = []
  /** The token held when the host blocked this transport, as `WsTransport` keeps it. */
  private blockedSessionToken: string | null = null

  constructor(readonly options: WsTransportOptions, readonly api: FakeApi) {
    this.serverUrl = options.serverUrl
  }

  /** The session token the next dial presents, read from its owner as `WsTransport` reads it. */
  get sessionToken(): string {
    return this.options.sessionToken?.() ?? ''
  }

  start(): void {
    this.blockedSessionToken = null
    this.dials += 1
    for (let index = this.dialWaiters.length - 1; index >= 0; index--) {
      if (this.dialWaiters[index]!.count <= this.dials) this.dialWaiters.splice(index, 1)[0]!.resolve()
    }
  }
  whenDialed(count: number): Promise<void> {
    return this.dials >= count ? Promise.resolve() : new Promise((resolve) => this.dialWaiters.push({ count, resolve }))
  }
  async probe(): Promise<void> {}
  buildSolusApi(): object { return this.api.surface() }
  onReset(callback: () => void): () => void {
    this.resetCallback = callback
    return () => { this.resetCallback = null }
  }
  attachDialOutcomeReporter(report: (outcome: DialOutcome) => void): void { this.report = report }
  switchServerUrl(serverUrl: string): void { this.serverUrl = serverUrl }
  hasUntriedSessionToken(): boolean {
    return this.blockedSessionToken !== null && !!this.sessionToken && this.sessionToken !== this.blockedSessionToken
  }
  setUnreachable(unreachable: boolean): void { this.unreachable = unreachable }
  destroy(): void { this.destroyed = true }
  /** The requests the host may send down this socket, by event name. */
  readonly serverRequests = new Map<string, (payload: unknown) => Promise<unknown>>()
  onServerRequest<Payload, Reply>(event: string, payload: z.ZodType<Payload>, handle: (payload: Payload) => Promise<Reply>, unreadable: Reply): () => void {
    this.serverRequests.set(event, async (wire) => {
      const parsed = payload.safeParse(wire)
      return parsed.success ? handle(parsed.data) : unreadable
    })
    return () => { this.serverRequests.delete(event) }
  }

  /** What the real transport does after a dial: verify identity, then report. */
  async accept(recovered = false): Promise<void> {
    const ok = this.options.verifyConnectedHost ? await this.options.verifyConnectedHost() : true
    if (!ok) {
      this.report?.({ kind: 'identity-mismatch' })
      return
    }
    // As in WsTransport: only a later connection that lost its server session resets.
    if (this.opened && !recovered) this.resetCallback?.()
    this.opened = true
    this.report?.({ kind: 'accepted', recovered })
  }

  fail(kind: 'dial-failed' | 'dropped' | 'auth-blocked', error?: DialError): void {
    if (error) this.lastDialError = error
    if (kind === 'auth-blocked') this.blockedSessionToken = this.sessionToken
    this.report?.({ kind })
  }

  emit<K extends keyof HostEventMap>(type: K, payload: HostEventMap[K]): void {
    this.events.receive({ type, payload, occurredAt: Date.now() })
  }

  emitSession(sessionId: string, event: WireNormalizedEvent): void {
    this.emit('session.eventReceived', { sessionId, event })
  }
}

/** Timers the test advances by hand: no sleeps. */
export class ManualTimers {
  private next = 1
  readonly pending = new Map<number, () => void>()
  setTimeoutFn = ((callback: () => void) => {
    const id = this.next++
    this.pending.set(id, callback)
    return id
  }) as unknown as typeof setTimeout
  clearTimeoutFn = ((id: number) => { this.pending.delete(id) }) as unknown as typeof clearTimeout
  runAll(): void {
    const callbacks = [...this.pending.values()]
    this.pending.clear()
    for (const callback of callbacks) callback()
  }
}

/** Hosts at fixed urls that answer `/health` as `installationIds` names, and sign a nonce with that installation's key. */
export function healthFetch(installationIds: Record<string, string>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const installationId = installationIds[healthBase(input) ?? '']
    if (!installationId) throw new Error('unreachable')
    return Response.json(signedHealth(input, installationId, { name: 'Studio Mac', os: 'macos' }))
  }) as typeof fetch
}

export function createHostWorld(options: {
  fetch?: typeof fetch
  api?: () => FakeApi
  preferSavedRouteOrder?: boolean
} = {}) {
  const storage = memoryKeyValueStore()
  const secrets = memorySecretStore()
  // The account directory the catalog reads; null is signed out. The person's host
  // list is in device storage, as on a signed-out phone (plans/033 §2).
  let directory: UplinkDirectory | null = null
  const registry = new HostRegistry(storage, secrets, () => ({ listDirectory: async () => directory, isSignedOut: () => directory === null }))
  void registry.useListSource(deviceHostListSource(storage))
  /** The account directory lists these hosts (null: signed out), and the catalog reads it. */
  const answerDirectory = async (hosts: DirectoryHost[] | null): Promise<void> => {
    directory = hosts ? { directoryUrl: 'https://app.solus.sh', hosts, workspaces: [] } : null
    await registry.refreshDirectory()
  }
  const timers = new ManualTimers()
  const transports: FakeTransport[] = []
  const grants: string[] = []
  const grantOptions: Array<{ refused?: string } | undefined> = []
  const connections = new HostConnections({
    registry,
    preferSavedRouteOrder: options.preferSavedRouteOrder,
    createTransport: (transportOptions) => {
      const transport = new FakeTransport(transportOptions, options.api?.() ?? new FakeApi())
      transports.push(transport)
      return transport
    },
    hostAccessToken: async (host, options) => {
      grants.push(host.id)
      grantOptions.push(options)
      return `grant-for-${host.id}`
    },
    isSignedOut: () => false,
    dialOrganizationId: (host) => host.uplink?.organizationIds?.[0] ?? null,
    organizationId: () => null,
    solusApiRoutes: () => [],
    solusApiAccessToken: async () => null,
    fetch: options.fetch ?? healthFetch({}),
    clientVersion: '1.4.0',
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  })
  return { storage, secrets, registry, answerDirectory, connections, transports, timers, grants, grantOptions }
}

export async function flushPromises(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
}

/** A sign-in kept in the keychain from an earlier run, as the mobile account stores it. */
export async function seedAccountGrant(secrets: SecretStore, options: { userId: string; refreshToken?: string }): Promise<void> {
  await secrets.set(ACCOUNT_GRANT_KEY, JSON.stringify({
    refreshToken: options.refreshToken ?? 'rt-seeded',
    idToken: 'id-token',
    identity: { sub: options.userId, email: 'a@b.c', emailVerified: true, name: null, picture: null },
    signedInAt: 0,
  }))
}
