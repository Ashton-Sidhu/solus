import type { MetricsQueryResult, MetricsTurnSortField, MetricsValue } from '@solus/contracts/observability-types'
import { insightsStore as store } from './insights.store.svelte'
import { organizationInsightsStore as organization } from './organization-insights.store.svelte'
import { rowInstant } from './lib/chart-shape'
import { formatCost, formatDuration } from './lib/format'
import { railItemsFromEvents, railItemsFromTurns } from './lib/rail'
import { eventsWithinSelection, resultRendering, toEventTable, type ResultRendering } from './lib/result-shape'
import { labelForKind } from './lib/span-palette'
import type { TimeRange } from './lib/time-range'
import { graphFromSummary, pointsFromEvents, pointsFromTurns, type GraphData, type TurnMeasure } from './lib/turn-graph'
import {
  countByStatus,
  searchTurns,
  sortTurns,
  toTurnRows,
  withStatus,
  type TurnSort,
  type TurnSortKey,
  type TurnStatusFilter,
} from './lib/turn-rows'
import { pointWindow, withinSelection, type TimeSelection } from './lib/volume'

const SERVER_SORT = {
  startedAt: 'started_at',
  durationMs: 'duration_ms',
  costUsd: 'cost_usd',
  tokens: 'tokens',
  model: 'model',
  sessionId: 'session_id',
  prompt: 'prompt',
  host: 'host',
  user: 'user',
} as const satisfies Record<TurnSortKey, MetricsTurnSortField>

export class TurnListing {
  grouped = $state(false)
  graphMeasure = $state<TurnMeasure>('duration')
  chartMeasure = $state<string | undefined>(undefined)
  pointedKey = $state<string | null>(null)

  private answerSelection = $state.raw<{ answer: MetricsQueryResult; period: TimeSelection } | null>(null)
  private machineStatusFilter = $state<TurnStatusFilter | null>(null)
  private machineSort = $state.raw<TurnSort>({ key: 'startedAt', dir: 'desc' })
  private answerSearch = $state('')

  constructor(private readonly organizationId: () => string | null) {}

  readonly isOrganization = $derived.by(() => this.organizationId() !== null)
  readonly summary = $derived(this.isOrganization ? organization.listingSummary : store.turnListingSummary)
  private readonly rangeSummary = $derived(this.isOrganization ? organization.rangeSummary : store.turnRangeSummary)
  readonly range = $derived(this.isOrganization ? organization.range : store.range)
  readonly statusFilter = $derived(this.isOrganization ? organization.statusFilter : this.machineStatusFilter)
  readonly sort = $derived(this.isOrganization ? organization.sort : this.machineSort)
  readonly isPaged = $derived(this.isOrganization || store.hasPagedTurnListing)
  readonly selection = $derived.by(() => {
    if (this.isOrganization) return organization.selection
    if (this.isPaged) return store.turnSelection
    return this.answerSelection?.answer === store.result ? this.answerSelection.period : null
  })
  readonly search = $derived(this.isOrganization ? organization.search : this.isPaged ? store.turnSearch : this.answerSearch)

  readonly rows = $derived(this.isOrganization ? organization.rows : toTurnRows(store.result))
  readonly rendering = $derived<ResultRendering>(
    this.isOrganization ? { rendering: 'turns' } : resultRendering(store.result, store.schema, this.chartMeasure),
  )
  readonly listsTurns = $derived(this.rendering.rendering === 'turns' || (!this.isOrganization && !store.result))
  readonly eventTable = $derived(this.rendering.rendering === 'events' && store.result ? toEventTable(store.result) : null)
  readonly visibleRows = $derived(
    this.isPaged ? this.rows : searchTurns(withinSelection(this.rows, this.selection), this.answerSearch),
  )
  readonly visibleEventRows = $derived(this.eventTable ? eventsWithinSelection(this.eventTable.rows, this.selection) : [])
  readonly includesResultRow = $derived.by(() => {
    const { rendering, selection } = this
    if (rendering.rendering !== 'trend' || !selection) return undefined
    return (cells: MetricsValue[]): boolean => {
      const at = rowInstant(cells, rendering.trend.time)
      return at !== null && at >= selection.from && at <= selection.to
    }
  })
  readonly hasGraph = $derived(this.listsTurns || this.eventTable !== null)
  readonly noun = $derived(
    this.rendering.rendering === 'events'
      ? (labelForKind(this.rendering.kind) || this.rendering.view.replace(/_/g, ' ').replace(/s$/, '')).toLowerCase()
      : 'turn',
  )
  readonly label = $derived(this.rendering.rendering === 'events' ? 'Events' : this.listsTurns ? 'Turns' : 'Results')

