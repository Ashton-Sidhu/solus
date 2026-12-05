import { SvelteMap } from 'svelte/reactivity'
import type {
  AppActivityEvent,
  AppBuildLog,
  AppCallDetail,
  AppCallStats,
  AppCallView,
  AppCallsRequest,
  AppConfigValue,
  AppDeployPreflight,
  AppDeployReceipt,
  AppFileView,
  AppMetrics,
  AppRevisionDiff,
  AppRevisionView,
  AppRunDetail,
  AppRunView,
  AppRunsRequest,
  AppScheduleCalendar,
  AppOperationAgentSetting,
  AppScheduleView,
  AppStepSource,
  AppStepSourceRequest,
  AppSessionLink,
  AppSignalAction,
  AppSignalActionSaveRequest,
  AppSignalView,
  AppState,
  AppSummary,
  AppUi,
  AppUiPage,
  AppUpdate,
  AppVersionDiff,
  AppVersionView,
  AppWebhookView,
  AppsChangedEvent,
} from '@solus/contracts/apps'
import type { AppDeploymentView, AppPublishPlaces, AppPublishReceipt, AppPublishRequest } from '@solus/contracts/app-deployments'
import type { AppModelCallView } from '@solus/contracts/app-models'
import type { HostEventMap } from '@solus/contracts/host-events'
import { sessionRecordStatusOf } from '@solus/contracts/types'
import { isSolusApiId } from '@solus/contracts/uplink'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { AppResource, appKey } from './app-resource.svelte'
import { AppSignalTails } from './app-signal-tail.svelte'

const MENU_BAR_PAGE_SUFFIX = '\nmenubar'

function uiKey(serverId: string, appId: string, page: AppUiPage): string {
  return page === 'main' ? appKey(serverId, appId) : `${appKey(serverId, appId)}${MENU_BAR_PAGE_SUFFIX}`
}


export type AppHostStatus = 'loading' | 'ready' | 'unavailable'

export interface AppRow {
  serverId: string
  app: AppSummary
}

export interface AppDeploy {
  serverId: string
  sessionId: string
  app: AppSummary
}

interface AppUiRead {
  version: number
  ui: AppUi | null
}

export type AppCallQuery = Pick<AppCallsRequest, 'operation' | 'outcome' | 'callerKind' | 'search' | 'kind' | 'since' | 'until' | 'match' | 'limit'>
export type AppCallStatsQuery = Omit<AppCallQuery, 'limit'>
export type AppRunQuery = Pick<AppRunsRequest, 'state'>
export type AppStepSourceQuery = Pick<AppStepSourceRequest, 'workflow' | 'step' | 'version'>

const CALL_PAGE = 100
const FAILED_CALL_PAGE = 5
const GOOD_RUN_PAGE = 50
const SCHEDULE_CALL_PAGE = 500

export class AppsStore {
  private readonly entries = new SvelteMap<string, AppRow>()
  private readonly hostStatus = new SvelteMap<string, AppHostStatus>()
  private readonly states = new SvelteMap<string, AppState>()
  private readonly stateErrors = new SvelteMap<string, string>()
  private readonly uis = new SvelteMap<string, AppUiRead>()
  private readonly uiErrors = new SvelteMap<string, string>()
  private readonly dataVersions = new SvelteMap<string, number>()
  private readonly publishPlaces = new SvelteMap<string, AppPublishPlaces>()
  private changeCount = 0
  private readonly changedAt = new Map<string, number>()
  private readonly stateReads = new Map<string, number>()
  private readonly statesInFlight = new Set<string>()
  private readonly uiReads = new Map<string, number>()
  private readonly uisInFlight = new Map<string, number>()
  private readonly deployListeners = new Set<(deploy: AppDeploy) => void>()
  private watchCount = 0
  private stopWatching: (() => void) | null = null

