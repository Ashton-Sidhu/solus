import { chooseRoute, dialableRoutes, earlierRouteBack, EARLIER_ROUTE_RECHECK_MS, ROUTE_HOLD_BACK_MS, type DialChoices, type HostRoute, type RouteCheck } from '@solus/contracts/host-routes'
import { newHealthNonce, routeNeedsProof } from '@solus/contracts/host-identity'
import type { HostWaitState } from '@solus/contracts/host-socket'
import type { HostApi } from './host-api'
import type { HostEventSubscriber } from './host-event-subscriber'
import { HostFacts, type HostPresence } from './host-facts'
import { HostSupervisor, type DialOutcome } from './host-supervisor'
import type { LinkReadiness, RefusedReason } from './host-readiness'
import type { DialError } from './host-diagnostics'
import type { AddressReader, HostConnectionCheck } from './host-connection-check'
import type { WakeSignal } from './wake-signals'
import { readHostHealth, type HostHealth } from './host-http'


export interface LinkTransport {
  readonly events: HostEventSubscriber
  readonly serverUrl: string
  start(options?: { hostConfirmed?: boolean }): void
  probe(): Promise<void>
  switchServerUrl(serverUrl: string): void
  attachDialOutcomeReporter(report: (outcome: DialOutcome) => void): void
  setUnreachable(unreachable: boolean): void
  readonly lastDialError?: DialError | null
  destroy(): void
}

export interface HostLinkOptions {
  hostId: string
  transport: LinkTransport
  api: HostApi
  routes(): readonly HostRoute[]
  fallbackRoutes?(): readonly HostRoute[]
  dialChoices?(): DialChoices
  preferSavedRouteOrder?: boolean
  answersAsHost: RouteCheck
  cloudUrl?(): string | null
  fetchImpl?: typeof fetch
  readAddress?: AddressReader
  clientOrigin?: string
  localHostId?: string | null
  presence?: HostPresence
  onReadinessChange?: (readiness: LinkReadiness, attempt: number) => void
  onOutcome?: (outcome: DialOutcome) => void
  onConnectionCheck?: () => void
  onRouteChange?: (url: string) => void
  onAdvertised?: (advertised: AdvertisedHost) => void
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
}

export class HostLink {
  readonly hostId: string
  readonly transport: LinkTransport
  readonly api: HostApi
  readonly events: HostEventSubscriber
  readonly supervisor: HostSupervisor
  readonly facts: HostFacts
  private earlierRecheck: ReturnType<typeof setTimeout> | null = null
  private chosenUrl: string | null = null
  private sessionUrl: string | null = null
  private heldBack: { url: string; until: number } | null = null
  private isDestroyed = false
  private lastConnectionCheck: HostConnectionCheck | null = null
  private connectionCheckRun: Promise<void> | null = null

  constructor(private readonly options: HostLinkOptions) {
    this.hostId = options.hostId
    this.transport = options.transport
    this.api = options.api
    this.events = options.transport.events
    this.facts = new HostFacts(options.hostId, { api: options.api, events: this.events, presence: options.presence })
    this.supervisor = new HostSupervisor({
      transport: {
        start: () => this.dial(),
        probe: () => this.transport.probe(),
        setUnreachable: (unreachable) => this.transport.setUnreachable(unreachable),
      },
      onSessionChange: (change) => {
        this.facts.sessionChanged(change)
        if (change === 'lost') return
        const { serverUrl } = this.transport
        if (change === 'recovered' && serverUrl !== this.sessionUrl) void this.facts.refresh('capabilities', { force: true })
        this.sessionUrl = serverUrl
      },
      onReadinessChange: (readiness, attempt) => {
        if (readiness === 'ready') this.lastConnectionCheck = null
        this.scheduleEarlierRecheck()
        options.onReadinessChange?.(readiness, attempt)
      },
      setTimeoutFn: options.setTimeoutFn,
      clearTimeoutFn: options.clearTimeoutFn,
    })
    this.transport.attachDialOutcomeReporter((outcome) => {
      if (outcome.kind === 'dial-failed' && !outcome.isRestart && this.chosenUrl) this.heldBack = { url: this.chosenUrl, until: Date.now() + ROUTE_HOLD_BACK_MS }
      if (outcome.kind !== 'host-waiting') this.chosenUrl = null
      this.supervisor.report(outcome)
      options.onOutcome?.(outcome)
    })
    this.facts.subscribe((key) => {
      const info = key === 'serverInfo' ? this.facts.value('serverInfo') : null
      if (info?.routes && info.identityKey) options.onAdvertised?.({ routes: info.routes, identityKey: info.identityKey })
    })
  }

