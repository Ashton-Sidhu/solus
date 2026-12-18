import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import type { HostApi } from '@solus/client-core/host-api'
import { randomId } from '@solus/client-core/random-id'
import type { IpcContext, TurnSnapshot } from '@solus/contracts/types'
import type {
  InsightPullState,
  MetricsQueryResult,
  MetricsQuerySpec,
  MetricsSchema,
  MetricsSessionSummary,
  MetricsSqlValidation,
  MetricsTurnFilter,
  MetricsTurnPageRequest,
  MetricsTurnPageResult,
  MetricsTurnSortField,
  MetricsTurnStatus,
  MetricsTurnListingSummary,
  MetricsTurnTrace,
  MetricsValue,
  SavedMetricsQuery,
  TurnFlag,
  TurnFlagKind,
} from '@solus/contracts/observability-types'
import {
  defaultExploreSql,
  generatedSql,
  turnVolumeSpec,
  type GeneratedQuery,
} from './lib/insights-queries'
import {
  DEFAULT_TIME_RANGE,
  parseStoredRange,
  rangeInstruction,
  replaceRangeCondition,
  resolveRange,
  sameRange,
  type TimeRange,
} from './lib/time-range'
import type { QuestionStep } from './lib/answer-status'
import { pointsFromQuery, turnPointsSpec } from './lib/turn-points'
import { toTurnRows, type TurnRow } from './lib/turn-rows'
import { loadDiffFiles } from '../../lib/diff-file-loader'
import type { FileDiffContentsLoader } from '@pierre/diffs'


const HISTORY_LIMIT = 24
const VALUES_TTL_MS = 60_000
const RANGE_KEY = 'solus.insights.timeRange'
const SOLUS_INTERNALS_KEY = 'solus.insights.showSolusInternals'
const TURN_PANEL_KEY = 'solus.insights.turnPanelOpen'
const TURNS_CHANGED_DEBOUNCE_MS = 300

export type QueryForm = 'nl' | 'sql'

export interface QueryRunRecord {
  id: string
  form: QueryForm
  text: string
  rowCount: number
  tookMs: number
  at: number
}

interface CachedValues {
  values: MetricsValue[]
  at: number
}

type LastRun =
  | { form: 'sql'; sql: string }
  | { form: 'nl'; range: TimeRange; sql: string }
  | { form: 'spec'; spec: MetricsQuerySpec }

function readRangePreference(): TimeRange {
  try {
    return parseStoredRange(globalThis.localStorage?.getItem(RANGE_KEY) ?? null) ?? DEFAULT_TIME_RANGE
  } catch {
    return DEFAULT_TIME_RANGE
  }
}

async function formatGeneratedSqlLazily(sql: string): Promise<string> {
  try {
    const { formatGeneratedSql } = await import('./lib/sql-format')
    return formatGeneratedSql(sql)
  } catch {
    return sql
  }
}


export interface AskedQuestion {
  question: string
  step: QuestionStep
  startedAt: number
  sql: string
  columns: string[]
}

interface HostRun {
  id: string
  api: HostApi
}

export type TurnChangeReading =
  | { status: 'loading' }
  | { status: 'ready'; patch: string }
  | { status: 'missing' }
  | { status: 'failed' }
  | { status: 'elsewhere'; host: string }

export type TurnChange =
  | { status: 'loading' }
  | { status: 'ready'; snapshot: TurnSnapshot; patch: string }
  | { status: 'missing' }
  | { status: 'failed' }

export class InsightsStore {
  serverId = $state<string | null>(null)

  range = $state.raw<TimeRange>(readRangePreference())

  showSolusInternals = $state(globalThis.localStorage?.getItem(SOLUS_INTERNALS_KEY) === 'true')

  turnPanelOpen = $state(globalThis.localStorage?.getItem(TURN_PANEL_KEY) !== 'false')

