import { SvelteMap } from 'svelte/reactivity'
import { cloudAccount } from '@solus/client-core/cloud-account'
import { localApi } from '@solus/client-core/local-api'
import {
  webOrganizationInsightsRequests,
  type OrganizationInsightsRequests,
  type OrganizationInsightsResult,
} from '@solus/client-core/organization-insights-requests'
import { uplinkAccountSource } from '@solus/client-core/uplink-account'
import type {
  OrganizationInsightsFilter,
  OrganizationInsightsPage,
  OrganizationInsightsSummary,
  OrganizationInsightsTrace,
} from '@solus/contracts/organization-insights'
import type { AccountResponse } from '@solus/contracts/uplink'
import {
  chartBuckets,
  ORGANIZATION_DEFAULT_RANGE,
  ORGANIZATION_PAGE_SIZE,
  ownedOrganizations,
  type ChartBuckets,
  type OwnedOrganization,
} from './lib/organization-insights'
import { resolveRange, type ResolvedRange, type TimeRange } from './lib/time-range'
import type { TurnStatusFilter } from './lib/turn-rows'

/**
 * Insights in an organization's scope (docs/insights.md "Organization scope"): every
 * member's turns, from every host that sends Insights, read from Solus Cloud for an
 * owner of the organization. One per client: the Insights page reads it on desktop and
 * web, and leaving the page keeps the view, so coming back shows the same answer.
 *
 * Every read carries a generation, so an answer to an older filter never replaces a
 * newer one. A failed read says why: signed out, not an owner (`forbidden`), Solus
 * Cloud did not answer (`offline`), or an error. Offline or an error keeps the last
 * answer on screen under its notice; signed out and forbidden clear it.
 */

export type OrganizationInsightsStatus = 'idle' | 'loading' | 'ready' | 'signed-out' | 'forbidden' | 'offline' | 'error'

/** One turn's waterfall as the sheet and the trace page read it. */
export type TurnTraceRead =
  | { status: 'loading' }
  | { status: 'ready'; value: OrganizationInsightsTrace }
  | { status: 'failed'; reason: Exclude<OrganizationInsightsStatus, 'idle' | 'loading' | 'ready'>; message: string }

export interface OrganizationInsightsPorts {
  /** Null with no account on this client. */
  requests: () => OrganizationInsightsRequests | null
  /** The account with its organizations and roles; null when there is no account source. */
  readAccount: () => Promise<AccountResponse | null> | null
  now: () => number
  /** How long a typed search waits for the next key before it reads. */
  searchDelayMs: number
}

const DEFAULT_PORTS: OrganizationInsightsPorts = {
  requests: () => {
    // Desktop main holds the token and answers through the preload bridge; the web
    // client signs each call with the page's own account sign-in.
    if (localApi.organizationInsightsSummary !== undefined) return localApi
    const account = cloudAccount()
    return account ? webOrganizationInsightsRequests(account.consoleUrl, account.session) : null
  },
  readAccount: () => uplinkAccountSource()?.readAccount() ?? null,
  now: () => Date.now(),
  searchDelayMs: 180,
}

type Failure = Exclude<OrganizationInsightsResult<unknown>, { kind: 'ok' }>

export class OrganizationInsightsStore {
  /** The organizations this person owns; null until the account is read. */
  organizations = $state<OwnedOrganization[] | null>(null)
  organizationId = $state<string | null>(null)

  range = $state<TimeRange>(ORGANIZATION_DEFAULT_RANGE)
  /** The range resolved when it was read, so a relative window does not slide between reads. */
  window = $state<ResolvedRange>({ from: 0, to: 0 })
  buckets = $state<ChartBuckets>({ unit: 'day', bucketStart: 0, bucketMs: 1 })
  statusFilter = $state<TurnStatusFilter | null>(null)
  /** The search as typed; the reads use it once typing pauses. */
  search = $state('')
  hostId = $state<string | null>(null)
  userId = $state<string | null>(null)
  model = $state<string | null>(null)
  pageIndex = $state(0)

