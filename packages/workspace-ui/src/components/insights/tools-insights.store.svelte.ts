import type { HostApi } from '@solus/client-core/host-api'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { serverConnections } from '@solus/client-core/server-connections'
import {
  PART_CALL_LIMIT,
  SLOW_CALL_COUNT,
  callInputSpec,
  callSpec,
  callSubjects,
  durationCountSpec,
  durationCounts,
  failedUsageSpec,
  partsOfCalls,
  partsOfTools,
  slowCalls,
  toolCalls,
  toolName,
  turnPromptSpec,
  usageRows,
  usageSpec,
  usageSubject,
  type DurationCount,
  type SlowCall,
  type ToolCall,
  type UsageGrouping,
  type UsagePart,
  type UsageRow,
} from './lib/tool-usage'
import { resolveRange, sameRange, type ResolvedRange, type TimeRange } from './lib/time-range'

const CHANGED_TURNS_DELAY_MS = 3000

export interface UsageDetail {
  key: string
  durations: DurationCount[]
  parts: UsagePart[]
  isPartial: boolean
  failures: UsagePart[]
  latestFailure: { traceId: string; spanId: string } | null
}

export class ToolsInsightsStore {
  grouping = $state<UsageGrouping>('tool')
  rows = $state.raw<UsageRow[] | null>(null)
  slowest = $state.raw<SlowCall[]>([])
  selectedKey = $state<string | null>(null)
  detail = $state.raw<UsageDetail | null>(null)
  loading = $state(false)
  detailLoading = $state(false)
  error = $state<string | null>(null)
  detailError = $state<string | null>(null)

  readonly selected = $derived.by(() => this.rows?.find((row) => row.key === this.selectedKey) ?? null)

  private serverId: string | null = null
  private range: TimeRange | null = null
  private window: ResolvedRange | null = null
  private readToken = 0
  private detailToken = 0

  open(serverId: string | null, range: TimeRange): void {
    if (serverId === this.serverId && this.range && sameRange(range, this.range)) return
    const isOtherHost = serverId !== this.serverId
    this.serverId = serverId
    this.range = range
    if (isOtherHost) this.clear()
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

  setGrouping(grouping: UsageGrouping): void {
    if (grouping === this.grouping) return
    this.grouping = grouping
    this.rows = null
    this.selectedKey = null
    this.detail = null
    void this.refresh()
  }

  select(key: string): void {
    if (key === this.selectedKey) return
    this.selectedKey = key
    void this.readDetail()
  }

  async refresh(): Promise<void> {
    if (!this.serverId || !this.range) return
    const token = ++this.readToken
    const api = serverConnections.apiFor(this.serverId)
    const window = resolveRange(this.range, Date.now())
    const grouping = this.grouping
    this.loading = true
    try {
      const [usage, failures, slowest] = await Promise.all([
        api.metricsQuery(usageSpec(grouping, window)),
        api.metricsQuery(failedUsageSpec(grouping, window)),
        this.readSlowest(api, window),
      ])
      if (token !== this.readToken) return
      this.window = window
      this.rows = usageRows(grouping, usage, failures)
      this.slowest = slowest
      this.error = null
      if (!this.selected) this.selectedKey = this.rows[0]?.key ?? null
      void this.readDetail()
    } catch (cause) {
      if (token === this.readToken) this.error = cause instanceof Error ? cause.message : String(cause)
    } finally {
      if (token === this.readToken) this.loading = false
    }
  }

  private clear(): void {
    this.readToken += 1
    this.detailToken += 1
    this.rows = null
    this.slowest = []
    this.selectedKey = null
    this.detail = null
    this.error = null
    this.detailError = null
    this.loading = false
    this.detailLoading = false
  }

  private async readSlowest(api: HostApi, window: ResolvedRange): Promise<SlowCall[]> {
    const calls = toolCalls(await api.metricsQuery(callSpec(window, [], 'slowest', SLOW_CALL_COUNT)))
    if (calls.length === 0) return []
    const [inputs, prompts] = await Promise.all([
      api.metricsQuery(callInputSpec(calls.map((call) => call.spanId), ['input'])),
      api.metricsQuery(turnPromptSpec([...new Set(calls.map((call) => call.traceId))])),
    ])
    return slowCalls(calls, inputs, prompts)
  }

  private async readDetail(): Promise<void> {
    const row = this.selected
    const token = ++this.detailToken
    if (!row || !this.serverId || !this.window) {
      this.detail = null
      this.detailLoading = false
      return
    }
    const api = serverConnections.apiFor(this.serverId)
    const window = this.window
    const grouping = this.grouping
    this.detailLoading = true
    try {
      const [durations, failedCalls, made] = await Promise.all([
        api.metricsQuery(durationCountSpec(window, row.filters)).then(durationCounts),
        row.failed > 0 ? api.metricsQuery(callSpec(window, row.filters, 'failed', PART_CALL_LIMIT)).then(toolCalls) : Promise.resolve([]),
        this.readParts(api, window, grouping, row),
      ])
      const failures = await this.failureParts(api, grouping, row, failedCalls)
      if (token !== this.detailToken) return
      const latest = failedCalls[0]
      this.detail = {
        key: row.key,
        durations,
        ...made,
        failures,
        latestFailure: latest ? { traceId: latest.traceId, spanId: latest.spanId } : null,
      }
      this.detailError = null
    } catch (cause) {
      if (token === this.detailToken) this.detailError = cause instanceof Error ? cause.message : String(cause)
    } finally {
      if (token === this.detailToken) this.detailLoading = false
    }
  }

  private async readParts(api: HostApi, window: ResolvedRange, grouping: UsageGrouping, row: UsageRow): Promise<Pick<UsageDetail, 'parts' | 'isPartial'>> {
    const subject = usageSubject(grouping, row.key)
    if (!subject) return { parts: [], isPartial: false }
    if (subject === 'tool') {
      const usage = await api.metricsQuery(usageSpec('tool', window, row.filters))
      return { parts: partsOfTools(usageRows('tool', usage, { columns: [], rows: [] })), isPartial: false }
    }
    const calls = toolCalls(await api.metricsQuery(callSpec(window, row.filters, 'slowest', PART_CALL_LIMIT)))
    return { parts: await this.partsFor(api, subject, calls), isPartial: row.calls > PART_CALL_LIMIT }
  }

  private async failureParts(api: HostApi, grouping: UsageGrouping, row: UsageRow, calls: ToolCall[]): Promise<UsagePart[]> {
    const subject = usageSubject(grouping, row.key)
    if (!subject || calls.length === 0) return []
    if (subject !== 'tool') return this.partsFor(api, subject, calls)
    return partsOfCalls(calls, new Map(calls.map((call) => [call.spanId, toolName(call.tool)])))
  }

  private async partsFor(api: HostApi, subject: 'command' | 'file', calls: ToolCall[]): Promise<UsagePart[]> {
    if (calls.length === 0) return []
    const inputs = await api.metricsQuery(callInputSpec(calls.map((call) => call.spanId), [subject === 'command' ? 'command' : 'file_path']))
    return partsOfCalls(calls, callSubjects(inputs, subject))
  }
}

export const toolsInsightsStore = new ToolsInsightsStore()