  readonly versions = new AppResource<AppVersionView[]>((api, appId) => api.appVersions({ appId }), null)
  readonly revisions = new AppResource<AppRevisionView[]>((api, appId) => api.appRevisions({ appId }), null)
  readonly schedules = new AppResource<AppScheduleView[]>((api, appId) => api.appSchedules({ appId }), null)
  readonly webhooks = new AppResource<AppWebhookView[]>((api, appId) => api.appWebhooks({ appId }), null)
  readonly sessions = new AppResource<AppSessionLink[]>((api, appId) => api.appSessions({ appId }), null)
  readonly metrics = new AppResource<AppMetrics>((api, appId) => api.appMetrics({ appId }), null)
  readonly calls = new AppResource<AppCallView[], AppCallQuery>((api, appId, query) => api.appCalls({ appId, limit: CALL_PAGE, ...query }), {})
  readonly callStats = new AppResource<AppCallStats, AppCallStatsQuery>((api, appId, query) => api.appCallStats({ appId, ...query }), {})
  readonly scheduleCalls = new AppResource<AppCallView[]>((api, appId) => api.appCalls({ appId, callerKind: 'schedule', limit: SCHEDULE_CALL_PAGE }), null)
  readonly failedCalls = new AppResource<AppCallView[]>((api, appId) => api.appCalls({ appId, outcome: 'failed', limit: FAILED_CALL_PAGE }), null)
  readonly callDetail = new AppResource<AppCallDetail | null, string | null>(
    async (api, appId, callId) => (callId ? api.appCallRead({ appId, callId }) : null), null)
  readonly runs = new AppResource<AppRunView[], AppRunQuery>((api, appId, query) => api.appRuns({ appId, ...query }), {})
  readonly runDetail = new AppResource<AppRunDetail | null, string | null>(
    async (api, appId, runId) => (runId ? api.appRunRead({ appId, runId }) : null), null)
  readonly stepSource = new AppResource<AppStepSource | null, AppStepSourceQuery | null>(
    async (api, appId, query) => (query ? api.appStepSource({ appId, ...query }) : null), null)
  readonly runCalls = new AppResource<AppCallView[], string | null>(
    async (api, appId, runId) => (runId ? api.appCalls({ appId, runId, limit: CALL_PAGE }) : []), null)
  readonly lastGoodRun = new AppResource<AppRunDetail | null, string | null>(async (api, appId, workflow) => {
    if (!workflow) return null
    const good = (await api.appRuns({ appId, state: 'succeeded', limit: GOOD_RUN_PAGE })).find((run) => run.workflow === workflow)
    return good ? api.appRunRead({ appId, runId: good.id }) : null
  }, null)
  readonly scheduleCalendar = new AppResource<AppScheduleCalendar | null, number[] | null>(
    async (api, appId, edges) => (edges ? api.appScheduleCalendar({ appId, edges }) : null), null)
  readonly deployPreflight = new AppResource<AppDeployPreflight | null, string | null>(
    async (api, appId, commit) => (commit ? api.appDeployPreflight({ appId, commit }) : null), null)
  readonly signals = new AppResource<AppSignalView[]>((api, appId) => api.appSignals({ appId }), null)
  readonly signalTails = new AppSignalTails()
  readonly files = new AppResource<AppFileView[]>((api, appId) => api.appFiles({ appId }), null)
  readonly modelCallDetail = new AppResource<AppModelCallView | null, string | null>(
    async (api, appId, callId) => (callId ? api.appModelCallRead({ appId, callId }) : null), null)
  readonly deployment = new AppResource<AppDeploymentView | null>((api, appId) => api.appDeployment({ appId }), null)
  readonly deploymentLog = new AppResource<string>((api, appId) => api.appDeploymentLogs({ appId }), null)

  private readonly resources: readonly { drop(key: string): void }[] = [
    this.versions, this.revisions, this.schedules, this.webhooks, this.sessions, this.metrics, this.calls, this.callStats, this.scheduleCalls,
    this.callDetail, this.runs, this.runDetail, this.runCalls, this.lastGoodRun, this.scheduleCalendar, this.deployPreflight, this.signals, this.files,
    this.modelCallDetail, this.deployment, this.deploymentLog, this.stepSource,
  ]