  setTurnPanelOpen(next: boolean): void {
    this.turnPanelOpen = next
    globalThis.localStorage?.setItem(TURN_PANEL_KEY, String(next))
  }

  setShowSolusInternals(next: boolean): void {
    this.showSolusInternals = next
    try {
      globalThis.localStorage?.setItem(SOLUS_INTERNALS_KEY, String(next))
    } catch {
    }
  }

  form = $state<QueryForm>('nl')
  question = $state('')
  sqlText = $state(defaultExploreSql(this.range))
  generated = $state.raw<GeneratedQuery | null>({ kind: 'explore' })
  answerWindowStale = $state(false)

  running = $state(false)
  bootstrapping = $state(false)
  asked = $state.raw<AskedQuestion | null>(null)
  error = $state<string | null>(null)
  result = $state.raw<MetricsQueryResult | null>(null)
  turnListingSummary = $state.raw<MetricsTurnListingSummary | null>(null)
  turnRangeSummary = $state.raw<MetricsTurnListingSummary | null>(null)
  turnPage = $state.raw<MetricsTurnPageResult | null>(null)
  turnRowsLoading = $state(false)
  turnPageIndex = $state(0)
  turnPageSize = $state(25)
  turnSort = $state.raw<{ field: MetricsTurnSortField; dir: 'asc' | 'desc' }>({
    field: 'started_at',
    dir: 'desc',
  })
  turnStatus = $state<MetricsTurnStatus | null>(null)
  turnHost = $state<string | null | undefined>(undefined)
  insightPull = $state.raw<InsightPullState | null>(null)
  turnSearch = $state('')
  turnSelection = $state.raw<{ from: number; to: number } | null>(null)
  listedTurnSelection = $state.raw<{ from: number; to: number } | null>(null)
  lastRunMs = $state(0)
  compiledSql = $state('')
  compileAttempts = $state(0)

  history = $state.raw<QueryRunRecord[]>([])
  savedQueries = $state.raw<SavedMetricsQuery[]>([])
  schema = $state.raw<MetricsSchema | null>(null)

  volumeRows = $state.raw<TurnRow[]>([])
  windowFrom = $state(resolveRange(this.range, Date.now()).from)
  windowTo = $state(Date.now())

  readonly turnFlags = new SvelteMap<string, TurnFlag>()
  private turnFlagsLoaded = false

  private valuesByColumn = new SvelteMap<string, CachedValues>()
  private valuesInFlight = new Set<string>()
  private traces = new SvelteMap<string, MetricsTurnTrace>()
  private sessionSummaries = new SvelteMap<string, MetricsSessionSummary>()
  private sessionNames = new SvelteMap<string, string | null>()
  private turnChanges = new SvelteMap<string, TurnChange>()
  private turnChangeReads = new Map<string, Promise<void>>()
  private lastRun: LastRun | null = null
  private loadToken = 0
  private runToken = 0
  private hostRun: HostRun | null = null
  private turnAnswerToken = 0
  private turnRowsToken = 0
  private insightPullRevision = 0
  private runningTurnAnswer = 0
  private turnFilter: MetricsTurnFilter | null = null
  private turnSearchTimer: ReturnType<typeof setTimeout> | null = null
  private turnsChangedTimer: ReturnType<typeof setTimeout> | null = null

  private get hostId(): string | null {
    return this.serverId ?? serverConnections.runOnHostId()
  }

  private get api(): HostApi {
    const serverId = this.hostId
    if (!serverId) throw new Error('No Solus connection has been registered')
    return serverConnections.apiFor(serverId)
  }

