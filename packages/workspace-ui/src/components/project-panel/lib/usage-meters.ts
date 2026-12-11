import type { AgentMetadata, AgentUsageLimits, AgentUsageModelGroup, UsageWindow } from '@solus/contracts/types'
import { DAY, HOUR, MINUTE } from '../../../lib/duration'

export interface UsageMeter {
  key: 'fiveHour' | 'weekly' | 'fableWeekly' | 'monthly'
  label: string
  remainingPercent: number
  tone: 'ok' | 'low' | 'spent'
  resetPhrase: string | null
}

export interface ProviderUsage {
  provider: string
  label: string
  stale: boolean
  meters: UsageMeter[]
  groups?: { visible: UsageMeterGroup[]; claudeAndGpt: UsageMeterGroup | null; checkedAt: string | null }
}

interface UsageMeterGroup {
  id: string
  label: string
  meters: UsageMeter[]
}

export function signInCommand(provider: string): string | null {
  return provider === 'codex' ? 'codex login' : null
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const CLAUDE_DATE_LABEL = /^([A-Za-z]{3})\w* (\d{1,2}),? (?:at )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?:\s+\(([^)]+)\))?/i
const CLAUDE_WEEKDAY_LABEL = /^([A-Za-z]{3})\w* at (\d{1,2})(?::(\d{2}))?\s*(am|pm)(?:\s+\(([^)]+)\))?$/i

export function parseResetLabel(label: string, now: number): number | null {
  const dateMatch = label.match(CLAUDE_DATE_LABEL)
  if (dateMatch) return parseDateReset(dateMatch, now)

  const weekdayMatch = label.match(CLAUDE_WEEKDAY_LABEL)
  if (!weekdayMatch) return null
  const weekday = WEEKDAYS.indexOf(weekdayMatch[1].slice(0, 3).toLowerCase())
  if (weekday < 0) return null
  const hours = clockHours(weekdayMatch[2], weekdayMatch[4])
  const minutes = Number(weekdayMatch[3] ?? 0)
  const timezone = weekdayMatch[5]?.toLowerCase()
  if (timezone && timezone !== 'utc') return null

  const current = new Date(now)
  const currentWeekday = timezone === 'utc' ? current.getUTCDay() : current.getDay()
  const daysAhead = (weekday - currentWeekday + 7) % 7
  let reset = timezone === 'utc'
    ? Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate() + daysAhead, hours, minutes)
    : new Date(current.getFullYear(), current.getMonth(), current.getDate() + daysAhead, hours, minutes, 0, 0).getTime()
  if (reset < now) reset += 7 * DAY
  return reset
}

function parseDateReset(match: RegExpMatchArray, now: number): number | null {
  const month = MONTHS.indexOf(match[1].slice(0, 3).toLowerCase())
  if (month < 0) return null
  const day = Number(match[2])
  const minutes = Number(match[4] ?? 0)
  const hours = clockHours(match[3], match[5])
  const timezone = match[6]?.toLowerCase()
  const current = new Date(now)
  const reset = timezone === 'utc'
    ? new Date(Date.UTC(current.getUTCFullYear(), month, day, hours, minutes, 0, 0))
    : new Date(current.getFullYear(), month, day, hours, minutes, 0, 0)
  if (reset.getTime() < now - 180 * DAY) {
    if (timezone === 'utc') reset.setUTCFullYear(current.getUTCFullYear() + 1)
    else reset.setFullYear(current.getFullYear() + 1)
  }
  return reset.getTime()
}

function clockHours(hour: string, meridiem: string): number {
  let hours = Number(hour) % 12
  if (meridiem.toLowerCase() === 'pm') hours += 12
  return hours
}