  watch(): () => void {
    if (this.watchCount++ === 0) {
      const stopChanged = subscribeAllHosts('apps.changed', (serverId, event) => this.applyChange(serverId, event))
      const stopData = subscribeAllHosts('apps.dataChanged', (serverId, change) => this.applyDataChange(serverId, change.appId))
      const stopActivity = subscribeAllHosts('apps.activity', (serverId, activity) => this.applyActivity(serverId, activity))
      const stopSessionStatus = subscribeAllHosts('session.statusChanged', (serverId, event) => this.applySessionStatus(serverId, event))
      const stopReadiness = serverConnections.onReadinessChange((serverId, status) => {
        if (isSolusApiId(serverId)) return
        if (status === 'ready') void this.load(serverId)
        else this.forgetHost(serverId)
      })
      this.stopWatching = () => { stopChanged(); stopData(); stopActivity(); stopSessionStatus(); stopReadiness() }
      void this.loadAll()
    }
    return () => {
      if (--this.watchCount > 0) return
      this.stopWatching?.()
      this.stopWatching = null
    }
  }

  private machineIds(): string[] {
    return serverConnections.serverIds().filter((serverId) => !isSolusApiId(serverId))
  }


  get rows(): AppRow[] {
    const rows = new Map<string, AppRow>()
    for (const row of this.entries.values()) {
      const hostId = serverConnections.connectionFor(row.serverId)?.target.id ?? row.serverId
      const key = appKey(hostId, row.app.id)
      if (!rows.has(key) || row.serverId === hostId) rows.set(key, row)
    }
    return [...rows.values()].sort((a, b) => a.app.name.localeCompare(b.app.name) || a.serverId.localeCompare(b.serverId))
  }

  rowsForHost(serverId: string): AppRow[] {
    return [...this.entries.values()]
      .filter((row) => row.serverId === serverId)
      .sort((a, b) => a.app.name.localeCompare(b.app.name))
  }

  get isLoading(): boolean {
    return [...this.hostStatus.values()].includes('loading')
  }

  get isSettled(): boolean {
    return this.hostStatus.size > 0 && !this.isLoading
  }

  statusFor(serverId: string): AppHostStatus | null {
    return this.hostStatus.get(serverId) ?? null
  }

  get(serverId: string, appId: string): AppRow | undefined {
    return this.entries.get(appKey(serverId, appId))
  }

  find(serverId: string, slugOrId: string): AppRow | undefined {
    return this.get(serverId, slugOrId) ?? this.rowsForHost(serverId).find((row) => row.app.slug === slugOrId)
  }

  hostOf(slugOrId: string): string | null {
    return this.rows.find((row) => row.app.slug === slugOrId || row.app.id === slugOrId)?.serverId ?? null
  }

  stateFor(serverId: string, appId: string): AppState | undefined {
    return this.states.get(appKey(serverId, appId))
  }

  stateErrorFor(serverId: string, appId: string): string | null {
    return this.stateErrors.get(appKey(serverId, appId)) ?? null
  }

  uiFor(serverId: string, appId: string, version: number | null, page: AppUiPage = 'main'): AppUi | null | undefined {
    const read = this.uis.get(uiKey(serverId, appId, page))
    return read && read.version === version ? read.ui : undefined
  }

  uiErrorFor(serverId: string, appId: string, page: AppUiPage = 'main'): string | null {
    return this.uiErrors.get(uiKey(serverId, appId, page)) ?? null
  }

  dataVersion(serverId: string, appId: string): number {
    return this.dataVersions.get(appKey(serverId, appId)) ?? 0
  }

  onDeployed(listener: (deploy: AppDeploy) => void): () => void {
    this.deployListeners.add(listener)
    return () => this.deployListeners.delete(listener)
  }


  async loadAll(): Promise<void> {
    await Promise.all(this.machineIds()
      .filter((serverId) => serverConnections.readinessFor(serverId).readiness === 'ready')
      .map((serverId) => this.load(serverId)))
  }

