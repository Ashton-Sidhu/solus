import type { AgentUsageLimits } from '@solus/contracts/types'
import { usageQuotaScope } from '@solus/contracts/usage-identity'
import type { UsageAccountEntry, UsageStateFilter, UsageWindowView } from './usage-limits'
import { formatCheckedAt } from './usage-time'

export interface UsageBalance {
  readonly label: string | null
  readonly windows: readonly UsageWindowView[]
  readonly status: 'available' | 'blocked' | 'stale' | 'unknown'
  readonly summary: string
  readonly excludeFromPool?: boolean
}

const BLOCK_REASON = {
  workspace_credits: 'Workspace credits depleted',
  workspace_limit: 'Workspace limit reached',
  spend_limit: 'Spending limit reached',
  rate_limit: 'Rate limit reached',
}

function loginEmail(email: string | null | undefined): string | null {
  const normalized = email?.trim().toLowerCase()
  return normalized && /^[^\s@*•…]+@[^\s@*•…]+$/.test(normalized) && !normalized.includes('..') ? normalized : null
}

export function usageAccountKey(snapshot: AgentUsageLimits, hostId: string, index: number): string {
  const email = loginEmail(snapshot.accountEmail)
  const scope = usageQuotaScope(snapshot)
  if (email && scope && !snapshot.unavailableReason && snapshot.usageMode !== 'signed_out' && snapshot.usageMode !== 'api') {
    return JSON.stringify([snapshot.provider, 'email', email, scope])
  }
  return JSON.stringify([snapshot.provider, 'instance', hostId, snapshot.instanceId || index, scope, email])
}

export interface UsageAccountGroup {
  readonly key: string
  readonly scopes: UsageAccountEntry[]
}

export function usageAccountGroups(accounts: readonly UsageAccountEntry[]): UsageAccountGroup[] {
  const groups = new Map<string, UsageAccountGroup>()
  for (const account of accounts) {
    if (account.status !== 'subscription') continue
    const email = loginEmail(account.email)
    const key = email ? JSON.stringify([account.provider, email]) : account.key
    const group = groups.get(key)
    if (group) group.scopes.push(account)
    else groups.set(key, { key, scopes: [account] })
  }
  return [...groups.values()]
}

export function safeUsageLabel(label: string): string {
  return label.replace(/[^\s@]+@[^\s@]+/g, '••••••@••••••')
}

export function usageAccountName(account: UsageAccountEntry, grouped = false): string {
  const name = !grouped && account.displayName !== account.providerLabel ? account.displayName : ''
  const email = account.email
  const [local, domain] = email?.split('@') ?? []
  const masked = local && domain ? local[0] + '•••@' + domain[0] + '•••' : ''
  return [name, masked].filter(Boolean).join(' · ') || account.providerLabel
}

export function knownUsageScope(account: UsageAccountEntry): 'Personal' | 'Workspace' | null {
  if (!account.quotaScope) return null
  if (account.quotaScope === 'personal') return 'Personal'
  if (account.provider === 'claude-code' && !/^(team|enterprise)$/i.test(account.planType?.trim() ?? '')) return null
  return 'Workspace'
}

export function usageScopeName(account: UsageAccountEntry): string {
  const name = account.displayName !== account.providerLabel ? account.displayName : null
  const scope = knownUsageScope(account) ?? 'Quota scope unknown'
  return name ? scope + ' · ' + name : scope
}

export function usageSource(account: UsageAccountEntry): string {
  const others = account.hosts.filter((host) => host.serverId !== account.source.serverId)
  return ['From ' + account.source.label, others.length ? 'also on ' + others.map((host) => host.label).join(', ') : null]
    .filter(Boolean).join(' · ')
}

export function usageReset(window: UsageWindowView): string {
  const time = formatCheckedAt(window.resetsAt ?? 0) ?? (window.resetsLabel && safeUsageLabel(window.resetsLabel))
  return time ? 'Reset ' + time : 'Reset unknown'
}

