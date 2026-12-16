import { createHash } from 'node:crypto'
import type { AccountInfo, SDKControlGetUsageResponse } from '@anthropic-ai/claude-agent-sdk'
import { personalClaudePlan } from '@solus/contracts/usage-identity'
import type { AgentUsageLimits, UsageWindow } from '@solus/contracts/types'

export type ClaudeUsageWindows = Pick<AgentUsageLimits, 'fiveHour' | 'weekly' | 'fableWeekly'>

export type ClaudeUsageReport = Pick<AgentUsageLimits, 'fiveHour' | 'weekly' | 'fableWeekly' | 'monthly' | 'planType' | 'accountEmail' | 'workspaceKey'>

type ApiUsageWindow = { utilization: number | null; resets_at: string | null } | null | undefined
type ApiRateLimits = NonNullable<SDKControlGetUsageResponse['rate_limits']>
type ApiExtraUsage = ApiRateLimits['extra_usage']

export function claudeUsageWithAccount(report: ClaudeUsageReport, account?: AccountInfo): ClaudeUsageReport {
  if (!account || (account.apiProvider && account.apiProvider !== 'firstParty')) return report
  const planType = report.planType?.trim() || account.subscriptionType?.trim() || null
  const organization = account.organization?.trim().toLowerCase()
  const workspaceKey = organization && !personalClaudePlan(planType) &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(organization)
    ? createHash('sha256').update(organization).digest('hex')
    : undefined
  return { ...report, planType, accountEmail: account.email?.trim() || null, workspaceKey }
}

export function claudeUsageFromApi(response: SDKControlGetUsageResponse): ClaudeUsageReport | null {
  if (!response.rate_limits_available || !response.rate_limits) return null
  const fiveHour = apiUsageWindow(response.rate_limits.five_hour)
  const weekly = apiUsageWindow(response.rate_limits.seven_day)
  const planType = response.subscription_type ?? null
  if (fiveHour || weekly) return { fiveHour, weekly, fableWeekly: fableWindow(response.rate_limits.model_scoped), planType }
  const monthly = spendCapWindow(response.rate_limits.extra_usage)
  return monthly && { fiveHour: null, weekly: null, monthly, planType }
}

function spendCapWindow(extraUsage: ApiExtraUsage): UsageWindow | null {
  const limit = extraUsage?.monthly_limit
  if (!extraUsage || typeof limit !== 'number' || limit <= 0) return null
  const { utilization, used_credits: used } = extraUsage
  const usedPercent = typeof utilization === 'number' ? utilization : typeof used === 'number' ? (used / limit) * 100 : null
  return usedPercent === null ? null : { usedPercent, resetsAt: null, resetsLabel: null }
}

function fableWindow(modelScoped: ApiRateLimits['model_scoped']): UsageWindow | null {
  const bucket = modelScoped?.find((entry) => entry.display_name.trim().toLowerCase() === 'fable')
  return apiUsageWindow(bucket)
}

function apiUsageWindow(window: ApiUsageWindow): UsageWindow | null {
  if (!window || typeof window.utilization !== 'number') return null
  const resetsAt = window.resets_at ? Date.parse(window.resets_at) : NaN
  return {
    usedPercent: window.utilization,
    resetsAt: Number.isFinite(resetsAt) ? resetsAt : null,
    resetsLabel: null,
  }
}




const SESSION_LINE = /^Current session: (\d+)% used(?: · resets (.+))?$/m
const WEEKLY_LINE = /^Current week \(all models\): (\d+)% used · resets (.+)$/m
const FABLE_WEEKLY_LINE = /^Current week \(Fable\): (\d+)% used(?: · resets (.+))?$/m

export function parseClaudeUsageReport(report: string): ClaudeUsageWindows | null {
  const fiveHour = usageWindow(report.match(SESSION_LINE))
  const weekly = usageWindow(report.match(WEEKLY_LINE))
  if (!fiveHour && !weekly) return null
  return { fiveHour, weekly, fableWeekly: usageWindow(report.match(FABLE_WEEKLY_LINE)) }
}

function usageWindow(match: RegExpMatchArray | null): UsageWindow | null {
  if (!match) return null
  return {
    usedPercent: Number(match[1]),
    resetsAt: null,
    resetsLabel: match[2]?.trim() ?? null,
  }
}
