import type { AppDescriptor, AppScheduleCalendar, AppScheduleDeclaration, AppScheduleSpan, AppScheduleTrigger, AppScheduleView } from '@solus/contracts/apps'
import type { AutomationTrigger } from '@solus/contracts/types'
import { nextRunFrom, validateTrigger } from '../data/automations/automation-schedule'
import {
  callLogKeptSince,
  deleteSchedule,
  listDueSchedules,
  listSchedules,
  loadVersion,
  nextScheduleDueAt,
  saveSchedule,
  scheduleCallsBetween,
  type AppRecord,
  type AppScheduleRecord,
} from '../data/apps/app-store'
import { createLogger } from '../logger'
import type { AppAuthority, AppLifecyclePart, Apps } from './apps'

const log = createLogger('apps', 'app-schedules.ts')


const MAX_WAIT_MS = 5 * 60_000

function automationTrigger(trigger: AppScheduleTrigger): AutomationTrigger {
  return trigger.type === 'interval'
    ? { type: 'interval', everyMinutes: trigger.everyMinutes }
    : trigger.timezone ? { type: 'cron', expr: trigger.expr, timezone: trigger.timezone } : { type: 'cron', expr: trigger.expr }
}

export function scheduleTriggerProblem(schedule: AppScheduleDeclaration): string | null {
  const trigger = automationTrigger(schedule.trigger)
  const problem = validateTrigger(trigger)
  if (problem) return `The schedule ${schedule.name}: ${problem}`
  return nextRunFrom(trigger, new Date()) === undefined ? `The schedule ${schedule.name} has a trigger that never fires.` : null
}

function nextRunAt(trigger: AppScheduleTrigger, from: number): number | null {
  const next = nextRunFrom(automationTrigger(trigger), new Date(from))
  return next === undefined ? null : Date.parse(next)
}

const MAX_PLANNED = 1000
const UPCOMING_RUNS = 5

export function plannedRuns(trigger: AppScheduleTrigger, from: number, to: number): number {
  if (trigger.type === 'interval') return Math.min(Math.floor((to - from) / (trigger.everyMinutes * 60_000)), MAX_PLANNED)
  let count = 0
  let at = nextRunAt(trigger, from - 1)
  while (at !== null && at < to && count < MAX_PLANNED) {
    count += 1
    at = nextRunAt(trigger, at)
  }
  return count
}

export function upcomingRuns(trigger: AppScheduleTrigger, next: number | null, count = UPCOMING_RUNS): number[] {
  const runs: number[] = []
  for (let at = next; at !== null && runs.length < count; at = nextRunAt(trigger, at)) runs.push(at)
  return runs
}

export class AppSchedules implements AppLifecyclePart {
  private timer: ReturnType<typeof setTimeout> | null = null
  private started = false
  private ticking = false
  private readonly running = new Map<string, Pick<AppScheduleRecord, 'appId' | 'name'>>()

  constructor(private readonly apps: Pick<Apps, 'callOperation' | 'record' | 'hostRecord'>, private readonly now: () => number = Date.now) {}

  start(): void {
    this.started = true
    void this.arm()
  }