  watchTurns(): () => void {
    const unsubscribeTitles = subscribeAllHosts('session.titleChanged', (serverId, change) => {
      if (serverId !== this.hostId || !this.sessionNames.has(change.sessionId)) return
      const name = change.title?.trim()
      if (name) this.sessionNames.set(change.sessionId, name)
      else this.sessionNames.delete(change.sessionId)
    })
    const unsubscribePull = subscribeAllHosts('metrics.insightPullChanged', (serverId, state) => {
      if (serverId !== this.hostId) return
      this.insightPullRevision += 1
      this.insightPull = state
    })
    const unsubscribe = subscribeAllHosts('metrics.turnsChanged', (serverId, change) => {
      if (serverId !== this.hostId) return
      this.turnChanges.delete(change.traceId)
      this.turnChangeReads.delete(change.traceId)
      if (this.traces.has(change.traceId)) void this.reloadTrace(change.traceId)
      else if (change.sessionId) this.sessionSummaries.delete(change.sessionId)
      this.scheduleTurnsReload()
    })
    return () => {
      unsubscribe()
      unsubscribePull()
      unsubscribeTitles()
      if (this.turnsChangedTimer) clearTimeout(this.turnsChangedTimer)
      this.turnsChangedTimer = null
    }
  }

  private scheduleTurnsReload(): void {
    if (this.turnsChangedTimer) clearTimeout(this.turnsChangedTimer)
    this.turnsChangedTimer = setTimeout(() => {
      this.turnsChangedTimer = null
      if (!this.generatedTurnScope() || !this.turnPage) return
      if (this.running || this.turnRowsLoading) this.scheduleTurnsReload()
      else void this.runTurnListing({ quiet: true })
    }, TURNS_CHANGED_DEBOUNCE_MS)
  }

  useHost(serverId: string | null): void {
    if (this.serverId === serverId) return
    this.serverId = serverId
    this.result = null
    this.clearTurnListing()
    this.dropRun()
    this.error = null
    this.compiledSql = ''
    this.answerWindowStale = false
    this.lastRun = null
    this.volumeRows = []
    this.schema = null
    this.savedQueries = []
    this.history = []
    this.valuesByColumn.clear()
    this.traces.clear()
    this.sessionSummaries.clear()
    this.sessionNames.clear()
    this.turnChanges.clear()
    this.turnChangeReads.clear()
    this.turnFlags.clear()
    this.turnFlagsLoaded = false
    this.resetTurnControls()
  }

  reset(): void {
    this.loadToken += 1
    this.form = 'nl'
    this.question = ''
    this.generated = { kind: 'explore' }
    this.sqlText = defaultExploreSql(this.range)
    this.answerWindowStale = false
    this.result = null
    this.clearTurnListing()
    this.error = null
    this.compiledSql = ''
    this.compileAttempts = 0
    this.lastRunMs = 0
    this.history = []
    this.volumeRows = []
    this.lastRun = null
    this.dropRun()
    this.bootstrapping = false
    this.resetTurnControls()
  }

  private resetTurnControls(): void {
    this.turnPageIndex = 0
    this.turnPageSize = 25
    this.turnSort = { field: 'started_at', dir: 'desc' }
    this.turnStatus = null
    this.turnHost = undefined
    this.insightPull = null
    this.turnSearch = ''
    this.turnSelection = null
    if (this.turnSearchTimer) clearTimeout(this.turnSearchTimer)
    this.turnSearchTimer = null
  }

  private generatedTurnScope(): Pick<MetricsTurnFilter, 'sessionId' | 'issueId'> | null {
    if (this.generated?.kind === 'explore') return {}
    if (this.generated?.kind === 'session') return { sessionId: this.generated.sessionId }
    if (this.generated?.kind === 'task') return { issueId: this.generated.taskId }
    return null
  }

  get hasPagedTurnListing(): boolean {
    return this.turnPage !== null && this.turnListingSummary !== null && this.generatedTurnScope() !== null
  }

  private dropRun(): void {
    this.runToken += 1
    this.running = false
    this.asked = null
    const run = this.hostRun
    this.hostRun = null
    if (run) void run.api.metricsStopRun(run.id).catch(() => {})
  }

  private beginRun(): number {
    this.dropRun()
    this.running = true
    this.error = null
    return this.runToken
  }

