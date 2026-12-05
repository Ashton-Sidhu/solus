import type { AppMetrics, AppPermissions, AppRuntimeView, AppScheduleView, AppSummary, AppVersionView } from '@solus/contracts/apps'
import type { Attribution } from '@solus/contracts/user'
import { attributionLabel } from '@solus/contracts/user'
import { appTime } from '../../lib/app-view'
import { formatFileSize } from '../../../files/lib/non-text-file'


const HOUR_MS = 60 * 60 * 1000

export interface HourPoint {
  start: number
  calls: number
  failed: number
  succeeded: number
}

export function hourPoints(hours: AppMetrics['hours']): HourPoint[] {
  return hours.map((hour) => {
    const failed = Math.min(hour.failed, hour.calls)
    return { start: hour.start, calls: hour.calls, failed, succeeded: hour.calls - failed }
  })
}

export interface HourBar {
  start: number
  calls: number
  failed: number
  height: number
  failedPart: number
}

export function hourBars(hours: AppMetrics['hours']): HourBar[] {
  const points = hourPoints(hours)
  const most = points.reduce((max, point) => Math.max(max, point.calls), 0)
  return points.map((point) => ({
    start: point.start,
    calls: point.calls,
    failed: point.failed,
    height: most === 0 ? 0 : point.calls / most,
    failedPart: point.calls === 0 ? 0 : point.failed / point.calls,
  }))
}

export function hourBarLabel(bar: Pick<HourBar, 'start' | 'calls' | 'failed'>): string {
  const format = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric' })
  const calls = bar.calls === 1 ? '1 call' : `${bar.calls.toLocaleString()} calls`
  return `${format(bar.start)} – ${format(bar.start + HOUR_MS)}: ${calls}${bar.failed > 0 ? `, ${bar.failed.toLocaleString()} failed` : ''}`
}

export function hourSpanStartLabel(start: number, nowMs = Date.now()): string {
  const time = new Date(start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return new Date(start).toDateString() === new Date(nowMs).toDateString() ? time : `${time} yesterday`
}

export function failureRateText(calls: number, failed: number): string {
  if (calls === 0) return '—'
  const rate = (failed / calls) * 100
  return rate === 0 || rate >= 10 ? `${Math.round(rate)}%` : `${rate.toFixed(1)}%`
}

export type AppRunState = 'no-version' | 'building' | 'stopped' | 'running'

export function appRunState(app: Pick<AppSummary, 'stopped' | 'activeVersion' | 'buildingVersion'>): AppRunState {
  if (app.buildingVersion !== null) return 'building'
  if (app.activeVersion === null) return 'no-version'
  return app.stopped ? 'stopped' : 'running'
}

const RUN_STATE_LABELS = {
  'no-version': 'No version',
  building: 'Building',
  stopped: 'Stopped',
  running: 'Running',
} satisfies { [State in AppRunState]: string }

export function appRunStateLabel(state: AppRunState): string {
  return RUN_STATE_LABELS[state]
}

export function appStateText(app: Pick<AppSummary, 'stopped' | 'activeVersion'>, building: { number: number } | null, runtime: AppRuntimeView | null): string {
  if (building) return `The host builds version ${building.number} now.`
  if (app.activeVersion === null) return 'Deploy a version to run the app.'
  if (app.stopped) return 'No operation runs and no schedule fires.'
  return runtime ? runtimeText(runtime) : 'Reading…'
}

export function runtimeText(runtime: AppRuntimeView): string {
  if (!runtime.running) return 'Idle until the next call'
  const work = runtime.inFlight === 0 ? 'No call in progress' : runtime.inFlight === 1 ? '1 call in progress' : `${runtime.inFlight} calls in progress`
  return runtime.rssBytes === null ? work : `${work} · ${formatFileSize(runtime.rssBytes)}`
}

export function scheduleNextText(schedule: Pick<AppScheduleView, 'enabled' | 'nextRunAt'>, nowMs = Date.now()): string {
  if (!schedule.enabled) return 'Paused'
  if (schedule.nextRunAt === null) return 'Not planned'
  return `Next ${appTime(schedule.nextRunAt, nowMs)}`
}

export function versionDetail(version: Pick<AppVersionView, 'message' | 'state' | 'error' | 'createdBy'>): string {
  const by = attributionLabel(version.createdBy)
  if (version.state === 'failed') return `Did not start: ${version.error ?? 'no reason was recorded'}`
  return version.message ? `${version.message} · ${by}` : `By ${by}`
}

export function appVersionText(app: Pick<AppSummary, 'activeVersion'>, building: { number: number } | null): string {
  if (building) return app.activeVersion === null ? `v${building.number}` : `v${app.activeVersion} → v${building.number}`
  return app.activeVersion === null ? 'No version' : `v${app.activeVersion}`
}

export function appMemoryText(runtime: Pick<AppRuntimeView, 'running' | 'rssBytes'> | null): string | null {
  return runtime?.running && runtime.rssBytes !== null ? formatFileSize(runtime.rssBytes) : null
}

export function appStateTitle(
  app: Pick<AppSummary, 'stopped' | 'activeVersion' | 'buildingVersion'>,
  building: { number: number } | null,
  runtime: AppRuntimeView | null,
  isHostUnreachable: boolean,
): string {
  if (isHostUnreachable) return 'Offline · The host does not answer'
  const state = appRunState(app)
  if (state === 'running' && !runtime?.running) return appStateText(app, building, runtime)
  return `${appRunStateLabel(state)} · ${appStateText(app, building, runtime)}`
}

export function nextScheduleRun<Schedule extends Pick<AppScheduleView, 'enabled' | 'nextRunAt'>>(schedules: readonly Schedule[]): (Schedule & { nextRunAt: number }) | null {
  let next: (Schedule & { nextRunAt: number }) | null = null
  for (const schedule of schedules) {
    const at = schedule.nextRunAt
    if (!schedule.enabled || at === null) continue
    if (next === null || at < next.nextRunAt) next = { ...schedule, nextRunAt: at }
  }
  return next
}

export function madeText(createdAt: number, createdBy: Attribution, sessionCount: number | undefined): string {
  const made = `${new Date(createdAt).toLocaleDateString([], { dateStyle: 'medium' })} by ${attributionLabel(createdBy)}`
  if (!sessionCount) return made
  return `${made}, in ${sessionCount === 1 ? '1 session' : `${sessionCount} sessions`}`
}

export function hostFoldersText(files: AppPermissions['files']): string {
  const listed = (paths: readonly string[]) => (paths.includes('*') ? 'every file' : paths.join(', '))
  const parts: string[] = []
  if (files.read.length > 0) parts.push(`Reads ${listed(files.read)}`)
  if (files.write.length > 0) parts.push(`Writes ${listed(files.write)}`)
  return parts.length === 0 ? 'None' : parts.join(' · ')
}