export function untilText(remaining: number): string | null {
  if (remaining <= 0) return null
  if (remaining < HOUR) return `${Math.max(1, Math.round(remaining / MINUTE))}m`
  if (remaining < DAY) {
    const hours = Math.floor(remaining / HOUR)
    const minutes = Math.round((remaining % HOUR) / MINUTE)
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`
  }
  const days = Math.floor(remaining / DAY)
  const hours = Math.round((remaining % DAY) / HOUR)
  return hours === 0 ? `${days}d` : `${days}d ${hours}h`
}

function toneFor(remainingPercent: number): UsageMeter['tone'] {
  if (remainingPercent <= 10) return 'spent'
  if (remainingPercent <= 25) return 'low'
  return 'ok'
}

function resetPhrase(window: UsageWindow, now: number): string | null {
  const resetsAt = window.resetsAt ?? (window.resetsLabel ? parseResetLabel(window.resetsLabel, now) : null)
  if (resetsAt !== null) {
    const until = untilText(resetsAt - now)
    return until ? `resets in ${until}` : 'resetting now'
  }
  return window.resetsLabel ? `resets in ${window.resetsLabel}` : null
}

function meter(key: UsageMeter['key'], label: string, window: UsageWindow | null, now: number): UsageMeter | null {
  if (!window) return null
  const remainingPercent = Math.max(0, Math.min(100, 100 - window.usedPercent))
  return { key, label, remainingPercent, tone: toneFor(remainingPercent), resetPhrase: resetPhrase(window, now) }
}

function geminiQuotaGroup(modelId: string | null): string | undefined {
  if (!modelId?.startsWith('gemini-')) return undefined
  if (modelId.includes('-argon')) return 'gemini-argon'
  if (modelId.includes('-carbon')) return 'gemini-carbon'
  return 'gemini'
}

function groupedMeters(groups: AgentUsageModelGroup[], modelId: string | null, now: number, checkedAt: string | null): NonNullable<ProviderUsage['groups']> | null {
  const groupId = geminiQuotaGroup(modelId)
  const rows = groups.map((group) => ({
    id: group.id,
    label: group.label,
    meters: [
      meter('fiveHour', 'Session', group.fiveHour, now),
      meter('weekly', 'Weekly', group.weekly, now),
    ].filter((entry): entry is UsageMeter => entry !== null),
  })).filter((row) => row.meters.length > 0)
  if (rows.length === 0) return null
  const claudeAndGpt = rows.find((row) => row.id === '3p') ?? null
  const selected = rows.find((row) => row.id === groupId)
  const visible = rows.filter((row) => row !== claudeAndGpt && row !== selected)
  if (selected) visible.unshift(selected)
  return { visible, claudeAndGpt, checkedAt }
}

export const QUOTA_PROVIDER_IDS = ['claude-code', 'codex', 'antigravity'] as const

export function usageProviderLabel(agent: Pick<AgentMetadata, 'id' | 'label'>): string {
  return agent.id === 'antigravity' ? 'Antigravity' : agent.label
}

export function usageProviderChoices(agents: readonly AgentMetadata[]): { id: AgentMetadata['id']; label: string }[] {
  return agents
    .filter((agent) => agent.available !== false && QUOTA_PROVIDER_IDS.some((id) => id === agent.id))
    .map((agent) => ({ id: agent.id, label: usageProviderLabel(agent) }))
}

export function usageByProvider(snapshots: readonly AgentUsageLimits[]) {
  const ordered = [...snapshots].sort((left, right) => {
    const leftPrimary = !left.instanceId || left.instanceId === left.provider ? 1 : 0
    const rightPrimary = !right.instanceId || right.instanceId === right.provider ? 1 : 0
    return leftPrimary - rightPrimary
  })
  return Object.fromEntries(ordered.map((snapshot) => [snapshot.provider, snapshot]))
}

export function providerUsage(
  agents: AgentMetadata[],
  usage: Record<string, AgentUsageLimits>,
  now: number,
  antigravityModelId: string | null = null,
  disconnected = false,
  hiddenProviders: readonly string[] = [],
): ProviderUsage[] {
  const rows: ProviderUsage[] = []
  for (const agent of agents) {
    if (agent.available === false || hiddenProviders.includes(agent.id)) continue
    const limits = usage[agent.id]
    if (!limits || limits.usageMode === 'api' || limits.usageMode === 'signed_out') continue
    const label = usageProviderLabel(agent)
    if (limits.modelGroups?.length) {
      const stale = limits.stale || disconnected
      const checkedAt = stale && limits.fetchedAt > 0 ? new Date(limits.fetchedAt).toLocaleString() : null
      const groups = groupedMeters(limits.modelGroups, antigravityModelId, now, checkedAt)
      if (groups) {
        rows.push({ provider: agent.id, label, stale, meters: [], groups })
        continue
      }
    }
    const meters = [
      meter('fiveHour', 'Session', limits.fiveHour, now),
      meter('weekly', 'Weekly', limits.weekly, now),
      meter('fableWeekly', 'Fable weekly', limits.fableWeekly ?? null, now),
      meter('monthly', 'Monthly', limits.monthly ?? null, now),
    ].filter((entry): entry is UsageMeter => entry !== null)
    if (meters.length > 0) rows.push({ provider: agent.id, label, stale: limits.stale, meters })
  }
  return rows
}