  private beginHostRun(): HostRun {
    const run = { id: randomId(), api: this.api }
    this.hostRun = run
    return run
  }

  private endRun(run: number): void {
    if (run !== this.runToken) return
    this.running = false
    this.hostRun = null
  }

  private clearTurnListing(): void {
    this.turnAnswerToken += 1
    this.turnRowsToken += 1
    if (this.runningTurnAnswer !== 0) {
      this.running = false
      this.runningTurnAnswer = 0
    }
    this.turnListingSummary = null
    this.turnRangeSummary = null
    this.turnPage = null
    this.turnRowsLoading = false
    this.turnFilter = null
  }

  async setRange(next: TimeRange): Promise<void> {
    if (sameRange(this.range, next)) return
    const last = this.lastRun
    this.range = next
    this.turnPageIndex = 0
    this.turnSelection = null
    try {
      globalThis.localStorage?.setItem(RANGE_KEY, JSON.stringify(next))
    } catch {
    }
    const regenerated = this.generated ? generatedSql(this.generated, next) : null
    let didMoveAnswer = regenerated != null
    if (regenerated) {
      this.sqlText = regenerated
      this.lastRun = { form: 'sql', sql: regenerated }
    }
    if (last?.form === 'nl') {
      const rewritten = replaceRangeCondition(last.sql, last.range, next)
      if (rewritten) {
        this.sqlText = rewritten
        this.compiledSql = rewritten
        this.lastRun = { form: 'nl', range: next, sql: rewritten }
        didMoveAnswer = true
      }
    }
    await this.refresh()
    this.answerWindowStale = !didMoveAnswer && this.result != null
  }

  async runGenerated(query: GeneratedQuery, landOn: QueryForm = 'sql'): Promise<void> {
    const sql = generatedSql(query, this.range)
    if (!sql) return
    this.generated = query
    this.form = landOn
    this.sqlText = sql
    this.lastRun = { form: 'sql', sql }
    this.turnPageIndex = 0
    this.turnSelection = null
    if (this.serverId) {
      if (this.generatedTurnScope()) await this.runTurnListing()
      else await this.runSql(sql)
    }
  }

  async resetToDefault(): Promise<void> {
    this.question = ''
    await this.runGenerated({ kind: 'explore' }, 'nl')
  }

  setUserSql(sql: string): void {
    this.sqlText = sql
    this.generated = null
    this.clearTurnListing()
  }

  async load(): Promise<void> {
    const token = ++this.loadToken
    this.bootstrapping = true
    try {
      const [schema, saved] = await Promise.all([
        this.api.metricsSchema().catch(() => null),
        this.api.metricsListSavedQueries().catch((): SavedMetricsQuery[] => []),
      ])
      if (token !== this.loadToken) return
      if (schema) this.schema = schema
      this.savedQueries = saved
      if (!this.asked) await this.refresh()
    } finally {
      if (token === this.loadToken) this.bootstrapping = false
    }
  }

  async refresh(): Promise<void> {
    const token = this.loadToken
    if (this.generatedTurnScope()) {
      const window = resolveRange(this.range, Date.now())
      this.windowFrom = window.from
      this.windowTo = window.to
      await this.runTurnListing()
      return
    }
    const wasStale = this.answerWindowStale
    await this.refreshVolume()
    if (token !== this.loadToken) return
    const last = this.lastRun
    if (!last) await this.runSql(this.sqlText)
    else if (last.form === 'sql') await this.runSql(last.sql)
    else if (last.form === 'nl') {
      await this.runSql(last.sql)
      if (token === this.loadToken) this.lastRun = last
    }
    else await this.runSpec(last.spec)
    this.answerWindowStale = wasStale
  }