  readonly graph = $derived.by<GraphData>(() => {
    if (this.eventTable) return { points: pointsFromEvents(this.eventTable.rows, this.noun), buckets: [] }
    if (!this.isPaged) return { points: pointsFromTurns(withStatus(this.rows, this.statusFilter)), buckets: [] }
    return graphFromSummary(this.rangeSummary)
  })
  readonly periodGraph = $derived.by(() => {
    if (!this.isPaged || !this.selection) return null
    const listed = this.isOrganization ? organization.listedSelection : store.listedTurnSelection
    return listed === this.selection ? graphFromSummary(this.summary) : null
  })
  readonly domain = $derived(
    this.isOrganization
      ? organization.window
      : this.isPaged || !this.graph.points
        ? { from: store.windowFrom, to: store.windowTo }
        : pointWindow(this.graph.points, store.windowFrom, store.windowTo),
  )
  readonly count = $derived(
    this.isPaged
      ? (this.summary?.totalRows ?? 0)
      : this.eventTable
        ? this.visibleEventRows.length
        : withStatus(this.visibleRows, this.statusFilter).length,
  )
  readonly drawnCount = $derived.by(() => {
    const points = (this.periodGraph ?? this.graph).points
    return this.isPaged && points && points.length < this.count && (!this.selection || this.periodGraph) ? points.length : null
  })
  readonly statusCounts = $derived(this.isPaged ? this.summary?.statusCounts : countByStatus(this.visibleRows))
  readonly typicalReading = $derived.by(() => {
    const stats = this.isPaged && !this.selection ? this.summary?.stats : undefined
    if (!stats || stats.p50DurationMs == null) return null
    const typical = `typical ${formatDuration(stats.p50DurationMs)}`
    return stats.totalCostUsd == null ? typical : `${typical}, ${formatCost(stats.totalCostUsd)}`
  })

  readonly railItems = $derived.by(() => {
    if (this.rendering.rendering === 'events' && this.eventTable) {
      return railItemsFromEvents(this.eventTable.columns, this.visibleEventRows, this.rendering.kind)
    }
    const narrowed = searchTurns(withStatus(this.visibleRows, this.statusFilter), this.search)
    const items = railItemsFromTurns(this.isPaged ? narrowed : sortTurns(narrowed, this.sort))
    return this.isOrganization ? items.map((item) => ({ ...item, sessionId: null })) : items
  })

  setRange(next: TimeRange): void {
    void (this.isOrganization ? organization.setRange(next) : store.setRange(next))
  }

  setSelection(next: TimeSelection | null): void {
    if (this.isOrganization) return void organization.setSelection(next)
    if (this.isPaged) return void store.setTurnSelection(next)
    this.answerSelection = next && store.result ? { answer: store.result, period: next } : null
  }

  setSort(next: TurnSort): void {
    if (this.isOrganization) return void organization.setSort(next)
    this.machineSort = next
    if (this.isPaged) void store.setTurnSort({ field: SERVER_SORT[next.key], dir: next.dir })
  }

  setSearch(next: string): void {
    if (this.isOrganization) organization.setSearch(next)
    else if (this.isPaged) store.setTurnSearch(next)
    else this.answerSearch = next
  }

  setStatusFilter(next: TurnStatusFilter | null): void {
    if (this.isOrganization) return void organization.setStatusFilter(next)
    this.machineStatusFilter = next
    if (this.isPaged) void store.setTurnStatus(next)
  }

  setHost(hostId: string | null | undefined): void {
    void (this.isOrganization ? organization.setHost(hostId ?? null) : store.setTurnHost(hostId))
  }

  refresh(): void {
    void (this.isOrganization ? organization.refresh() : store.refresh())
  }
}
