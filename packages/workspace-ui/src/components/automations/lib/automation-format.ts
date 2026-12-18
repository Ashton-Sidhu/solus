import { SOLUS_WORKTREE_DIR, type AutomationRun, type AutomationRunPoint, type AutomationTrigger, type AutomationRunStatus } from '@solus/contracts/types'
import { hostPathBaseName, joinHostPath } from '@solus/contracts/host-path'
import { RUN_GRAPH_WINDOW } from '../../../contexts/automations/run-graph-window'



export type BuilderTriggerKind = 'manual' | 'once' | 'interval' | 'daily' | 'weekly' | 'monthly' | 'cron'

export const WEEKDAYS: { value: number; label: string; short: string }[] = [
  { value: 1, label: 'Monday', short: 'Mon' },
  { value: 2, label: 'Tuesday', short: 'Tue' },
  { value: 3, label: 'Wednesday', short: 'Wed' },
  { value: 4, label: 'Thursday', short: 'Thu' },
  { value: 5, label: 'Friday', short: 'Fri' },
  { value: 6, label: 'Saturday', short: 'Sat' },
  { value: 0, label: 'Sunday', short: 'Sun' },
]

const pad = (n: number) => String(n).padStart(2, '0')

export function dailyCron(hh: number, mm: number): string {
  return `${mm} ${hh} * * *`
}
export function weeklyCron(hh: number, mm: number, dow: number): string {
  return `${mm} ${hh} * * ${dow}`
}
export function monthlyCron(hh: number, mm: number, dom: number): string {
  return `${mm} ${hh} ${dom} * *`
}

function parseSimpleCron(expr: string): { mm: number; hh: number; dom: string; mon: string; dow: string } | null {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) return null
  const [mmS, hhS, dom, mon, dow] = parts
  const mm = Number(mmS)
  const hh = Number(hhS)
  if (!Number.isInteger(mm) || !Number.isInteger(hh)) return null
  return { mm, hh, dom, mon, dow }
}

export function builderKindFor(trigger: AutomationTrigger): BuilderTriggerKind {
  if (trigger.type !== 'cron') return trigger.type
  const f = parseSimpleCron(trigger.expr)
  if (!f) return 'cron'
  if (f.mon !== '*') return 'cron'
  const daily = f.dom === '*' && f.dow === '*'
  const weekly = f.dom === '*' && /^[0-6]$/.test(f.dow)
  const monthly = /^([12]?[0-9]|3[01])$/.test(f.dom) && f.dow === '*'
  if (daily) return 'daily'
  if (weekly) return 'weekly'
  if (monthly) return 'monthly'
  return 'cron'
}

function cronTime(expr: string): { hh: number; mm: number } {
  const f = parseSimpleCron(expr)
  return f ? { hh: f.hh, mm: f.mm } : { hh: 9, mm: 0 }
}
export function cronWeekday(expr: string): number {
  const f = parseSimpleCron(expr)
  return f && /^[0-6]$/.test(f.dow) ? Number(f.dow) : 1
}
export function cronMonthDay(expr: string): number {
  const f = parseSimpleCron(expr)
  return f && /^\d+$/.test(f.dom) ? Number(f.dom) : 1
}


export function clockTime(d: Date): string {
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

function timeLabel(hh: number, mm: number): string {
  const d = new Date()
  d.setHours(hh, mm, 0, 0)
  return clockTime(d)
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0])
}

function intervalLabel(everyMinutes: number): string {
  if (everyMinutes % 1440 === 0) {
    const d = everyMinutes / 1440
    return d === 1 ? 'day' : `${d} days`
  }
  if (everyMinutes % 60 === 0) {
    const h = everyMinutes / 60
    return h === 1 ? 'hour' : `${h} hours`
  }
  return everyMinutes === 1 ? 'minute' : `${everyMinutes} minutes`
}