function usageBlock(
  snapshot: AgentUsageLimits,
  checks: readonly UsageWindowView[],
): Pick<UsageBalance, 'status' | 'summary' | 'excludeFromPool'> | null {
  const empty = checks.filter((window) => window.remainingPercent === 0)
  const spendEmpty = empty.some((window) => window.id === 'spendLimit')
  const reason = snapshot.blockedBy
  const explicit = reason && !(reason === 'rate_limit' && empty.length) && !(reason === 'spend_limit' && spendEmpty)
  if (!explicit && !empty.length) return null

  const reasons = empty.map((window) => window.label + ' limit')
  const resets = empty.map((window) => window.resetsAt)
  if (explicit) {
    reasons.push(BLOCK_REASON[reason])
    resets.push(reason === 'spend_limit' ? snapshot.spendLimit?.resetsAt ?? null : null)
  }
  const until = resets.includes(null) ? null : formatCheckedAt(Math.max(...resets.map((time) => time ?? 0)))
  const summary = 'Blocked · ' + reasons.join(' + ') + (until ? ' until ' + until : ' · Reset unknown')
  return { status: 'blocked', summary, excludeFromPool: !!explicit || spendEmpty }
}

export function usageBalances(
  snapshot: AgentUsageLimits,
  windows: readonly UsageWindowView[],
  stale: boolean,
  now: number,
): UsageBalance[] {
  const groups = new Map<string, UsageWindowView[]>()
  for (const window of windows) {
    const key = window.groupId ?? (window.id === 'fableWeekly' ? 'fable' : '')
    const group = groups.get(key)
    if (group) group.push(window)
    else groups.set(key, [window])
  }
  if (!groups.size && snapshot.blockedBy) groups.set('', [])
  const general = groups.get('') ?? []
  const balances: UsageBalance[] = []
  for (const members of groups.values()) {
    const fable = members[0]?.id === 'fableWeekly'
    const checks = fable ? [...general, ...members] : members
    const label = fable ? 'Fable' : members[0]?.groupLabel ?? null
    const group = { label, windows: members }
    if (stale || checks.some((window) => window.resetsAt !== null && window.resetsAt <= Math.max(now, snapshot.fetchedAt))) {
      const checked = formatCheckedAt(snapshot.fetchedAt)
      balances.push({ ...group, status: 'stale', summary: checked ? 'Last reported ' + checked : 'Refresh needed' })
      continue
    }
    const blocked = usageBlock(snapshot, checks)
    if (blocked) {
      balances.push({ ...group, ...blocked })
    } else if (fable && !general.length) {
      balances.push({ ...group, status: 'unknown', summary: 'Availability unknown' })
    } else {
      balances.push({ ...group, status: 'available', summary: 'Available' })
    }
  }
  return balances
}

export function checkUsageCoverage(accounts: readonly UsageAccountEntry[]): readonly UsageAccountEntry[] {
  const expected = new Set<string>()
  for (const account of accounts) {
    if (account.stale || account.status !== 'subscription') continue
    for (const window of account.windows) {
      if (window.id === 'fiveHour' || window.id === 'weekly') expected.add(window.id)
    }
  }
  if (expected.size < 2) return accounts
  return accounts.map((account) => {
    const general = account.balances.find((balance) => !balance.label)
    if (!general || general.status !== 'available' || general.windows.some((window) => window.kind === 'monthly' && window.id !== 'spendLimit')) return account
    const missing = [...expected].find((id) => !general.windows.some((window) => window.id === id))
    if (!missing) return account
    const summary = missing === 'weekly' ? 'Weekly limit unknown' : 'Session limit unknown'
    return {
      ...account,
      balances: account.balances.map((balance) => balance.status === 'available'
        ? { ...balance, status: 'unknown', summary } : balance),
    }
  })
}

export function accountMatchesState(account: UsageAccountEntry, state: UsageStateFilter): boolean {
  if (state === 'all') return true
  if (state === 'signed_out') return account.status === 'signed_out'
  if (account.status !== 'subscription') return state === 'issues' && account.status !== 'api' && account.status !== 'reading'
  return account.balances.some((balance) => {
    if (state === 'blocked') return balance.status === 'blocked'
    const ahead = balance.status === 'available' && balance.windows.some((window) => window.pace === 'ahead')
    if (state === 'ahead') return ahead
    return balance.status !== 'available' || ahead || balance.windows.some((window) => window.tone !== 'ok')
  })
}