  async load(serverId: string): Promise<void> {
    const startedAt = this.changeCount
    if (!this.hostStatus.has(serverId)) this.hostStatus.set(serverId, 'loading')
    try {
      const list = await serverConnections.apiFor(serverId).appList()
      if (serverConnections.readinessFor(serverId).readiness !== 'ready') return
      const liveKeys = new Set<string>()
      for (const app of list) {
        const key = appKey(serverId, app.id)
        liveKeys.add(key)
        if ((this.changedAt.get(key) ?? 0) > startedAt) continue
        this.entries.set(key, { serverId, app })
      }
      for (const [key, row] of this.entries) {
        if (row.serverId !== serverId || liveKeys.has(key)) continue
        if ((this.changedAt.get(key) ?? 0) > startedAt) continue
        this.dropApp(key)
      }
      this.hostStatus.set(serverId, 'ready')
    } catch (error) {
      console.error('app list host load failed', serverId, error)
      this.hostStatus.set(serverId, 'unavailable')
    }
  }

  ensure(serverId: string, appId: string): void {
    const key = appKey(serverId, appId)
    const app = this.entries.get(key)?.app
    if (!app) return
    this.ensureState(serverId, appId)
    if (app.hasUi && app.activeVersion !== null && !this.uiErrors.has(key)) void this.loadUi(serverId, appId, app.activeVersion)
  }

  ensureState(serverId: string, appId: string): void {
    const key = appKey(serverId, appId)
    if (!this.entries.has(key)) return
    if (!this.states.has(key) && !this.stateErrors.has(key) && !this.statesInFlight.has(key)) void this.loadState(serverId, appId)
  }

  async reload(serverId: string, slugOrId: string): Promise<void> {
    await this.load(serverId)
    const app = this.find(serverId, slugOrId)?.app
    if (!app) return
    const key = appKey(serverId, app.id)
    this.uiErrors.delete(key)
    await Promise.all([
      this.loadState(serverId, app.id),
      app.hasUi && app.activeVersion !== null ? this.loadUi(serverId, app.id, app.activeVersion) : null,
    ])
  }

  async loadState(serverId: string, appId: string): Promise<void> {
    const key = appKey(serverId, appId)
    const read = (this.stateReads.get(key) ?? 0) + 1
    this.stateReads.set(key, read)
    this.statesInFlight.add(key)
    try {
      const state = await serverConnections.apiFor(serverId).appRead({ appId })
      if (this.stateReads.get(key) !== read) return
      this.putState(serverId, state)
    } catch (error) {
      if (this.stateReads.get(key) !== read) return
      this.stateErrors.set(key, error instanceof Error && error.message ? error.message : 'Could not load this app.')
    } finally {
      if (this.stateReads.get(key) === read) this.statesInFlight.delete(key)
    }
  }

  async loadUi(serverId: string, appId: string, version: number, page: AppUiPage = 'main'): Promise<void> {
    const key = uiKey(serverId, appId, page)
    if (this.uis.get(key)?.version === version || this.uisInFlight.get(key) === version) return
    const read = (this.uiReads.get(key) ?? 0) + 1
    this.uiReads.set(key, read)
    this.uisInFlight.set(key, version)
    try {
      const ui = await serverConnections.apiFor(serverId).appUi(page === 'main' ? { appId } : { appId, page })
      if (this.uiReads.get(key) !== read) return
      this.uiErrors.delete(key)
      this.uis.set(key, { version: ui?.version ?? version, ui })
    } catch (error) {
      if (this.uiReads.get(key) !== read) return
      this.uiErrors.set(key, error instanceof Error && error.message ? error.message : 'Could not load the UI of this app.')
    } finally {
      if (this.uiReads.get(key) === read) this.uisInFlight.delete(key)
    }
  }

  versionDiff(serverId: string, appId: string, version: number): Promise<AppVersionDiff> {
    return serverConnections.apiFor(serverId).appVersionDiff({ appId, version })
  }

  revisionDiff(serverId: string, appId: string, commit: string, against?: string): Promise<AppRevisionDiff> {
    return serverConnections.apiFor(serverId).appRevisionDiff(against ? { appId, commit, against } : { appId, commit })
  }

  buildLog(serverId: string, appId: string, version: number): Promise<AppBuildLog> {
    return serverConnections.apiFor(serverId).appBuildLog({ appId, version })
  }