  stop(): void {
    this.started = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  async activated(app: AppRecord, descriptor: AppDescriptor): Promise<void> {
    const rows = new Map((await listSchedules(app.id)).map((row) => [row.name, row]))
    for (const declared of descriptor.schedules) {
      const row = rows.get(declared.name)
      rows.delete(declared.name)
      await saveSchedule({
        appId: app.id, name: declared.name, enabled: row?.enabled ?? true, nextRunAt: nextRunAt(declared.trigger, this.now()),
        lastRunAt: row?.lastRunAt ?? null, lastOutcome: row?.lastOutcome ?? null, lastError: row?.lastError ?? null,
      })
    }
    for (const gone of rows.keys()) await deleteSchedule(app.id, gone)
    await this.arm()
  }

  async removed(): Promise<void> {
    await this.arm()
  }

  async list(authority: AppAuthority, idOrSlug: string): Promise<AppScheduleView[]> {
    const app = await this.apps.record(authority, idOrSlug)
    const declared = await this.declarations(app)
    const rows = new Map((await listSchedules(app.id)).map((row) => [row.name, row]))
    return declared.map((schedule): AppScheduleView => {
      const row = rows.get(schedule.name)
      return {
        name: schedule.name, trigger: schedule.trigger, run: schedule.run, enabled: row?.enabled ?? false,
        nextRunAt: row?.enabled ? row.nextRunAt : null, lastRunAt: row?.lastRunAt ?? null, lastOutcome: row?.lastOutcome ?? null, lastError: row?.lastError ?? null,
      }
    })
  }

  async calendar(authority: AppAuthority, idOrSlug: string, edges: readonly number[]): Promise<AppScheduleCalendar> {
    const app = await this.apps.record(authority, idOrSlug)
    const views = await this.list(authority, idOrSlug)
    const calls = await scheduleCallsBetween(app.id, edges[0], edges[edges.length - 1])
    const lanes = views.map((view) => {
      const spans = edges.slice(1).map((to, index): AppScheduleSpan => ({ ok: 0, failed: 0, running: 0, planned: plannedRuns(view.trigger, edges[index], to), lastRunAt: null, lastOutcome: null }))
      for (const call of calls) {
        if (call.schedule !== view.name) continue
        let index = edges.length - 2
        while (index > 0 && edges[index] > call.startedAt) index -= 1
        const span = spans[index]
        span[call.outcome] += 1
        if (span.lastRunAt === null || call.startedAt > span.lastRunAt) {
          span.lastRunAt = call.startedAt
          span.lastOutcome = call.outcome
        }
      }
      return { name: view.name, spans, upcoming: view.enabled ? upcomingRuns(view.trigger, view.nextRunAt) : [] }
    })
    return { edges: [...edges], keptSince: await callLogKeptSince(app.id), lanes }
  }

  async set(authority: AppAuthority, idOrSlug: string, name: string, enabled: boolean): Promise<AppScheduleView[]> {
    const app = await this.apps.record(authority, idOrSlug)
    const { declared, row } = await this.schedule(app, name)
    await saveSchedule({ ...row, enabled, nextRunAt: enabled ? nextRunAt(declared.trigger, this.now()) : row.nextRunAt })
    await this.arm()
    return this.list(authority, idOrSlug)
  }

  async runNow(authority: AppAuthority, idOrSlug: string, name: string): Promise<AppScheduleView[]> {
    const app = await this.apps.record(authority, idOrSlug)
    const { declared, row } = await this.schedule(app, name)
    await this.run(app.id, declared, await this.claim(row, row.nextRunAt))
    return this.list(authority, idOrSlug)
  }

  private async declarations(app: AppRecord): Promise<AppScheduleDeclaration[]> {
    const version = app.activeVersion === null ? null : await loadVersion(app.id, app.activeVersion)
    return version?.descriptor.schedules ?? []
  }

  private async schedule(app: AppRecord, name: string): Promise<{ declared: AppScheduleDeclaration; row: AppScheduleRecord }> {
    const declared = (await this.declarations(app)).find((schedule) => schedule.name === name)
    const row = (await listSchedules(app.id)).find((entry) => entry.name === name)
    if (!declared || !row) throw new Error(`This app has no schedule named ${name}.`)
    return { declared, row }
  }

  private async arm(retryLater = false): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.started || this.ticking) return
    try {
      // A schedule that runs now stays due until its run ends, and the end of the run arms the timer again.
      const dueAt = await nextScheduleDueAt([...this.running.values()])
      if (dueAt === null) return
      const wait = retryLater ? MAX_WAIT_MS : Math.min(Math.max(dueAt - this.now(), 0), MAX_WAIT_MS)
      this.timer = setTimeout(() => void this.tick(), wait)
      this.timer.unref?.()
    } catch (error) {
      log.error('app_scheduler_arm_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    let failed = false
    try {
      const due = await listDueSchedules(this.now())
      for (const row of due) {
        if (this.running.has(`${row.appId}/${row.name}`)) continue
        const declared = await this.declarationOf(row)
        if (!declared) {
          await deleteSchedule(row.appId, row.name)
          continue
        }
        const claimed = await this.claim(row, nextRunAt(declared.trigger, this.now()))
        void this.run(row.appId, declared, claimed).catch((error) => log.error('app_schedule_run_failed', { appId: row.appId, schedule: row.name, error: error instanceof Error ? error.message : String(error) }))
      }
    } catch (error) {
      failed = true
      log.error('app_scheduler_tick_failed', { error: error instanceof Error ? error.message : String(error) })
    } finally {
      this.ticking = false
      await this.arm(failed)
    }
  }

  private async declarationOf(row: AppScheduleRecord): Promise<AppScheduleDeclaration | null> {
    const app = await this.apps.hostRecord(row.appId)
    return app ? (await this.declarations(app)).find((schedule) => schedule.name === row.name) ?? null : null
  }

  private async claim(row: AppScheduleRecord, next: number | null): Promise<AppScheduleRecord> {
    const key = `${row.appId}/${row.name}`
    if (this.running.has(key)) throw new Error(`The schedule ${row.name} has a run in progress.`)
    this.running.set(key, { appId: row.appId, name: row.name })
    const claimed = { ...row, nextRunAt: next, lastRunAt: this.now() }
    await saveSchedule(claimed)
    return claimed
  }

  private async run(appId: string, declared: AppScheduleDeclaration, claimed: AppScheduleRecord): Promise<void> {
    let error: string | null = null
    try {
      await this.apps.callOperation(appId, declared.run, declared.input, { kind: 'schedule', name: declared.name }, null)
      log.info('app_schedule_ran', { appId, schedule: declared.name })
    } catch (failure) {
      error = failure instanceof Error ? failure.message : String(failure)
      log.warn('app_schedule_failed', { appId, schedule: declared.name, error })
    } finally {
      this.running.delete(`${appId}/${declared.name}`)
    }
    try {
      const current = (await listSchedules(appId)).find((entry) => entry.name === declared.name)
      if (current) await saveSchedule({ ...current, lastRunAt: claimed.lastRunAt, lastOutcome: error === null ? 'ok' : 'failed', lastError: error })
    } finally {
      await this.arm()
    }
  }
}
