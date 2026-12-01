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
  insightsOrganizations,
  ORGANIZATION_DEFAULT_RANGE,
  ORGANIZATION_SORT_FIELDS,
  type InsightsOrganization,
} from './lib/organization-insights'
import { resolveRange, type ResolvedRange, type TimeRange } from './lib/time-range'
import type { TurnRow, TurnSort, TurnStatusFilter } from './lib/turn-rows'
import type { TimeSelection } from './lib/volume'

/**
 * Insights in an organization's scope (docs/user/insights.md): the organization's
 * turns from Solus Cloud, as many as the caller may see (docs/insights-visibility.md:
 * Solus Cloud decides, the client only shows the answer). One per client: the
 * Insights page reads it on desktop and web, and leaving the page keeps the view.
 *
 * Every read carries a generation, so an answer to an older filter never replaces a
 * newer one. A failed read says why: signed out, not a member (`forbidden`), Solus
 * Cloud did not answer (`offline`), or an error. Offline or an error keeps the last
 * answer on screen under its notice; signed out and forbidden clear it.
 */

export type OrganizationInsightsStatus = 'idle' | 'loading' | 'ready' | 'signed-out' | 'forbidden' | 'offline' | 'error'

/** One turn's waterfall as the detail panel reads it. */
export type TurnTraceRead =
  | { status: 'loading' }
  | { status: 'ready'; value: OrganizationInsightsTrace }
  | { status: 'failed'; message: string }

/** An organization's turn as the detail panel shows it: the page reads it from Solus Cloud and hands it over. */
export interface OrganizationTurn {
  read: TurnTraceRead | undefined
  /** The turns on screen, for the turn's baselines and its session's prompts. */
  rows: TurnRow[]
  onOpenTurn: (traceId: string) => void
  onOpenSpan: (spanId: string) => void
}

export interface OrganizationInsightsPorts {
  /** Null with no account on this client. */
  requests: () => OrganizationInsightsRequests | null
  /** The account with its organizations; null when there is no account source. */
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

export const ORGANIZATION_PAGE_SIZE = 25

export class OrganizationInsightsStore {
  /** The organizations of the signed-in account; null until the account is read. */
  organizations = $state<InsightsOrganization[] | null>(null)
  organizationId = $state<string | null>(null)

  range = $state<TimeRange>(ORGANIZATION_DEFAULT_RANGE)
  /** The range resolved when it was read, so a relative window does not slide between reads. */
  window = $state<ResolvedRange>({ from: 0, to: 0 })
  /** A brush on the histogram narrows the listing to its instants. */
  selection = $state<TimeSelection | null>(null)
  statusFilter = $state<TurnStatusFilter | null>(null)
  /** The search as typed; the reads use it once typing pauses. */
  search = $state('')
  hostId = $state<string | null>(null)
  userId = $state<string | null>(null)
  sort = $state<TurnSort>({ key: 'startedAt', dir: 'desc' })
  pageIndex = $state(0)
  pageSize = $state(ORGANIZATION_PAGE_SIZE)

  status = $state<OrganizationInsightsStatus>('idle')
  errorMessage = $state<string | null>(null)
  summary = $state.raw<OrganizationInsightsSummary | null>(null)
  page = $state.raw<OrganizationInsightsPage | null>(null)
  /** A page read in flight, beside a summary already on screen. */
  pageLoading = $state(false)
  readonly traces = new SvelteMap<string, TurnTraceRead>()

  private appliedSearch = ''
  private generation = 0
  private pageGeneration = 0
  private searchTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly ports: OrganizationInsightsPorts = DEFAULT_PORTS) {}

  nameOf(organizationId: string): string | null {
    return this.organizations?.find((organization) => organization.organizationId === organizationId)?.name ?? null
  }

  /** Reads the account's organizations, for the scope switch. A failed read keeps the last list. */
  async loadOrganizations(): Promise<void> {
    const read = this.ports.readAccount()
    if (!read) {
      this.organizations = []
      return
    }
    const account = await read.catch(() => null)
    if (account) this.organizations = insightsOrganizations(account)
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
    return this.readAll()
  }

  setRange(range: TimeRange): Promise<void> {
    this.range = range
    this.selection = null
    this.pageIndex = 0
    return this.refresh()
  }

  setSelection(selection: TimeSelection | null): Promise<void> {
    return this.narrow(() => (this.selection = selection))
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

  /** A new order starts the list over; the summary does not change. */
  setSort(sort: TurnSort): Promise<void> {
    this.sort = sort
    return this.setPage(0)
  }

  setPageSize(pageSize: number): Promise<void> {
    this.pageSize = pageSize
    return this.setPage(0)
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
    const result = await requests.organizationInsightsTurns(organizationId, this.pageRequest())
    if (read !== this.pageGeneration || organizationId !== this.organizationId) return
    this.pageLoading = false
    if (result.kind === 'ok') this.page = result.value
    else this.fail(result)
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
      this.traces.set(key, { status: 'failed', message: failureMessage({ kind: 'signed-out' }) })
      return
    }
    this.traces.set(key, { status: 'loading' })
    const result = await requests.organizationInsightsTrace(organizationId, { hostId, traceId })
    if (organizationId !== this.organizationId) return
    this.traces.set(
      key,
      result.kind === 'ok'
        ? { status: 'ready', value: result.value }
        : { status: 'failed', message: result.kind === 'forbidden' ? TURN_NOT_VISIBLE : failureMessage(result) },
    )
  }

  /** What every read narrows by; a filter not in force is left out. */
  filter(): OrganizationInsightsFilter {
    const listed = this.selection ?? this.window
    const filter: OrganizationInsightsFilter = { from: listed.from, to: listed.to }
    if (this.statusFilter) filter.status = this.statusFilter
    if (this.appliedSearch) filter.search = this.appliedSearch
    if (this.hostId) filter.hostId = this.hostId
    if (this.userId) filter.userId = this.userId
    return filter
  }

  private pageRequest() {
    return {
      ...this.filter(),
      pageIndex: this.pageIndex,
      pageSize: this.pageSize,
      sortField: ORGANIZATION_SORT_FIELDS[this.sort.key],
      sortDir: this.sort.dir,
    }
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
    const [summary, page] = await Promise.all([
      requests.organizationInsightsSummary(organizationId, this.filter()),
      requests.organizationInsightsTurns(organizationId, this.pageRequest()),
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
    this.selection = null
    this.statusFilter = null
    this.search = ''
    this.appliedSearch = ''
    this.hostId = null
    this.userId = null
    this.sort = { key: 'startedAt', dir: 'desc' }
    this.pageIndex = 0
    this.summary = null
    this.page = null
    this.status = 'idle'
    this.errorMessage = null
    this.traces.clear()
  }
}

function traceKey(hostId: string, traceId: string): string {
  return `${hostId}\n${traceId}`
}

const TURN_NOT_VISIBLE = 'This turn is not one you can see, or it is no longer stored.'

/** What the page says for each failure of the organization's reads. */
export function failureMessage(result: Failure): string {
  switch (result.kind) {
    case 'signed-out':
      return 'Sign in to Solus Cloud to see your organization’s Insights.'
    case 'forbidden':
      return 'You are not a member of this organization.'
    case 'offline':
      return 'Solus Cloud did not answer. Check your connection and try again.'
    case 'error':
      return result.message ?? 'Solus Cloud could not read these turns. Try again.'
  }
}

export const organizationInsightsStore = new OrganizationInsightsStore()