  applyChange(serverId: string, event: AppsChangedEvent): void {
    if (event.kind === 'deleted') {
      const key = appKey(serverId, event.appId)
      this.changedAt.set(key, ++this.changeCount)
      this.dropApp(key)
      return
    }
    const { app } = event
    this.put(serverId, app)
    if (this.states.has(appKey(serverId, app.id))) void this.loadState(serverId, app.id)
    this.versions.reloadIfLoaded(serverId, app.id)
    this.revisions.reloadIfLoaded(serverId, app.id)
    this.stepSource.reloadIfLoaded(serverId, app.id)
    this.schedules.reloadIfLoaded(serverId, app.id)
    this.scheduleCalendar.reloadIfLoaded(serverId, app.id)
    this.deployPreflight.reloadIfLoaded(serverId, app.id)
    this.webhooks.reloadIfLoaded(serverId, app.id)
    this.sessions.reloadIfLoaded(serverId, app.id)
    this.signals.reloadIfLoaded(serverId, app.id)
    if (event.deployedBySessionId) {
      const deploy: AppDeploy = { serverId, sessionId: event.deployedBySessionId, app }
      for (const listener of this.deployListeners) listener(deploy)
    }
  }

  applyDataChange(serverId: string, appId: string): void {
    const key = appKey(serverId, appId)
    this.dataVersions.set(key, (this.dataVersions.get(key) ?? 0) + 1)
  }

  applySessionStatus(serverId: string, event: HostEventMap['session.statusChanged']): void {
    const status = sessionRecordStatusOf(event.status)
    for (const row of this.entries.values()) {
      if (row.serverId !== serverId) continue
      const links = this.sessions.get(serverId, row.app.id)
      if (!links?.some((link) => link.sessionId === event.sessionId)) continue
      this.sessions.accept(serverId, row.app.id, links.map((link) =>
        link.sessionId === event.sessionId ? { ...link, status, lastActivityAt: event.at } : link))
    }
  }

  applyActivity(serverId: string, { appId, kinds }: AppActivityEvent): void {
    for (const kind of new Set(kinds)) {
      switch (kind) {
        case 'calls':
          this.calls.reloadIfWatched(serverId, appId)
          this.callStats.reloadIfWatched(serverId, appId)
          this.scheduleCalls.reloadIfWatched(serverId, appId)
          this.scheduleCalendar.reloadIfWatched(serverId, appId)
          this.failedCalls.reloadIfWatched(serverId, appId)
          this.callDetail.reloadIfWatched(serverId, appId)
          this.runCalls.reloadIfWatched(serverId, appId)
          this.metrics.reloadIfWatched(serverId, appId)
          break
        case 'runs':
          this.runs.reloadIfWatched(serverId, appId)
          this.runDetail.reloadIfWatched(serverId, appId)
          break
        case 'signals':
          this.signals.reloadIfWatched(serverId, appId)
          break
        case 'files':
          this.files.reloadIfWatched(serverId, appId)
          break
        case 'models':
          this.modelCallDetail.reloadIfWatched(serverId, appId)
          break
        case 'deployment':
          this.deployment.reloadIfWatched(serverId, appId)
          this.deploymentLog.reloadIfWatched(serverId, appId)
          break
      }
    }
  }


  call(serverId: string, appId: string, name: string, argumentsJson: string): Promise<string> {
    return serverConnections.apiFor(serverId).appCall({ appId, name, argumentsJson })
  }

  async latestUiCall(serverId: string, appId: string, operation: string, since: number): Promise<AppCallDetail | null> {
    const api = serverConnections.apiFor(serverId)
    const [call] = await api.appCalls({ appId, operation, callerKind: 'ui', since, limit: 1 })
    return call ? api.appCallRead({ appId, callId: call.id }) : null
  }

  async stop(serverId: string, appId: string): Promise<void> {
    this.acceptState(serverId, await serverConnections.apiFor(serverId).appStop({ appId }))
  }

  async start(serverId: string, appId: string): Promise<void> {
    this.acceptState(serverId, await serverConnections.apiFor(serverId).appStart({ appId }))
  }

