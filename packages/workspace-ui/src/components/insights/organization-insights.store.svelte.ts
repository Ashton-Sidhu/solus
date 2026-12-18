import { SvelteMap } from 'svelte/reactivity'
import { cloudAccount } from '@solus/client-core/cloud-account'
import { localApi } from '@solus/client-core/local-api'
import {
  organizationInsightsRequests,
  type OrganizationInsightsRequests,
  type OrganizationInsightsResult,
} from '@solus/client-core/organization-insights-requests'
import { webCloudApi } from '@solus/client-core/sdk/cloud-api'
import { uplinkAccountSource } from '@solus/client-core/uplink-account'
import { insightIdentity } from '@solus/contracts/insight-identity'
import type { MetricsTurnTrace } from '@solus/contracts/observability-types'
import type {
  OrganizationInsightsFilter,
  OrganizationInsightsPage,
  OrganizationInsightsPageRequest,
  OrganizationInsightsSummary,
} from '@solus/contracts/organization-insights'
import type { AccountResponse } from '@solus/contracts/uplink'
import {
  insightsOrganizations,
  organizationListingSummary,
  organizationTurnRow,
  organizationTurnTrace,
  ORGANIZATION_DEFAULT_RANGE,
  type InsightsOrganization,
} from './lib/organization-insights'
import { resolveRange, type ResolvedRange, type TimeRange } from './lib/time-range'
import type { TurnRow, TurnSort, TurnStatusFilter } from './lib/turn-rows'
import type { TimeSelection } from './lib/volume'


export type OrganizationInsightsStatus = 'idle' | 'loading' | 'ready' | 'signed-out' | 'forbidden' | 'offline' | 'error'

export type TurnTraceRead =
  | { status: 'loading' }
  | { status: 'ready'; value: MetricsTurnTrace }
  | { status: 'failed'; message: string }

export interface OrganizationTurn {
  read: TurnTraceRead | undefined
  rows: TurnRow[]
  onOpenTurn: (traceId: string) => void
  onOpenSpan: (spanId: string | null) => void
}

export interface OrganizationInsightsPorts {
  requests: () => OrganizationInsightsRequests | null
  readAccount: () => Promise<AccountResponse | null> | null
  now: () => number
  searchDelayMs: number
}

const DEFAULT_PORTS: OrganizationInsightsPorts = {
  requests: () => {
    if (localApi.organizationInsightsSummary !== undefined) return localApi
    const account = cloudAccount()
    return account ? organizationInsightsRequests(webCloudApi(account.consoleUrl, account.session)) : null
  },
  readAccount: () => uplinkAccountSource()?.readAccount() ?? null,
  now: () => Date.now(),
  searchDelayMs: 180,
}

type Failure = Exclude<OrganizationInsightsResult<unknown>, { kind: 'ok' }>

export const ORGANIZATION_PAGE_SIZE = 25

export class OrganizationInsightsStore {
  organizations = $state<InsightsOrganization[] | null>(null)
  organizationId = $state<string | null>(null)

  range = $state<TimeRange>(ORGANIZATION_DEFAULT_RANGE)
  window = $state<ResolvedRange>({ from: 0, to: 0 })
  selection = $state.raw<TimeSelection | null>(null)
  listedSelection = $state.raw<TimeSelection | null>(null)
  statusFilter = $state<TurnStatusFilter | null>(null)
  search = $state('')
  hostId = $state<string | null>(null)
  userId = $state<string | null>(null)
  sort = $state<TurnSort>({ key: 'startedAt', dir: 'desc' })
  pageIndex = $state(0)
  pageSize = $state(ORGANIZATION_PAGE_SIZE)

  status = $state<OrganizationInsightsStatus>('idle')
  errorMessage = $state<string | null>(null)
  summary = $state.raw<OrganizationInsightsSummary | null>(null)
  private rangeRead = $state.raw<OrganizationInsightsSummary | null>(null)
  readonly listingSummary = $derived(this.summary && organizationListingSummary(this.summary))
  readonly rangeSummary = $derived(this.rangeRead && organizationListingSummary(this.rangeRead))
  rows = $state.raw<TurnRow[]>([])
  pageLoading = $state(false)
  readonly traces = new SvelteMap<string, TurnTraceRead>()