  status = $state<OrganizationInsightsStatus>('idle')
  errorMessage = $state<string | null>(null)
  summary = $state.raw<OrganizationInsightsSummary | null>(null)
  page = $state.raw<OrganizationInsightsPage | null>(null)
  /** A page read in flight, beside a summary already on screen. */
  pageLoading = $state(false)
  /** The turn open in the sheet, by host and trace. */
  openTurn = $state<{ hostId: string; traceId: string; tab: 'transcript' | 'trace' } | null>(null)
  readonly traces = new SvelteMap<string, TurnTraceRead>()

  private appliedSearch = ''
  private generation = 0
  private pageGeneration = 0
  private searchTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly ports: OrganizationInsightsPorts = DEFAULT_PORTS) {}

  /** The organization's name, when this person owns it. */
  nameOf(organizationId: string): string | null {
    return this.organizations?.find((organization) => organization.organizationId === organizationId)?.name ?? null
  }

  /** Reads which organizations this person owns, for the scope switch. A failed read keeps the last list. */
  async loadOrganizations(): Promise<void> {
    const read = this.ports.readAccount()
    if (!read) {
      this.organizations = []
      return
    }
    const account = await read.catch(() => null)
    if (account) this.organizations = ownedOrganizations(account)
    else this.organizations ??= []
  }

  /** Shows one organization. Another organization starts from the default view; the same one reads again. */
  open(organizationId: string): Promise<void> {
    if (organizationId !== this.organizationId) {
      this.organizationId = organizationId
      this.resetView()
    }
    return this.refresh()
  }

  /** Reads the summary and the page again, with a relative range resolved to now. */
  refresh(): Promise<void> {
    this.window = resolveRange(this.range, this.ports.now())
    this.buckets = chartBuckets(this.window)
    return this.readAll()
  }

  setRange(range: TimeRange): Promise<void> {
    this.range = range
    this.pageIndex = 0
    return this.refresh()
  }

  setStatusFilter(status: TurnStatusFilter | null): Promise<void> {
    return this.narrow(() => (this.statusFilter = status))
  }

  setHost(hostId: string | null): Promise<void> {
    return this.narrow(() => (this.hostId = hostId))
  }

  setMember(userId: string | null): Promise<void> {
    return this.narrow(() => (this.userId = userId))
  }

  setModel(model: string | null): Promise<void> {
    return this.narrow(() => (this.model = model))
  }

  /** The search reads once typing pauses; each key starts the wait again. */
  setSearch(text: string): void {
    this.search = text
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null
      const next = text.trim()
      if (next !== this.appliedSearch) void this.narrow(() => (this.appliedSearch = next))
    }, this.ports.searchDelayMs)
  }

  /** Another page of the same turns: the summary does not change. */
  async setPage(pageIndex: number): Promise<void> {
    if (!this.organizationId || pageIndex < 0) return
    this.pageIndex = pageIndex
    const organizationId = this.organizationId
    const requests = this.ports.requests()
    if (!requests) return this.fail({ kind: 'signed-out' })
    const read = ++this.pageGeneration
    this.pageLoading = true
    const result = await requests.organizationInsightsTurns(organizationId, { ...this.filter(), pageIndex, pageSize: ORGANIZATION_PAGE_SIZE })
    if (read !== this.pageGeneration || organizationId !== this.organizationId) return
    this.pageLoading = false
    if (result.kind === 'ok') this.page = result.value
    else this.fail(result)
  }

  openSheet(hostId: string, traceId: string, tab: 'transcript' | 'trace' = 'transcript'): void {
    this.openTurn = { hostId, traceId, tab }
    void this.readTrace(hostId, traceId)
  }

  closeSheet(): void {
    this.openTurn = null
  }

  traceFor(hostId: string, traceId: string): TurnTraceRead | undefined {
    return this.traces.get(traceKey(hostId, traceId))
  }

  /** One turn's spans. A turn that finished does not change, so a good read is kept. */
  async readTrace(hostId: string, traceId: string): Promise<void> {
    const organizationId = this.organizationId
    const key = traceKey(hostId, traceId)
    if (!organizationId || this.traces.get(key)?.status === 'ready') return
    const requests = this.ports.requests()
    if (!requests) {
      this.traces.set(key, failedTrace({ kind: 'signed-out' }))
      return
    }
    this.traces.set(key, { status: 'loading' })
    const result = await requests.organizationInsightsTrace(organizationId, { hostId, traceId })
    if (organizationId !== this.organizationId) return
    this.traces.set(key, result.kind === 'ok' ? { status: 'ready', value: result.value } : failedTrace(result))
  }

  /** What every read narrows by; a filter not in force is left out. */
  filter(): OrganizationInsightsFilter {
    const filter: OrganizationInsightsFilter = { from: this.window.from, to: this.window.to }
    if (this.statusFilter) filter.status = this.statusFilter
    if (this.appliedSearch) filter.search = this.appliedSearch
    if (this.hostId) filter.hostId = this.hostId
    if (this.userId) filter.userId = this.userId
    if (this.model) filter.model = this.model
    return filter
  }

  private narrow(change: () => void): Promise<void> {
    change()
    this.pageIndex = 0
    return this.readAll()
  }

  private async readAll(): Promise<void> {
    const organizationId = this.organizationId
    if (!organizationId) return
    const requests = this.ports.requests()
    if (!requests) return this.fail({ kind: 'signed-out' })
    const read = ++this.generation
    const pageRead = ++this.pageGeneration
    if (this.status !== 'ready') this.status = 'loading'
    this.pageLoading = true
    const filter = this.filter()
    const [summary, page] = await Promise.all([
      requests.organizationInsightsSummary(organizationId, { ...filter, bucketStart: this.buckets.bucketStart, bucketMs: this.buckets.bucketMs }),
      requests.organizationInsightsTurns(organizationId, { ...filter, pageIndex: this.pageIndex, pageSize: ORGANIZATION_PAGE_SIZE }),
    ])
    if (read !== this.generation || organizationId !== this.organizationId) return
    if (pageRead === this.pageGeneration) this.pageLoading = false
    if (summary.kind !== 'ok') return this.fail(summary)
    if (page.kind !== 'ok') return this.fail(page)
    this.summary = summary.value
    if (pageRead === this.pageGeneration) this.page = page.value
    this.status = 'ready'
    this.errorMessage = null
  }

  private fail(result: Failure): void {
    this.pageLoading = false
    this.status = result.kind
    this.errorMessage = failureMessage(result)
    // What a person may not read, or can no longer read, leaves the screen.
    if (result.kind === 'signed-out' || result.kind === 'forbidden') {
      this.summary = null
      this.page = null
    }
  }

  private resetView(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.searchTimer = null
    this.range = ORGANIZATION_DEFAULT_RANGE
    this.statusFilter = null
    this.search = ''
    this.appliedSearch = ''
    this.hostId = null
    this.userId = null
    this.model = null
    this.pageIndex = 0
    this.summary = null
    this.page = null
    this.status = 'idle'
    this.errorMessage = null
    this.openTurn = null
    this.traces.clear()
  }
}

function traceKey(hostId: string, traceId: string): string {
  return `${hostId}\n${traceId}`
}

function failedTrace(result: Failure): TurnTraceRead {
  return { status: 'failed', reason: result.kind, message: failureMessage(result) }
}

/** What the page says for each failure. */
export function failureMessage(result: Failure): string {
  switch (result.kind) {
    case 'signed-out':
      return 'Sign in to Solus Cloud to see your organization’s Insights.'
    case 'forbidden':
      return 'Only an owner of this organization can see its Insights.'
    case 'offline':
      return 'Solus Cloud did not answer. Check your connection and try again.'
    case 'error':
      return result.message ?? 'Solus Cloud could not read these turns. Try again.'
  }
}

export const organizationInsightsStore = new OrganizationInsightsStore()