function cronSummary(expr: string): string {
  const f = parseSimpleCron(expr)
  if (!f || f.mon !== '*') return `Cron · ${expr}`
  const t = timeLabel(f.hh, f.mm)
  if (f.dom === '*' && f.dow === '*') return `Daily at ${t}`
  if (f.dom === '*' && /^[0-6]$/.test(f.dow)) {
    const day = WEEKDAYS.find((w) => w.value === Number(f.dow))?.label
    return day ? `${day}s at ${t}` : `Weekly at ${t}`
  }
  if (/^\d+$/.test(f.dom) && f.dow === '*') return `Monthly on the ${ordinal(Number(f.dom))} at ${t}`
  return `Cron · ${expr}`
}

export function triggerSummary(trigger: AutomationTrigger): string {
  const summary = repeatSummary(trigger)
  const ends = 'endsAt' in trigger && trigger.endsAt ? new Date(trigger.endsAt) : null
  return ends && !Number.isNaN(ends.getTime())
    ? `${summary} until ${ends.toLocaleDateString([], { month: 'short', day: 'numeric' })}`
    : summary
}

function repeatSummary(trigger: AutomationTrigger): string {
  switch (trigger.type) {
    case 'manual':
      return 'Manual'
    case 'once': {
      const d = new Date(trigger.runAt)
      return Number.isNaN(d.getTime())
        ? 'Once'
        : `Once on ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${clockTime(d)}`
    }
    case 'interval':
      return `Every ${intervalLabel(trigger.everyMinutes)}`
    case 'cron':
      return cronSummary(trigger.expr)
  }
}

function dayOffset(d: Date, nowMs: number): number {
  const now = new Date(nowMs)
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((startOfDay - startOfToday) / 86_400_000)
}