  private pageCursors: (string | undefined)[] = [undefined]
  private appliedSearch = ''
  private generation = 0
  private pageGeneration = 0
  private searchTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly ports: OrganizationInsightsPorts = DEFAULT_PORTS) {}

  nameOf(organizationId: string): string | null {
    return this.organizations?.find((organization) => organization.organizationId === organizationId)?.name ?? null
  }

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

  open(organizationId: string): Promise<void> {
    if (organizationId !== this.organizationId) {
      this.organizationId = organizationId
      this.resetView()
    }
    return this.refresh()
  }

  refresh(): Promise<void> {
    this.window = resolveRange(this.range, this.ports.now())
    return this.readAll()
  }

  setRange(range: TimeRange): Promise<void> {
    this.range = range
    this.selection = null
    this.returnToFirstPage()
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

  setSort(sort: TurnSort): Promise<void> {
    this.sort = sort
    this.returnToFirstPage()
    return this.setPage(0)
  }

  setPageSize(pageSize: number): Promise<void> {
    this.pageSize = pageSize
    this.returnToFirstPage()
    return this.setPage(0)
  }

  setSearch(text: string): void {
    this.search = text
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null
      const next = text.trim()
      if (next !== this.appliedSearch) void this.narrow(() => (this.appliedSearch = next))
    }, this.ports.searchDelayMs)
  }

  async setPage(pageIndex: number): Promise<void> {
    if (!this.organizationId || pageIndex < 0 || pageIndex >= this.pageCursors.length) return
    this.pageIndex = pageIndex
    const organizationId = this.organizationId
    const requests = this.ports.requests()
    if (!requests) return this.fail({ kind: 'signed-out' })
    const read = ++this.pageGeneration
    this.pageLoading = true
    const result = await requests.organizationInsightsTurns(organizationId, this.pageRequest())
    if (read !== this.pageGeneration || organizationId !== this.organizationId) return
    this.pageLoading = false
    if (result.kind === 'ok') this.showPage(result.value)
    else this.fail(result)
  }

  traceFor(hostId: string, traceId: string): TurnTraceRead | undefined {
    return this.traces.get(traceKey(hostId, traceId))
  }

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
    const result = await requests.organizationInsightsTurn(organizationId, insightIdentity(hostId, traceId))
    if (organizationId !== this.organizationId) return
    this.traces.set(
      key,
      result.kind === 'ok'
        ? { status: 'ready', value: organizationTurnTrace(result.value) }
        : { status: 'failed', message: result.kind === 'forbidden' ? TURN_NOT_VISIBLE : failureMessage(result) },
    )
  }

  filter(listed: TimeSelection = this.selection ?? this.window): OrganizationInsightsFilter {
    const filter: OrganizationInsightsFilter = { since: new Date(listed.from).toISOString(), until: new Date(listed.to).toISOString() }
    if (this.statusFilter) filter.status = this.statusFilter
    if (this.appliedSearch) filter.search = this.appliedSearch
    if (this.hostId) filter.hostId = this.hostId
    if (this.userId) filter.userId = this.userId
    return filter
  }

  private pageRequest(): OrganizationInsightsPageRequest {
    return {
      ...this.filter(),
      cursor: this.pageCursors[this.pageIndex],
      limit: this.pageSize,
      sort: this.sort.key,
      direction: this.sort.dir,
    }
  }

  private showPage(page: OrganizationInsightsPage): void {
    this.rows = page.items.map(organizationTurnRow)
    this.pageCursors.length = this.pageIndex + 1
    if (page.nextCursor) this.pageCursors.push(page.nextCursor)
  }

  private returnToFirstPage(): void {
    this.pageIndex = 0
    this.pageCursors = [undefined]
  }

  private narrow(change: () => void): Promise<void> {
    change()
    this.returnToFirstPage()
    return this.readAll()
  }

  private async readAll(): Promise<void> {
    const organizationId = this.organizationId
    if (!organizationId) return
    const requests = this.ports.requests()
    if (!requests) return this.fail({ kind: 'signed-out' })
    const read = ++this.generation
    const pageRead = ++this.pageGeneration
    const { selection } = this
    if (this.status !== 'ready') this.status = 'loading'
    this.pageLoading = true
    const [summary, page, range] = await Promise.all([
      requests.organizationInsightsSummary(organizationId, this.filter()),
      requests.organizationInsightsTurns(organizationId, this.pageRequest()),
      selection ? requests.organizationInsightsSummary(organizationId, this.filter(this.window)) : null,
    ])
    if (read !== this.generation || organizationId !== this.organizationId) return
    if (pageRead === this.pageGeneration) this.pageLoading = false
    if (summary.kind !== 'ok') return this.fail(summary)
    if (page.kind !== 'ok') return this.fail(page)
    if (range && range.kind !== 'ok') return this.fail(range)
    this.summary = summary.value
    this.rangeRead = range?.value ?? summary.value
    this.listedSelection = selection
    if (pageRead === this.pageGeneration) this.showPage(page.value)
    this.status = 'ready'
    this.errorMessage = null
  }

  private fail(result: Failure): void {
    this.pageLoading = false
    this.status = result.kind
    this.errorMessage = failureMessage(result)
    if (result.kind === 'signed-out' || result.kind === 'forbidden') {
      this.summary = null
      this.rows = []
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
    this.returnToFirstPage()
    this.summary = null
    this.rows = []
    this.status = 'idle'
    this.errorMessage = null
    this.traces.clear()
  }
}

function traceKey(hostId: string, traceId: string): string {
  return `${hostId}\n${traceId}`
}

const TURN_NOT_VISIBLE = 'This turn is not one you can see, or it is no longer stored.'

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
