import type { HostRegistration } from '@solus/contracts/uplink'
import type { SessionRecord, SessionRecordUpsert } from '@solus/contracts/types'
import { createLogger } from '../logger'
import {
  ackDelivery,
  deliveryActorOf,
  deliveryDestinations,
  dropQueuedFor,
  listDelivery,
  kindSupported,
  markKindUnsupported,
  onDeliveryQueued,
  queueSessionReports,
  type DeliveryDestination,
} from './delivery-queue'
import { readSessionExecutions } from '../data/sessions/session-executions'
import { readOwnPublishedSessions, isOrganizationWork, onSessionRecordChanged } from '../data/sessions/session-records'
import { onSessionStateChanged } from '../data/sessions/session-lifecycle'
import { onSessionViewChanged } from '../data/sessions/session-states'
import { listedCloudCopies, readPersonalSessions } from './mirror/personal-session'
import { isChat } from '@solus/contracts/chat'
import { LOCAL_ORGANIZATION_ID } from '../admission/principal'
import type { FetchLike } from '../admission/access-tokens'
import { DelegationError } from './delegations'
import { personOfMirrorScope } from '../data/sessions/mirror-scope'
import { RUNNER_BATCH_LIMIT, RUNNER_DELIVER_PATH, RUNNER_REQUEST_INVALID, runnerDeliverRefusalSchema, runnerDeliverResponseSchema, unknownKindError, type RunnerDeliverRequest } from '@solus/contracts/runner-delivery'
import { RUNNER_BATCH_BYTES, type DeliveryKind } from './runner-protocol'

const ROLLOUT_KINDS: ReadonlySet<DeliveryKind> = new Set(['webhooks', 'turn-diff', 'personal-session'])

const log = createLogger('main', 'runner-delivery')


export interface DeliveryDelegations {
  accessToken(userId: string, organizationId: string | null, resource: { kind: 'api' }): Promise<string>
}

export interface RunnerDeliveryDeps {
  registration: () => HostRegistration | null
  delegations: DeliveryDelegations
  owner: () => string | null
  freshStanding?: () => Promise<void>
  onRefused?: (userId: string) => void
  fetchImpl?: FetchLike
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
  now?: () => number
  collectWindowMs?: number
}

export interface RunnerDeliveryStatus {
  error: string | null
}

export const COLLECT_WINDOW_MS = 5_000
const RETRY_BASE_MS = 1_000
const RETRY_MAX_MS = 60_000
const WAITING_POLL_MS = 5 * 60_000
const REQUEST_TIMEOUT_MS = 15_000
const REPORT_BATCH_SIZE = 100

const keyOf = (destination: DeliveryDestination): string => `${destination.organizationId}\u0000${destination.actorUserId}`

type TokenOutcome = { kind: 'ok'; token: string } | { kind: 'waiting' } | { kind: 'dropped' } | { kind: 'failed' }

export class RunnerDelivery {
  private readonly waiting = new Map<string, { until: number; reason: string }>()
  private status: RunnerDeliveryStatus = { error: null }
  private running = false
  private wanted = false
  private attempts = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private isWaitingPoll = false
  private unsubscribes: Array<() => void> = []
  private unfollowRecords: Array<() => void> = []
  private readonly changedPersonal = new Set<string>()
  private personalReports: Promise<void> = Promise.resolve()
  private stopped = false

  constructor(private readonly deps: RunnerDeliveryDeps) {}

  currentStatus(): RunnerDeliveryStatus {
    return { error: this.status.error }
  }

  start(): void {
    this.stopped = false
    this.unsubscribes.push(onDeliveryQueued(() => this.kick()))
    this.followRecords()
    this.kick()
  }

  async stop(): Promise<void> {
    this.stopped = true
    for (const unsubscribe of this.unsubscribes.splice(0)) unsubscribe()
    this.followRecords()
    this.clearTimer()
  }

  registrationChanged(): void {
    this.waiting.clear()
    this.attempts = 0
    this.followRecords()
    this.kick()
  }

  retryWaiting(): void {
    this.waiting.clear()
    if (this.stopped) return
    this.wanted = true
    if (this.running) return
    this.schedule(0)
  }

  private followRecords(): void {
    const wanted = !this.stopped && this.deps.registration() !== null
    if (wanted && this.unfollowRecords.length === 0) {
      this.unfollowRecords = [
        onSessionRecordChanged((record) => this.reportSession(record)),
        onSessionStateChanged((sessionId) => this.reportPersonalSession(sessionId)),
        onSessionViewChanged(({ sessionId }) => this.reportPersonalSession(sessionId)),
      ]
    } else if (!wanted) {
      for (const unfollow of this.unfollowRecords.splice(0)) unfollow()
    }
  }

  kick(): void {
    if (this.stopped) return
    this.wanted = true
    if (this.running || (this.timer && !this.isWaitingPoll)) return
    this.schedule(this.deps.collectWindowMs ?? COLLECT_WINDOW_MS)
  }