  async remove(serverId: string, appId: string): Promise<void> {
    if (!(await serverConnections.apiFor(serverId).appDelete({ appId }))) return
    const key = appKey(serverId, appId)
    this.changedAt.set(key, ++this.changeCount)
    this.dropApp(key)
  }

  async activate(serverId: string, appId: string, version: number): Promise<void> {
    this.acceptState(serverId, await serverConnections.apiFor(serverId).appActivate({ appId, version }))
    void this.versions.load(serverId, appId)
  }

  async deploy(serverId: string, appId: string, commit?: string): Promise<AppDeployReceipt> {
    const receipt = await serverConnections.apiFor(serverId).appDeploy(commit ? { appId, commit } : { appId })
    this.put(serverId, receipt.app)
    if (this.states.has(appKey(serverId, appId))) void this.loadState(serverId, appId)
    this.versions.reloadIfLoaded(serverId, appId)
    this.revisions.reloadIfLoaded(serverId, appId)
    return receipt
  }

  async update(serverId: string, appId: string, patch: AppUpdate): Promise<void> {
    this.acceptState(serverId, await serverConnections.apiFor(serverId).appUpdate({ appId, patch }))
  }

  async setAgentAccess(serverId: string, appId: string, enabled: boolean): Promise<void> {
    this.acceptState(serverId, await serverConnections.apiFor(serverId).appSetAgentAccess({ appId, enabled }))
  }

  async setOperationAgentSetting(serverId: string, appId: string, operation: string, setting: AppOperationAgentSetting | null): Promise<void> {
    this.acceptState(serverId, await serverConnections.apiFor(serverId).appSetOperationAgentSetting({ appId, operation, setting }))
  }

  async setScheduleEnabled(serverId: string, appId: string, name: string, enabled: boolean): Promise<void> {
    this.schedules.accept(serverId, appId, await serverConnections.apiFor(serverId).appScheduleSet({ appId, name, enabled }))
    this.scheduleCalendar.reloadIfLoaded(serverId, appId)
  }

  async runSchedule(serverId: string, appId: string, name: string): Promise<void> {
    this.schedules.accept(serverId, appId, await serverConnections.apiFor(serverId).appScheduleRun({ appId, name }))
  }

  async setSecret(serverId: string, appId: string, name: string, value: string | null, item?: { id: string; field: string }): Promise<void> {
    this.acceptState(serverId, await serverConnections.apiFor(serverId).appSecretSet(item ? { appId, name, value: null, item } : { appId, name, value }))
    this.deployPreflight.reloadIfLoaded(serverId, appId)
  }

  async setConfig(serverId: string, appId: string, name: string, value: AppConfigValue | null): Promise<void> {
    this.acceptState(serverId, await serverConnections.apiFor(serverId).appConfigSet({ appId, name, value }))
  }

  async terminateRun(serverId: string, appId: string, runId: string): Promise<void> {
    this.acceptRun(serverId, appId, await serverConnections.apiFor(serverId).appRunTerminate({ appId, runId }))
  }

  async retryRun(serverId: string, appId: string, runId: string): Promise<void> {
    this.acceptRun(serverId, appId, await serverConnections.apiFor(serverId).appRunRetry({ appId, runId }))
  }

  async dismissRun(serverId: string, appId: string, runId: string): Promise<void> {
    this.acceptRun(serverId, appId, await serverConnections.apiFor(serverId).appRunDismiss({ appId, runId }))
  }

  async saveSignalAction(serverId: string, appId: string, signal: string, action: AppSignalAction, enabled: boolean, actionId?: string): Promise<void> {
    const request: AppSignalActionSaveRequest = { appId, signal, action, enabled }
    if (actionId) request.actionId = actionId
    this.signals.accept(serverId, appId, await serverConnections.apiFor(serverId).appSignalActionSave(request))
  }

  async deleteSignalAction(serverId: string, appId: string, actionId: string): Promise<void> {
    this.signals.accept(serverId, appId, await serverConnections.apiFor(serverId).appSignalActionDelete({ appId, actionId }))
  }

