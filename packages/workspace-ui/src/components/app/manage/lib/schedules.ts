import type { AppCallView, AppScheduleView } from '@solus/contracts/apps'
import { RUN_GRAPH_WINDOW } from '../../../../contexts/automations/run-graph-window'
import { absoluteTime } from '../../../automations/lib/automation-format'
import { appTime, callOutcomeLabel } from '../../lib/app-view'
import { callDurationText } from './activity'


export function scheduleNextRunText(schedule: AppScheduleView, appStopped: boolean, nowMs: number): string {
  if (!schedule.enabled) return 'Paused'
  if (appStopped) return 'When the app starts'
  if (schedule.nextRunAt === null) return 'Not planned'
  if (schedule.nextRunAt <= nowMs) return 'Due now'
  return `${appTime(schedule.nextRunAt, nowMs)} · ${absoluteTime(new Date(schedule.nextRunAt).toISOString(), nowMs)}`
}

export function scheduleLastRunLine(schedule: Pick<AppScheduleView, 'lastRunAt' | 'lastOutcome' | 'lastError'>, nowMs: number): string {
  if (schedule.lastRunAt === null || schedule.lastOutcome === null) return 'No run yet.'
  const when = absoluteTime(new Date(schedule.lastRunAt).toISOString(), nowMs)
  if (schedule.lastOutcome === 'ok') return `The last run ended well, ${when}.`
  const reason = schedule.lastError?.split('\n')[0].trim()
  return `The last run failed, ${when}${reason ? `: ${reason.replace(/\.$/, '')}` : ''}. A failed run does not try again: repair the cause, then press Run now.`
}

export function scheduleRuns(calls: readonly AppCallView[], name: string, window = RUN_GRAPH_WINDOW): AppCallView[] {
  const runs: AppCallView[] = []
  for (const call of calls) {
    if (call.caller.kind !== 'schedule' || call.caller.name !== name) continue
    runs.push(call)
    if (runs.length === window) break
  }
  return runs
}

export function scheduleRunSummary(run: AppCallView): string {
  if (run.outcome === 'failed' && run.error) return run.error.split('\n')[0]
  return run.outcome === 'running' ? 'Running' : `${callOutcomeLabel(run.outcome)} · ${callDurationText(run)}`
}

export function scheduleRunTime(run: AppCallView, nowMs: number): string {
  return absoluteTime(new Date(run.startedAt).toISOString(), nowMs)
}