  async reportStoredSessions(sessionIds: readonly string[]): Promise<void> {
    for (let start = 0; start < sessionIds.length; start += REPORT_BATCH_SIZE) {
      if (!this.deps.registration()) return
      const records = await readOwnPublishedSessions(sessionIds.slice(start, start + REPORT_BATCH_SIZE))
      for (const [organizationId, group] of Map.groupBy(records.values(), record => record.organizationId)) {
        const executions = await readSessionExecutions(organizationId, group.map(record => record.sessionId))
        for (const record of group) record.execution = executions.get(record.sessionId)?.execution
      }
      this.reportPublished([...records.values()])
    }
  }

  private reportSession(record: SessionRecord): void {
    const { sessionId } = record
    if (isOrganizationWork(record)) this.reportPublished([record])
    else this.reportPersonalSession(sessionId)
  }

  private reportPublished(records: SessionRecord[]): void {
    const registration = this.deps.registration()
    if (!registration) return
    const items = records.map(record => {
      const facts: SessionRecordUpsert = { ...record, runnerHostId: registration.hostId }
      if (isChat(record.cwd)) facts.privateToOwner = true
      return { destination: { organizationId: record.organizationId, actorUserId: deliveryActorOf(record.ownerKey) }, record: facts }
    })
    queueSessionReports({ kind: 'session', items })
  }

  reportCloudCopies(): void {
    if (this.deps.registration()) for (const sessionId of listedCloudCopies()) this.reportPersonalSession(sessionId)
  }

  reportPersonalSession(sessionId: string): void {
    if (!this.deps.registration() || this.changedPersonal.has(sessionId)) return
    this.changedPersonal.add(sessionId)
    if (this.changedPersonal.size > 1) return
    this.personalReports = this.personalReports.then(async () => {
      const ids = [...this.changedPersonal]
      this.changedPersonal.clear()
      for (let start = 0; start < ids.length; start += REPORT_BATCH_SIZE) {
        await this.reportPersonalBatch(ids.slice(start, start + REPORT_BATCH_SIZE))
      }
    })
  }

  private async reportPersonalBatch(ids: string[]): Promise<void> {
    try {
      const reports = await readPersonalSessions(ids)
      const items = reports.filter(item => kindSupported(item.destination.organizationId, 'personal-session'))
      queueSessionReports({ kind: 'personal-session', items })
    } catch (error) {
      if (ids.length > 1) {
        const middle = Math.floor(ids.length / 2)
        await this.reportPersonalBatch(ids.slice(0, middle))
        await this.reportPersonalBatch(ids.slice(middle))
        return
      }
      log.warn('personal_session_report_failed', { sessionId: ids[0], error: error instanceof Error ? error.message : String(error) })
    }
  }

  private schedule(delayMs: number, options: { isWaitingPoll?: boolean } = {}): void {
    this.clearTimer()
    const setTimeoutFn = this.deps.setTimeoutFn ?? setTimeout
    this.isWaitingPoll = options.isWaitingPoll ?? false
    this.timer = setTimeoutFn(() => {
      this.timer = null
      void this.cycle()
    }, delayMs)
    this.timer.unref?.()
  }

  private clearTimer(): void {
    if (!this.timer) return
    const clearTimeoutFn = this.deps.clearTimeoutFn ?? clearTimeout
    clearTimeoutFn(this.timer)
    this.timer = null
  }