  async rotateWebhookSecret(serverId: string, appId: string, name: string): Promise<void> {
    this.webhooks.accept(serverId, appId, await serverConnections.apiFor(serverId).appWebhookRotateSecret({ appId, name }))
  }

  async publish(serverId: string, request: AppPublishRequest): Promise<AppPublishReceipt> {
    const receipt = await serverConnections.apiFor(serverId).appPublish(request)
    this.deployment.accept(serverId, request.appId, receipt.deployment)
    return receipt
  }

  publishPlacesFor(serverId: string): AppPublishPlaces | undefined {
    return this.publishPlaces.get(serverId)
  }

  async loadPublishPlaces(serverId: string): Promise<void> {
    const places = await serverConnections.apiFor(serverId).appPublishPlaces().catch(() => null)
    if (places) this.publishPlaces.set(serverId, places)
  }

  async setTailscaleKey(serverId: string, value: string | null): Promise<void> {
    this.publishPlaces.set(serverId, await serverConnections.apiFor(serverId).appTailscaleKeySet({ value }))
  }

  async unpublish(serverId: string, appId: string): Promise<void> {
    await serverConnections.apiFor(serverId).appUnpublish({ appId })
    this.deployment.accept(serverId, appId, null)
  }

  async cancelModelCall(serverId: string, appId: string, callId: string): Promise<void> {
    const call = await serverConnections.apiFor(serverId).appModelCallCancel({ appId, callId })
    if (this.modelCallDetail.queryFor(serverId, appId) === call.id) this.modelCallDetail.accept(serverId, appId, call)
  }

  async linkSession(serverId: string, appId: string, sessionId: string): Promise<void> {
    this.sessions.accept(serverId, appId, await serverConnections.apiFor(serverId).appSessionLink({ appId, sessionId }))
  }

  async unlinkSession(serverId: string, appId: string, sessionId: string): Promise<void> {
    this.sessions.accept(serverId, appId, await serverConnections.apiFor(serverId).appSessionUnlink({ appId, sessionId }))
  }

  async removeFile(serverId: string, appId: string, fileId: string): Promise<void> {
    this.files.accept(serverId, appId, await serverConnections.apiFor(serverId).appFileRemove({ appId, fileId }))
  }


  private acceptRun(serverId: string, appId: string, run: AppRunDetail): void {
    if (this.runDetail.queryFor(serverId, appId) === run.id) this.runDetail.accept(serverId, appId, run)
    void this.runs.load(serverId, appId)
  }

  private put(serverId: string, app: AppSummary): void {
    const key = appKey(serverId, app.id)
    this.changedAt.set(key, ++this.changeCount)
    this.entries.set(key, { serverId, app })
  }

  private putState(serverId: string, state: AppState): void {
    const key = appKey(serverId, state.app.id)
    this.put(serverId, state.app)
    this.states.set(key, state)
    this.stateErrors.delete(key)
  }

  private acceptState(serverId: string, state: AppState): void {
    const key = appKey(serverId, state.app.id)
    this.stateReads.set(key, (this.stateReads.get(key) ?? 0) + 1)
    this.statesInFlight.delete(key)
    this.putState(serverId, state)
  }

  private forgetHost(serverId: string): void {
    this.hostStatus.delete(serverId)
    this.publishPlaces.delete(serverId)
    for (const [key, row] of this.entries) if (row.serverId === serverId) this.dropApp(key)
  }

  private dropApp(key: string): void {
    this.entries.delete(key)
    this.states.delete(key)
    this.stateErrors.delete(key)
    this.stateReads.set(key, (this.stateReads.get(key) ?? 0) + 1)
    this.statesInFlight.delete(key)
    for (const pageKey of [key, `${key}${MENU_BAR_PAGE_SUFFIX}`]) {
      this.uis.delete(pageKey)
      this.uiErrors.delete(pageKey)
      this.uiReads.set(pageKey, (this.uiReads.get(pageKey) ?? 0) + 1)
      this.uisInFlight.delete(pageKey)
    }
    this.dataVersions.delete(key)
    for (const resource of this.resources) resource.drop(key)
  }
}

export const appsStore = new AppsStore()