  private async refreshVolume(): Promise<void> {
    const token = this.loadToken
    const window = resolveRange(this.range, Date.now())
    this.windowFrom = window.from
    this.windowTo = window.to
    try {
      const result = await this.api.metricsQuery(turnVolumeSpec(window))
      if (token !== this.loadToken) return
      this.volumeRows = toTurnRows(result)
    } catch {
      if (token === this.loadToken) this.volumeRows = []
    }
  }

  private record(form: QueryForm, text: string, rowCount: number, tookMs: number): void {
    const entry: QueryRunRecord = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      form,
      text,
      rowCount,
      tookMs,
      at: Date.now(),
    }
    this.history = [entry, ...this.history.filter((run) => run.text !== text)].slice(0, HISTORY_LIMIT)
  }

  private turnPageRequest(filter: MetricsTurnFilter): MetricsTurnPageRequest {
    return { ...filter, pageIndex: this.turnPageIndex, pageSize: this.turnPageSize, sort: this.turnSort }
  }

  private showTurnRows(page: MetricsTurnPageResult): void {
    this.turnPage = page
    this.turnPageIndex = page.pageIndex
    this.turnPageSize = page.pageSize
    this.result = page.page
    this.volumeRows = toTurnRows(page.page)
    for (const row of this.volumeRows) {
      if (row.sessionId && !row.taskTitle) void this.loadSessionName(row.sessionId)
    }
  }

  private failTurnListing(cause: unknown): void {
    this.result = null
    this.clearTurnListing()
    this.error = cause instanceof Error ? cause.message : String(cause)
  }

  private async readGraphSummary(filter: MetricsTurnFilter): Promise<MetricsTurnListingSummary> {
    const { api } = this
    const summary = await api.metricsTurnListingSummary(filter)
    if (summary.points) return summary
    return { ...summary, points: pointsFromQuery(await api.metricsQuery(turnPointsSpec(filter)), filter) }
  }

  private async runTurnListing({ quiet = false }: { quiet?: boolean } = {}): Promise<void> {
    const scope = this.generatedTurnScope()
    if (!scope) return
    const answerToken = ++this.turnAnswerToken
    const rowsToken = ++this.turnRowsToken
    const pullRevision = this.insightPullRevision
    const range = resolveRange(this.range, Date.now())
    const selection = this.turnSelection
    const filter: MetricsTurnFilter = {
      timeRange: selection ?? range,
      status: this.turnStatus ?? undefined,
      search: this.turnSearch || undefined,
      ...scope,
    }
    if (this.turnHost !== undefined) filter.hostId = this.turnHost
    this.turnFilter = filter
    if (!quiet) {
      this.dropRun()
      this.running = true
      this.runningTurnAnswer = answerToken
      this.error = null
    }
    const startedAt = performance.now()
    try {
      const graphRead = this.readGraphSummary({ ...filter, timeRange: range })
      const [summary, page, rangeSummary] = await Promise.all([
        selection ? this.readGraphSummary(filter) : graphRead,
        this.api.metricsTurnPage(this.turnPageRequest(filter)),
        graphRead,
      ])
      if (answerToken !== this.turnAnswerToken) return
      this.turnListingSummary = summary
      this.turnRangeSummary = rangeSummary
      this.listedTurnSelection = selection
      this.windowFrom = range.from
      this.windowTo = range.to
      if (summary.pull !== undefined && pullRevision === this.insightPullRevision) {
        this.insightPull = summary.pull
      }
      if (rowsToken === this.turnRowsToken) this.showTurnRows(page)
      this.answerWindowStale = false
      if (!quiet) this.lastRunMs = Math.round(performance.now() - startedAt)
    } catch (cause) {
      if (answerToken !== this.turnAnswerToken || this.runningTurnAnswer !== answerToken) return
      this.failTurnListing(cause)
    } finally {
      if (this.runningTurnAnswer === answerToken) {
        this.running = false
        this.runningTurnAnswer = 0
      }
      if (rowsToken === this.turnRowsToken) this.turnRowsLoading = false
    }
  }

  private async runTurnRows(): Promise<void> {
    const filter = this.turnFilter
    if (!filter) return
    const rowsToken = ++this.turnRowsToken
    this.turnRowsLoading = true
    this.error = null
    try {
      const page = await this.api.metricsTurnPage(this.turnPageRequest(filter))
      if (rowsToken === this.turnRowsToken) this.showTurnRows(page)
    } catch (cause) {
      if (rowsToken === this.turnRowsToken) this.failTurnListing(cause)
    } finally {
      if (rowsToken === this.turnRowsToken) this.turnRowsLoading = false
    }
  }

  async setTurnPage(pageIndex: number): Promise<void> {
    if (pageIndex === this.turnPageIndex) return
    this.turnPageIndex = pageIndex
    await this.runTurnRows()
  }

  async setTurnPageSize(pageSize: number): Promise<void> {
    if (pageSize === this.turnPageSize) return
    this.turnPageSize = pageSize
    this.turnPageIndex = 0
    await this.runTurnRows()
  }

  async setTurnSort(sort: { field: MetricsTurnSortField; dir: 'asc' | 'desc' }): Promise<void> {
    if (sort.field === this.turnSort.field && sort.dir === this.turnSort.dir) return
    this.turnSort = sort
    this.turnPageIndex = 0
    await this.runTurnRows()
  }

  async setTurnStatus(status: MetricsTurnStatus | null): Promise<void> {
    if (status === this.turnStatus) return
    this.turnStatus = status
    this.turnPageIndex = 0
    await this.runTurnListing()
  }

  async setTurnHost(hostId: string | null | undefined): Promise<void> {
    if (hostId === this.turnHost) return
    this.turnHost = hostId
    this.turnPageIndex = 0
    await this.runTurnListing()
  }

  setTurnSearch(search: string): void {
    this.turnSearch = search
    this.turnPageIndex = 0
    if (this.turnSearchTimer) clearTimeout(this.turnSearchTimer)
    this.turnSearchTimer = setTimeout(() => {
      this.turnSearchTimer = null
      void this.runTurnListing()
    }, 180)
  }

  async setTurnSelection(selection: { from: number; to: number } | null): Promise<void> {
    this.turnSelection = selection
    this.turnPageIndex = 0
    await this.runTurnListing()
  }

  async runSql(sql: string): Promise<void> {
    const text = sql.trim()
    if (!text) return
    this.clearTurnListing()
    const run = this.beginRun()
    const startedAt = performance.now()
    try {
      const hostRun = this.beginHostRun()
      const result = await hostRun.api.metricsRunSql(text, hostRun.id)
      if (run !== this.runToken) return
      this.result = result
      this.answerWindowStale = false
      this.lastRun = { form: 'sql', sql: text }
      this.lastRunMs = Math.round(performance.now() - startedAt)
      this.record('sql', text, result.rows.length, this.lastRunMs)
    } catch (cause) {
      if (run !== this.runToken) return
      this.result = null
      this.error = cause instanceof Error ? cause.message : String(cause)
    } finally {
      this.endRun(run)
    }
  }

  async runSpec(spec: MetricsQuerySpec): Promise<void> {
    this.clearTurnListing()
    const run = this.beginRun()
    const startedAt = performance.now()
    try {
      const result = await this.api.metricsQuery(spec)
      if (run !== this.runToken) return
      this.result = result
      this.answerWindowStale = false
      this.lastRun = { form: 'spec', spec }
      this.lastRunMs = Math.round(performance.now() - startedAt)
    } catch (cause) {
      if (run !== this.runToken) return
      this.result = null
      this.error = cause instanceof Error ? cause.message : String(cause)
    } finally {
      this.endRun(run)
    }
  }

  async compileAndRun(ctx: IpcContext, question: string): Promise<void> {
    const text = question.trim()
    if (!text) return
    const run = this.beginRun()
    this.runningTurnAnswer = 0
    const asked: AskedQuestion = { question: text, step: 'writing', startedAt: Date.now(), sql: '', columns: [] }
    this.asked = asked
    const startedAt = performance.now()
    try {
      const hostRun = this.beginHostRun()
      const compiled = await hostRun.api.metricsCompileNl(ctx, `${text}\n\n${rangeInstruction(this.range)}`, hostRun.id)
      const sql = await formatGeneratedSqlLazily(compiled.sql)
      if (run !== this.runToken) return
      this.compileAttempts = compiled.attempts
      this.asked = { ...asked, sql, columns: compiled.columns ?? [] }
      if (!compiled.ok) throw new Error(compiled.error ?? 'The written query is not valid SQL.')
      this.asked = { ...this.asked, step: 'reading' }
      const result = await hostRun.api.metricsRunSql(sql, hostRun.id)
      if (run !== this.runToken) return
      this.settleQuestion(sql, result)
      this.asked = null
      this.answerWindowStale = false
      this.lastRun = { form: 'nl', range: this.range, sql }
      this.lastRunMs = Math.round(performance.now() - startedAt)
      this.record('nl', text, result.rows.length, this.lastRunMs)
    } catch (cause) {
      if (run !== this.runToken) return
      this.settleQuestion(this.asked?.sql ?? '', null)
      this.error = cause instanceof Error ? cause.message : String(cause)
    } finally {
      this.endRun(run)
    }
  }

  private settleQuestion(sql: string, result: MetricsQueryResult | null): void {
    this.clearTurnListing()
    this.result = result
    if (!sql) return
    this.compiledSql = sql
    this.sqlText = sql
    this.generated = null
  }

  async stopQuestion(): Promise<void> {
    if (!this.asked || !this.running) return
    this.dropRun()
    if (this.result) return
    if (this.generated || this.lastRun) await this.refresh()
    else await this.runGenerated({ kind: 'explore' }, 'nl')
  }

  validateSql(sql: string): Promise<MetricsSqlValidation> {
    return this.api.metricsValidateSql(sql)
  }


  cachedValues(column: string): MetricsValue[] | null {
    const cached = this.valuesByColumn.get(column)
    if (!cached || Date.now() - cached.at > VALUES_TTL_MS) return null
    return cached.values
  }

  requestValues(column: string): void {
    if (this.valuesInFlight.has(column)) return
    this.valuesInFlight.add(column)
    void this.api
      .metricsDistinctValues(column)
      .then((values) => this.valuesByColumn.set(column, { values, at: Date.now() }))
      .catch(() => {
      })
      .finally(() => this.valuesInFlight.delete(column))
  }


  async saveCurrent(name: string): Promise<void> {
    const now = Date.now()
    const query: SavedMetricsQuery = {
      id: `sq_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name,
      form: 'sql',
      sql: this.form === 'sql' ? this.sqlText : this.compiledSql || this.sqlText,
      createdAt: now,
      updatedAt: now,
    }
    this.savedQueries = await this.api.metricsSaveQuery(query)
  }

  async deleteSaved(id: string): Promise<void> {
    this.savedQueries = await this.api.metricsDeleteQuery(id)
  }


  private replaceTurnFlags(flags: TurnFlag[]): void {
    this.turnFlags.clear()
    for (const flag of flags) this.turnFlags.set(flag.traceId, flag)
    this.turnFlagsLoaded = true
  }

  async loadTurnFlags(): Promise<void> {
    if (this.turnFlagsLoaded) return
    this.turnFlagsLoaded = true
    try {
      this.replaceTurnFlags(await this.api.metricsListTurnFlags())
    } catch {
      this.turnFlagsLoaded = false
    }
  }

  async setTurnFlag(traceId: string, kind: TurnFlagKind, note: string): Promise<void> {
    this.replaceTurnFlags(await this.api.metricsSetTurnFlag({ traceId, kind, note }))
  }

  async clearTurnFlag(traceId: string): Promise<void> {
    this.replaceTurnFlags(await this.api.metricsClearTurnFlag(traceId))
  }


  trace(traceId: string): MetricsTurnTrace | null {
    return this.traces.get(traceId) ?? null
  }

  async loadTrace(traceId: string): Promise<MetricsTurnTrace | null> {
    const cached = this.traces.get(traceId)
    if (cached) return cached
    return this.reloadTrace(traceId)
  }

  async reloadTrace(traceId: string): Promise<MetricsTurnTrace | null> {
    try {
      const trace = await this.api.metricsTurnTrace(traceId)
      this.traces.set(traceId, trace)
      const sessionId = trace.spans.find((span) => span.sessionId)?.sessionId
      if (sessionId) this.sessionSummaries.delete(sessionId)
      return trace
    } catch {
      return null
    }
  }

  sessionSummary(sessionId: string): MetricsSessionSummary | null {
    return this.sessionSummaries.get(sessionId) ?? null
  }

  async loadSessionSummary(sessionId: string): Promise<MetricsSessionSummary | null> {
    const cached = this.sessionSummaries.get(sessionId)
    if (cached) return cached
    try {
      const summary = await this.api.metricsSessionSummary(sessionId)
      this.sessionSummaries.set(sessionId, summary)
      return summary
    } catch {
      return null
    }
  }

  async readSessionSummary(sessionId: string): Promise<MetricsSessionSummary | null> {
    this.sessionSummaries.delete(sessionId)
    return this.loadSessionSummary(sessionId)
  }

  sessionName(sessionId: string): string | null {
    return this.sessionNames.get(sessionId) ?? null
  }


  turnChange(traceId: string): TurnChange | null {
    return this.turnChanges.get(traceId) ?? null
  }

  turnFileContents(ctx: IpcContext, traceId: string): FileDiffContentsLoader | undefined {
    const change = this.turnChanges.get(traceId)
    if (change?.status !== 'ready') return undefined
    const scope = { kind: 'turn' as const, index: change.snapshot.index }
    return (fileDiff) => loadDiffFiles(this.api, ctx, scope, fileDiff)
  }

  async loadTurnChange(ctx: IpcContext, traceId: string): Promise<void> {
    const pending = this.turnChangeReads.get(traceId)
    if (pending) return pending
    if (this.turnChanges.has(traceId)) return
    const read = this.readTurnChange(ctx, traceId)
    this.turnChangeReads.set(traceId, read)
    try {
      await read
    } finally {
      if (this.turnChangeReads.get(traceId) === read) this.turnChangeReads.delete(traceId)
    }
  }

  private async readTurnChange(ctx: IpcContext, traceId: string): Promise<void> {
    const hostId = this.hostId
    this.turnChanges.set(traceId, { status: 'loading' })
    const settle = (change: TurnChange) => {
      if (this.hostId === hostId) this.turnChanges.set(traceId, change)
    }
    try {
      const snapshot = (await this.api.listTurnSnapshots(ctx)).find((turn) => turn.traceId === traceId)
      if (!snapshot) return settle({ status: 'missing' })
      const diff = snapshot.filesChanged > 0
        ? await this.api.diff(ctx, { scope: { kind: 'turn', index: snapshot.index } })
        : null
      settle({ status: 'ready', snapshot, patch: diff?.patch ?? '' })
    } catch {
      settle({ status: 'failed' })
    }
  }

  async loadSessionName(sessionId: string): Promise<void> {
    if (this.sessionNames.has(sessionId)) return
    this.sessionNames.set(sessionId, null)
    try {
      const meta = await this.api.getSessionInfo(sessionId)
      const name = meta?.customTitle?.trim() || meta?.slug?.trim() || ''
      if (name) this.sessionNames.set(sessionId, name)
    } catch {
    }
  }
}

export const insightsStore = new InsightsStore()