  get readiness(): LinkReadiness {
    return this.supervisor.readiness
  }

  get attempt(): number {
    return this.supervisor.attempt
  }

  get refusedReason(): RefusedReason | null {
    return this.supervisor.refusedReason
  }

  get lastSeenAt(): number | null {
    return this.supervisor.lastSeenAt
  }

  get away(): boolean {
    return this.supervisor.away
  }

  get sessionGeneration(): number {
    return this.supervisor.sessionGeneration
  }

  get waitState(): HostWaitState | null {
    return this.supervisor.waitState
  }

  get waitPhase(): string | null {
    return this.supervisor.waitPhase
  }

  get connectionCheck(): HostConnectionCheck | null {
    return this.lastConnectionCheck
  }

  get isCheckingConnection(): boolean {
    return this.connectionCheckRun !== null
  }

  checkConnection(): Promise<void> {
    this.connectionCheckRun ??= this.runConnectionCheck()
    this.options.onConnectionCheck?.()
    return this.connectionCheckRun
  }

  start(): void {
    if (this.options.presence === 'gone') return
    this.supervisor.start()
  }

  dialNow(): void {
    if (this.options.presence === 'gone') return
    this.supervisor.dialNow()
  }

  wake(signal: WakeSignal): void {
    if (this.options.presence === 'gone') return
    this.supervisor.handleWakeSignal(signal)
    if (this.readiness === 'ready') void this.returnToEarlierRoute()
  }

  followRoutes(): void {
    const dialable = this.dialable()
    if (dialable.some((route) => route.url === this.transport.serverUrl)) {
      if (this.readiness === 'ready') void this.returnToEarlierRoute()
      this.scheduleEarlierRecheck()
      return
    }
    const [first] = dialable
    if (!first) return
    const wasReady = this.readiness === 'ready'
    this.aimAt(first.url)
    if (wasReady) this.supervisor.dialNow()
  }

  destroy(): void {
    if (this.isDestroyed) return
    this.isDestroyed = true
    this.clearEarlierRecheck()
    this.supervisor.destroy()
    this.transport.destroy()
    this.facts.dispose()
  }

  private async runConnectionCheck(): Promise<void> {
    try {
      const { runConnectionCheck } = await import('./host-connection-check')
      const check = await runConnectionCheck({
        routes: this.dialable(),
        cloudUrl: this.options.cloudUrl?.() ?? null,
        answersAsHost: this.options.answersAsHost,
        fetchImpl: this.options.fetchImpl ?? fetch,
        readAddress: this.options.readAddress,
      })
      if (!this.isDestroyed && this.readiness !== 'ready') this.lastConnectionCheck = check
    } finally {
      this.connectionCheckRun = null
      if (!this.isDestroyed) this.options.onConnectionCheck?.()
    }
  }

  private dialable(): HostRoute[] {
    return dialableRoutes(this.options.routes(), this.options.clientOrigin ?? '', this.options.localHostId ?? null, this.options.dialChoices?.())
  }

  private candidates(): HostRoute[] {
    const dialable = this.dialable()
    const { heldBack } = this
    if (!heldBack || heldBack.until <= Date.now()) return dialable
    const others = dialable.filter((route) => route.url !== heldBack.url)
    return others.length > 0 ? others : dialable
  }

