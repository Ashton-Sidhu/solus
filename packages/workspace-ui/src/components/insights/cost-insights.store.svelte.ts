import { subscribeAllHosts } from '@solus/client-core/host-events'
import { serverConnections } from '@solus/client-core/server-connections'
import type { MetricsQueryResult } from '@solus/contracts/observability-types'
import {
  FIRST_TURN_SPEC,
  cacheShare,
  costlyTurns,
  costlyTurnsRequest,
  firstTurnAt,
  previousWindow,
  spendBuckets,
  spendByProvider,
  spendBySpec,
  spendOverTimeSpec,
  spendRows,
  spendStep,
  spendTotals,
  type CacheShare,
  type CostlyTurn,
  type ProviderSpend,
  type SpendBucket,
  type SpendGrouping,
  type SpendRow,
  type SpendStep,
  type SpendTotals,
} from './lib/spend'
import { resolveRange, sameRange, type TimeRange } from './lib/time-range'

const CHANGED_TURNS_DELAY_MS = 3000

export interface CostReport {
  range: TimeRange
  step: SpendStep
  total: SpendTotals
  before: SpendTotals | null
  buckets: SpendBucket[]
  providers: ProviderSpend[]
  rows: Record<SpendGrouping, SpendRow[]>
  cache: CacheShare | null
  costliest: CostlyTurn[]
}

type GroupedResults = Record<SpendGrouping, MetricsQueryResult>

export class CostInsightsStore {
  report = $state.raw<CostReport | null>(null)
  grouping = $state<SpendGrouping>('model')
  loading = $state(false)
  error = $state<string | null>(null)

  private serverId: string | null = null
  private range: TimeRange | null = null
  private readToken = 0

  open(serverId: string | null, range: TimeRange): void {
    if (serverId === this.serverId && this.range && sameRange(range, this.range)) return
    if (serverId !== this.serverId) {
      this.report = null
      this.error = null
    }
    this.serverId = serverId
    this.range = range
    void this.refresh()
  }

  watchTurns(): () => void {
    let timer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = subscribeAllHosts('metrics.turnsChanged', (serverId) => {
      if (serverId !== this.serverId || timer) return
      timer = setTimeout(() => {
        timer = null
        void this.refresh()
      }, CHANGED_TURNS_DELAY_MS)
    })
    return () => {
      unsubscribe()
      if (timer) clearTimeout(timer)
    }
  }

  async refresh(): Promise<void> {
    if (!this.serverId || !this.range) return
    const token = ++this.readToken
    const api = serverConnections.apiFor(this.serverId)
    const range = this.range
    const window = resolveRange(range, Date.now())
    const earlier = previousWindow(window)
    const readGroups = async (period: typeof window): Promise<GroupedResults> => {
      const [model, project, origin] = await Promise.all([
        api.metricsQuery(spendBySpec('model', period)),
        api.metricsQuery(spendBySpec('project', period)),
        api.metricsQuery(spendBySpec('origin', period)),
      ])
      return { model, project, origin }
    }
    this.loading = true
    try {
      const [overTime, groups, first, costliest] = await Promise.all([
        api.metricsQuery(spendOverTimeSpec(window)),
        readGroups(window),
        api.metricsQuery(FIRST_TURN_SPEC).then(firstTurnAt),
        api.metricsTurnPage(costlyTurnsRequest(window)),
      ])
      const hasFullPeriodBefore = first !== null && first <= earlier.from
      const before = hasFullPeriodBefore ? await readGroups(earlier) : null
      if (token !== this.readToken) return
      this.report = {
        range,
        step: spendStep(window),
        total: spendTotals(groups.model),
        before: before ? spendTotals(before.model) : null,
        buckets: spendBuckets(overTime, window),
        providers: spendByProvider(groups.model),
        rows: {
          model: spendRows('model', groups.model, before?.model ?? null),
          project: spendRows('project', groups.project, before?.project ?? null),
          origin: spendRows('origin', groups.origin, before?.origin ?? null),
        },
        cache: cacheShare(groups.model),
        costliest: costlyTurns(costliest.page),
      }
      this.error = null
    } catch (cause) {
      if (token === this.readToken) this.error = cause instanceof Error ? cause.message : String(cause)
    } finally {
      if (token === this.readToken) this.loading = false
    }
  }
}

export const costInsightsStore = new CostInsightsStore()