  private async cycle(): Promise<void> {
    if (this.running || this.stopped) return
    this.running = true
    this.wanted = false
    try {
      const outcome = await this.deliverAll()
      if (this.stopped) return
      if (outcome === 'idle') {
        this.attempts = 0
        this.status.error = null
        if (this.wanted) this.schedule(this.deps.collectWindowMs ?? COLLECT_WINDOW_MS)
        else if (this.waiting.size > 0) this.schedule(WAITING_POLL_MS, { isWaitingPoll: true })
      } else if (outcome === 'unregistered') {
        this.attempts = 0
      } else {
        this.attempts += 1
        this.schedule(Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (this.attempts - 1)))
      }
    } finally {
      this.running = false
    }
  }

  private async deliverAll(): Promise<'idle' | 'unregistered' | 'failed'> {
    const registration = this.deps.registration()
    if (!registration) return 'unregistered'
    const apiUrl = registration.apiUrl
    if (!apiUrl) {
      this.fail('runner_no_api', new Error('This host was registered before it knew its Solus API. Register it again.'))
      return 'failed'
    }
    const now = this.deps.now?.() ?? Date.now()
    let failed = false
    const destinations = deliveryDestinations().filter((destination) => destination.organizationId !== LOCAL_ORGANIZATION_ID)
    if (destinations.length) await this.deps.freshStanding?.()
    for (const destination of destinations) {
      const waiting = this.waiting.get(keyOf(destination))
      if (waiting && waiting.until > now) continue
      const token = await this.tokenFor(destination)
      if (token.kind === 'waiting' || token.kind === 'dropped') continue
      if (token.kind === 'failed') { failed = true; continue }
      const delivered = await this.deliverDestination(apiUrl, registration.hostId, destination, token.token)
      if (delivered !== 'ok') failed = true
    }
    return failed ? 'failed' : 'idle'
  }

  private async tokenFor(destination: DeliveryDestination): Promise<TokenOutcome> {
    const actor = destination.actorUserId || this.deps.owner()
    if (!actor) return this.wait(destination, 'nobody to deliver as yet')
    const organizationId = personOfMirrorScope(destination.organizationId) ? null : destination.organizationId
    try {
      const token = await this.deps.delegations.accessToken(actor, organizationId, { kind: 'api' })
      this.waiting.delete(keyOf(destination))
      return { kind: 'ok', token }
    } catch (error) {
      if (!(error instanceof DelegationError) || error.code === 'ORGANIZATION_API_UNAVAILABLE') {
        this.fail('runner_token_unavailable', error instanceof Error ? error : new Error(String(error)))
        return { kind: 'failed' }
      }
      if (error.code === 'ORGANIZATION_AUTHORITY_MISSING') return this.wait(destination, error.message)
      const dropped = dropQueuedFor(destination)
      log.info('runner_rows_dropped', { organizationId: destination.organizationId, actorUserId: actor, dropped, reason: error.message })
      return { kind: 'dropped' }
    }
  }

  private wait(destination: DeliveryDestination, reason: string): TokenOutcome {
    if (!this.waiting.has(keyOf(destination))) log.info('runner_destination_waiting', { organizationId: destination.organizationId, actorUserId: destination.actorUserId, reason })
    this.waiting.set(keyOf(destination), { until: (this.deps.now?.() ?? Date.now()) + WAITING_POLL_MS, reason })
    return { kind: 'waiting' }
  }

  private async deliverDestination(apiUrl: string, hostId: string, destination: DeliveryDestination, token: string): Promise<'ok' | 'failed'> {
    for (;;) {
      const items = listDelivery(destination, RUNNER_BATCH_LIMIT, RUNNER_BATCH_BYTES)
      if (items.length === 0) return 'ok'
      const body: RunnerDeliverRequest = { hostId, items }
      const answered = await this.post(apiUrl, token, destination.organizationId, body)
      if (answered.kind === 'refused' && answered.status === 400 && answered.error === RUNNER_REQUEST_INVALID) {
        const newer = [...new Set(items.map((item) => item.kind))].filter((kind) => ROLLOUT_KINDS.has(kind))
        if (!newer.length) return 'failed'
        for (const kind of newer) markKindUnsupported(destination.organizationId, kind)
        continue
      }
      if (answered.kind === 'unauthorized' || (answered.kind === 'refused' && answered.status === 403)) {
        const actor = destination.actorUserId || this.deps.owner()
        if (actor) this.deps.onRefused?.(actor)
      }
      if (answered.kind !== 'ok') return 'failed'
      const parsed = runnerDeliverResponseSchema.safeParse(answered.body)
      if (!parsed.success) {
        this.fail('runner_delivery_unreadable', new Error('The Solus API answered with an unreadable delivery receipt'))
        return 'failed'
      }
      const { lastSeq, failed } = parsed.data
      const acked = ackDelivery(destination, lastSeq, failed)
      for (const kind of new Set(failed.flatMap((entry) => items.find((item) => item.seq === entry.seq && entry.error === unknownKindError(item.kind))?.kind ?? []))) {
        markKindUnsupported(destination.organizationId, kind)
      }
      log.info('runner_delivered', { hostId, organizationId: destination.organizationId, sent: items.length, acked, lastSeq, failed: failed.length })
      if (lastSeq < items[items.length - 1].seq) {
        this.fail('runner_delivery_deferred', new Error(`The Solus API deferred item ${items.find((item) => item.seq > lastSeq)?.seq ?? lastSeq + 1}`))
        return 'failed'
      }
    }
  }

  private async post(apiUrl: string, token: string, organizationId: string, body: RunnerDeliverRequest): Promise<
    | { kind: 'ok'; body: unknown }
    | { kind: 'unauthorized' }
    | { kind: 'refused'; status: number; error: string | null }
    | { kind: 'unreachable'; error: string }
  > {
    let response: Response
    try {
      response = await this.request(`${new URL(apiUrl).origin}${RUNNER_DELIVER_PATH}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
      })
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err))
      this.fail('runner_delivery_unreachable', error)
      return { kind: 'unreachable', error: error.message }
    }
    if (response.status === 401) {
      this.fail('runner_delivery_unauthorized', new Error(`${RUNNER_DELIVER_PATH} answered 401 for ${organizationId}`))
      return { kind: 'unauthorized' }
    }
    if (!response.ok) {
      const detail = runnerDeliverRefusalSchema.safeParse(await response.json().catch(() => ({})))
      const error = detail.success ? detail.data.error : null
      this.fail('runner_delivery_refused', new Error(`${RUNNER_DELIVER_PATH} answered ${response.status}${error ? ` ${error}` : ''}`))
      return { kind: 'refused', status: response.status, error }
    }
    return { kind: 'ok', body: await response.json().catch(() => null) }
  }

  private request(url: string, init: RequestInit): Promise<Response> {
    const fetchImpl: FetchLike = this.deps.fetchImpl ?? fetch
    return fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  }

  private fail(event: string, error: Error): void {
    this.status.error = error.message
    log.warn(event, { error: error.message, attempts: this.attempts })
  }
}