  private dial(): void {
    this.chosenUrl = null
    const dialable = this.candidates()
    const fallback = dialableRoutes(this.options.fallbackRoutes?.() ?? [], this.options.clientOrigin ?? '', this.options.localHostId ?? null)
    const needsProof = dialable.some(routeNeedsProof)
    if (dialable.length === 0 && fallback.length === 0 && this.options.routes().length > 0) {
      this.reportDialFailed()
      return
    }
    if (dialable.length < 2 && fallback.length === 0 && !needsProof) {
      if (dialable[0]) this.aimAt(dialable[0].url)
      this.transport.start()
      return
    }
    void (async () => {
      let route = await chooseRoute(dialable, this.options.answersAsHost, this.routeChoiceOptions())
      if (!route && fallback.length > 0) route = await chooseRoute(fallback, this.options.answersAsHost, this.routeChoiceOptions())
      if (this.isDestroyed) return
      if (!route && needsProof && dialable.every(routeNeedsProof)) {
        this.reportDialFailed()
        return
      }
      const aim = route ?? dialable.find((candidate) => !routeNeedsProof(candidate))
      if (aim) this.aimAt(aim.url)
      this.chosenUrl = route?.url ?? null
      this.transport.start({ hostConfirmed: route !== null })
    })()
  }

  private reportDialFailed(): void {
    const outcome: DialOutcome = { kind: 'dial-failed' }
    this.supervisor.report(outcome)
    this.options.onOutcome?.(outcome)
  }

  private async returnToEarlierRoute(): Promise<void> {
    const route = await earlierRouteBack(this.candidates(), this.transport.serverUrl, this.options.answersAsHost, this.routeChoiceOptions())
    if (!route || this.isDestroyed || this.readiness !== 'ready') return
    this.aimAt(route.url)
    this.supervisor.dialNow()
  }

  private scheduleEarlierRecheck(): void {
    this.clearEarlierRecheck()
    if (this.isDestroyed || this.readiness !== 'ready') return
    if (this.dialable().findIndex((route) => route.url === this.transport.serverUrl) < 1) return
    this.earlierRecheck = (this.options.setTimeoutFn ?? setTimeout)(() => {
      this.earlierRecheck = null
      void this.returnToEarlierRoute().finally(() => this.scheduleEarlierRecheck())
    }, EARLIER_ROUTE_RECHECK_MS)
  }

  private clearEarlierRecheck(): void {
    if (this.earlierRecheck) (this.options.clearTimeoutFn ?? clearTimeout)(this.earlierRecheck)
    this.earlierRecheck = null
  }

  private aimAt(url: string): void {
    if (this.transport.serverUrl === url) return
    this.transport.switchServerUrl(url)
    this.options.onRouteChange?.(url)
  }

  private routeChoiceOptions() {
    return {
      setTimeoutFn: this.options.setTimeoutFn,
      clearTimeoutFn: this.options.clearTimeoutFn,
      preferSavedOrder: this.options.preferSavedRouteOrder,
    }
  }
}

export type AdvertisedHost = { routes: HostRoute[]; identityKey: string }

export function isSavedHost(saved: { hostId: string }, health: HostHealth): boolean {
  return saved.hostId === health.hostId
}

export interface SavedHostIdentity {
  hostId: string
  identityKey?: string
}

export async function answersAsSavedHost(
  fetchImpl: typeof fetch,
  route: Pick<HostRoute, 'url' | 'source'>,
  saved: SavedHostIdentity,
  signal: AbortSignal,
  nonce: () => string = newHealthNonce,
): Promise<boolean> {
  if (!routeNeedsProof(route)) {
    const health = await readHostHealth(fetchImpl, route.url, signal)
    return !!health && isSavedHost(saved, health)
  }
  if (!saved.identityKey) return false
  const sent = nonce()
  const proofCode = import('@solus/contracts/host-proof')
  const health = await readHostHealth(fetchImpl, route.url, signal, sent)
  if (!health?.proof || !isSavedHost(saved, health)) return false
  const { verifyHostProof } = await proofCode
  return verifyHostProof(saved.identityKey, sent, health.hostId, health.proof)
}
