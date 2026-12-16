import {
  FIVE_HOUR_WINDOW_MINS,
  WEEKLY_WINDOW_MINS,
  type AgentId,
  type AgentUsageLimits,
  type UsageWindow,
  type UsageWindowUpdate,
} from '@solus/contracts/types'
import { createLogger } from '../logger'

const log = createLogger('main', 'usage-store')

export class UsageLimitsStore {
  private byAgent = new Map<AgentId, AgentUsageLimits>()

  snapshot(): AgentUsageLimits[] {
    return [...this.byAgent.values()]
  }

  get(agentId: AgentId): AgentUsageLimits | undefined {
    return this.byAgent.get(agentId)
  }

  clear(agentId: AgentId): void {
    this.byAgent.delete(agentId)
  }

  isSpent(agentId: AgentId): boolean {
    const limits = this.byAgent.get(agentId)
    return [limits?.fiveHour, limits?.weekly].some(window => (window?.usedPercent ?? 0) >= 100)
  }

  spentUntil(agentId: AgentId, now = Date.now()): { resetsAt: number | null } | null {
    const limits = this.byAgent.get(agentId)
    const spent = [limits?.fiveHour, limits?.weekly]
      .filter((window): window is UsageWindow => !!window && window.usedPercent >= 100 && !(window.resetsAt !== null && window.resetsAt <= now))
    if (spent.length === 0) return null
    const resets = spent.flatMap((window) => (window.resetsAt === null ? [] : [Math.ceil(window.resetsAt / 1000)]))
    return { resetsAt: resets.length > 0 ? Math.max(...resets) : null }
  }

  apply(limits: AgentUsageLimits): void {
    this.byAgent.set(limits.provider, limits)
  }

  applyWindows(agentId: AgentId, windows: UsageWindowUpdate[], now = Date.now()): void {
    if (!windows.some((window) => Number.isFinite(window.usedPercent) &&
      (window.windowDurationMins === FIVE_HOUR_WINDOW_MINS || window.windowDurationMins === WEEKLY_WINDOW_MINS))) return
    const current = this.byAgent.get(agentId)
    const next: AgentUsageLimits = current
      ? { ...current, fetchedAt: now, stale: false }
      : { provider: agentId, fiveHour: null, weekly: null, planType: null, fetchedAt: now, stale: false }
    if (next.usageMode === 'signed_out') next.usageMode = 'subscription'

    for (const update of windows) {
      if (update.windowDurationMins === FIVE_HOUR_WINDOW_MINS) next.fiveHour = mergeWindow(next.fiveHour, update)
      else if (update.windowDurationMins === WEEKLY_WINDOW_MINS) next.weekly = mergeWindow(next.weekly, update)
    }
    this.byAgent.set(agentId, next)
  }

  markStale(agentId: AgentId, reason: string): void {
    log.warn('usage_refresh_failed', { agentId, reason })
    const cached = this.byAgent.get(agentId)
    if (cached) {
      this.byAgent.set(agentId, { ...cached, stale: true })
      return
    }
    this.byAgent.set(agentId, { provider: agentId, fiveHour: null, weekly: null, planType: null, fetchedAt: 0, stale: true })
  }

  resetsAtFor(agentId: AgentId, windowDurationMins: number | undefined, now = Date.now()): number | null {
    const limits = this.byAgent.get(agentId)
    if (!limits) return null

    let window: UsageWindow | null
    if (windowDurationMins === FIVE_HOUR_WINDOW_MINS) window = limits.fiveHour
    else if (windowDurationMins === WEEKLY_WINDOW_MINS) window = limits.weekly
    else if (windowDurationMins !== undefined) window = null
    else {
      const reported = [limits.fiveHour, limits.weekly].filter((entry) => entry !== null)
      window = reported.length === 1 ? reported[0] : null
    }

    if (!window?.resetsAt || window.resetsAt <= now) return null
    return Math.ceil(window.resetsAt / 1000)
  }
}

function mergeWindow(current: UsageWindow | null, update: UsageWindowUpdate): UsageWindow | null {
  if (update.usedPercent === null || !Number.isFinite(update.usedPercent)) return current
  return {
    usedPercent: update.usedPercent,
    resetsAt: update.resetsAt ?? current?.resetsAt ?? null,
    resetsLabel: current?.resetsLabel ?? null,
  }
}