export function absoluteTime(iso: string | undefined, nowMs = Date.now()): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const time = clockTime(d)
  const dayDiff = dayOffset(d, nowMs)
  if (dayDiff === 0) return `Today at ${time}`
  if (dayDiff === 1) return `Tomorrow at ${time}`
  if (dayDiff === -1) return `Yesterday at ${time}`
  if (dayDiff > 1 && dayDiff < 7) return `${d.toLocaleDateString([], { weekday: 'long' })} at ${time}`
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${time}`
}

export function dayLabel(iso: string | undefined, nowMs = Date.now()): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const dayDiff = dayOffset(d, nowMs)
  if (dayDiff === 0) return 'Today'
  if (dayDiff === 1) return 'Tomorrow'
  if (dayDiff === -1) return 'Yesterday'
  if (dayDiff < 0 && dayDiff > -7) return d.toLocaleDateString([], { weekday: 'long' })
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function countdown(iso: string | undefined, nowMs = Date.now()): string {
  if (!iso) return ''
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ''
  const mins = Math.floor((t - nowMs) / 60_000)
  if (mins < 0) return ''
  if (mins < 1) return 'under a minute'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return mins % 60 ? `${hours}h ${mins % 60}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`
}

export function runDate(iso: string | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function runDurationMs(run: { startedAt: string; finishedAt?: string }): number | null {
  if (!run.finishedAt) return null
  const ms = new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()
  return Number.isFinite(ms) && ms >= 0 ? ms : null
}

export function runDuration(run: { startedAt: string; finishedAt?: string }): string {
  const ms = runDurationMs(run)
  if (ms === null) return ''
  const secs = Math.round(ms / 1000)
  if (secs < 60) return `${secs}s`
  const mins = Math.round(secs / 60)
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  const rem = mins % 60
  return rem ? `${hrs}h ${rem}m` : `${hrs}h`
}

export function relativeTime(iso: string | undefined, nowMs = Date.now()): string {
  if (!iso) return ''
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ''
  const diff = t - nowMs
  const future = diff > 0
  const mins = Math.round(Math.abs(diff) / 60000)
  let body: string
  if (mins < 1) body = 'less than a minute'
  else if (mins < 60) body = `${mins} min`
  else if (mins < 1440) body = `${Math.round(mins / 60)} hr`
  else body = `${Math.round(mins / 1440)} day${Math.round(mins / 1440) === 1 ? '' : 's'}`
  return future ? `in ${body}` : `${body} ago`
}

export function toLocalInputValue(iso: string | undefined): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 60 * 60 * 1000)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function cronHHMM(expr: string): string {
  const { hh, mm } = cronTime(expr)
  return `${pad(hh)}:${pad(mm)}`
}

export interface IntervalParts {
  value: number
  unit: 'minutes' | 'hours' | 'days'
}

export function intervalParts(everyMinutes: number): IntervalParts {
  if (everyMinutes % 1440 === 0) return { value: everyMinutes / 1440, unit: 'days' }
  if (everyMinutes % 60 === 0) return { value: everyMinutes / 60, unit: 'hours' }
  return { value: everyMinutes, unit: 'minutes' }
}

export const INTERVAL_UNIT_MINUTES = {
  minutes: 1,
  hours: 60,
  days: 1440,
} satisfies Record<IntervalParts['unit'], number>

export type HealthBar = {
  id: string
  heightPct: number
  tone: RunStatusMeta['tone']
  latest: boolean
  startedLabel: string
  durationLabel: string
  statusLabel: string
}

export type SuccessRateTone = 'good' | 'mixed' | 'poor'

export interface RunHealth {
  bars: HealthBar[]
  clean: number
  total: number
  successRate: number
  rateTone: SuccessRateTone
}

const CLEAN_STATUSES: AutomationRunStatus[] = ['succeeded', 'skipped']

export function successRateTone(rate: number): SuccessRateTone {
  if (rate >= 90) return 'good'
  if (rate >= 66) return 'mixed'
  return 'poor'
}

export function runHealth(runs: readonly AutomationRunPoint[], nowMs = Date.now()): RunHealth {
  const recent = runs.slice(0, RUN_GRAPH_WINDOW).reverse()
  const longest = recent.reduce((max, r) => Math.max(max, runDurationMs(r) ?? 0), 0)
  const clean = recent.filter((r) => CLEAN_STATUSES.includes(r.status)).length
  const successRate = recent.length > 0 ? Math.round((clean / recent.length) * 100) : 0
  return {
    bars: recent.map((r, i) => ({
      id: r.id,
      heightPct: Math.max(18, longest > 0 ? Math.round(((runDurationMs(r) ?? 0) / longest) * 100) : 18),
      tone: RUN_STATUS_META[r.status].tone,
      latest: i === recent.length - 1,
      startedLabel: absoluteTime(r.startedAt, nowMs),
      durationLabel: r.queued ? 'Waiting for delivery' : r.status === 'running' ? 'In progress' : runDuration(r) || '—',
      statusLabel: r.queued ? 'Queued' : RUN_STATUS_META[r.status].label,
    })),
    clean,
    total: recent.length,
    successRate,
    rateTone: successRateTone(successRate),
  }
}

export interface RunStatusMeta {
  label: string
  tone: 'running' | 'success' | 'error' | 'cancelled'
}

export const RUN_STATUS_META = {
  running: { label: 'Running', tone: 'running' },
  succeeded: { label: 'Succeeded', tone: 'success' },
  failed: { label: 'Failed', tone: 'error' },
  skipped: { label: 'Skipped', tone: 'cancelled' },
  cancelled: { label: 'Cancelled', tone: 'cancelled' },
} satisfies Record<AutomationRunStatus, RunStatusMeta>

export function folderLabel(cwd: string): string {
  return hostPathBaseName(cwd) || cwd
}

export function automationRunCwd(run: AutomationRun, automationCwd: string, homePath?: string): string {
  if (run.worktreePath) return run.worktreePath
  if (!run.branch) return automationCwd

  const expandedCwd = automationCwd === '~'
    ? homePath ?? automationCwd
    : /^~[\\/]/.test(automationCwd) && homePath
      ? joinHostPath(homePath, automationCwd.slice(2))
      : automationCwd
  return joinHostPath(joinHostPath(expandedCwd, SOLUS_WORKTREE_DIR), run.branch.replace(/\//g, '-'))
}
