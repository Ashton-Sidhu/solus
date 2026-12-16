import {
  FIVE_HOUR_WINDOW_MINS,
  WEEKLY_WINDOW_MINS,
  type AgentId,
  type AgentUsageLimits,
  type AgentUsageUnavailableReason,
  type UsageWindow,
} from '@solus/contracts/types'

import { usageQuotaScope } from '@solus/contracts/usage-identity'
import { accountMatchesState, checkUsageCoverage, knownUsageScope, safeUsageLabel, usageAccountGroups, usageAccountKey, usageBalances, type UsageBalance } from './usage-balances'
import { formatResetCountdown, parseUsageResetLabel } from './usage-time'

export * from './usage-time'

const MINUTE = 60_000

export type UsageDisplayMode = 'remaining' | 'used'
export type UsagePace = 'ahead' | 'on' | 'under'
export type UsageTone = 'ok' | 'low' | 'spent'
export type UsageWindowKind = 'session' | 'weekly' | 'monthly'
export type UsageStateFilter = 'all' | 'issues' | 'ahead' | 'blocked' | 'signed_out'

export interface UsageFilterCriteria {
  readonly providers?: ReadonlySet<AgentId>
  readonly state?: UsageStateFilter
}

export interface UsageModelGroupSection {
  readonly groupId: string | null
  readonly groupLabel: string | null
  readonly windows: readonly UsagePoolWindow[]
}

export interface UsagePooledChartSegment {
  readonly key: string
  readonly index: number
  readonly member: UsagePoolMember
  readonly start: number
  readonly end: number
  readonly width: number
  readonly fillEnd: number
  readonly refillStart: number
  readonly refillEnd: number
  readonly paceX: number | null
  readonly restoresPoolPercent: number
}

export interface HostUsageInput {
  readonly serverId: string
  readonly label: string
  readonly connected: boolean
  readonly state: 'loading' | 'ready' | 'error'
  readonly error?: string
  readonly snapshots: readonly AgentUsageLimits[]
  readonly availableProviders?: readonly AgentId[]
}

export interface UsageWindowView {
  readonly id: string
  readonly kind: UsageWindowKind
  readonly label: string
  readonly groupId?: string
  readonly groupLabel?: string
  readonly usedPercent: number
  readonly remainingPercent: number
  readonly tone: UsageTone
  readonly resetsAt: number | null
  readonly resetsLabel: string | null
  readonly resetCountdown: string | null
  readonly resetCompact: string | null
  readonly paceRemainingPercent: number | null
  readonly paceUsedPercent: number | null
  readonly pace: UsagePace | null
  readonly suppressedByWeekly: boolean
  readonly refillPercent: number
}

export interface UsageAccountHost {
  readonly serverId: string
  readonly label: string
}

export type UsageAccountStatus = 'subscription' | 'api' | 'signed_out' | 'unavailable' | 'unsupported' | 'reading'

export interface UsageAccountEntry {
  readonly key: string
  readonly provider: AgentId
  readonly providerLabel: string
  readonly instanceId: string
  readonly displayName: string
  readonly email: string | null
  readonly planType: string | null
  readonly quotaScope?: string | null
  readonly source: UsageAccountHost
  readonly balances: readonly UsageBalance[]
  readonly hosts: readonly UsageAccountHost[]
  readonly windows: readonly UsageWindowView[]
  readonly status: UsageAccountStatus
  readonly unavailableReason: AgentUsageUnavailableReason | null
  readonly stale: boolean
  readonly fetchedAt: number
}

export interface UsagePoolMember {
  readonly account: UsageAccountEntry
  readonly window: UsageWindowView
  readonly weight: number
}

export interface UsageNextRefill {
  readonly at: number
  readonly restoresPercent: number
  readonly countdown: string
  readonly accountKey: string
}

export interface UsagePoolWindow {
  readonly id: string
  readonly kind: UsageWindowKind
  readonly label: string
  readonly groupId?: string
  readonly groupLabel?: string
  readonly remainingPercent: number
  readonly usedPercent: number
  readonly tone: UsageTone
  readonly pace: UsagePace | null
  readonly paceRemainingPercent: number | null
  readonly paceUsedPercent: number | null
  readonly members: readonly UsagePoolMember[]
  readonly nextRefill: UsageNextRefill | null
}

export interface UsageProviderGroup {
  readonly provider: AgentId
  readonly label: string
  readonly accounts: readonly UsageAccountEntry[]
  readonly windows: readonly UsagePoolWindow[]
  readonly nonMeteredAccounts: readonly UsageAccountEntry[]
  readonly reading: boolean
}

export type UsageReadingLayout = 'model-groups' | 'windows'

export interface UsageFailedHost {
  readonly serverId: string
  readonly label: string
  readonly message: string
}

export interface UsageOverview {
  readonly checkedAt: number
  readonly providers: readonly UsageProviderGroup[]
  readonly loadingHosts: readonly string[]
  readonly failedHosts: readonly UsageFailedHost[]
  readonly unreachableHosts: readonly string[]
  readonly staleHosts: readonly string[]
}

const PROVIDER_ORDER: readonly string[] = ['claude-code', 'codex', 'antigravity']

const UNSUPPORTED_USAGE_PROVIDERS: ReadonlySet<AgentId> = new Set(['antigravity'])

export function usageProviderLabel(provider: AgentId): string {
  switch (provider) {
    case 'claude-code': return 'Claude Code'
    case 'codex': return 'Codex'
    case 'antigravity': return 'Google Antigravity'
    default: return provider
  }
}

export function usageUnsupportedMessage(account: Pick<UsageAccountEntry, 'provider' | 'unavailableReason'>): string {
  switch (account.unavailableReason) {
    case 'update_cli': return 'Update the Antigravity CLI to 1.5.22 or later to see usage limits.'
    case 'sign_in_again': return 'Sign in to Antigravity again under Providers to see usage limits.'
    case 'separate_user': return 'Solus cannot read usage limits for a seat that runs as its own user on this machine. Check Antigravity to view your quota.'
  }
  if (account.provider === 'antigravity') {
    return 'Usage limits are unavailable for this machine or seat. Check Antigravity to view your quota.'
  }
  return 'Usage limits are unavailable in Solus.'
}

export function unsupportedAccountOf(group: UsageProviderGroup): UsageAccountEntry | null {
  return group.nonMeteredAccounts.find((account) => account.status === 'unsupported') ?? null
}

export function hasUsageSectionContent(group: UsageProviderGroup): boolean {
  return group.accounts.some((account) => account.status === 'subscription') || group.reading || unsupportedAccountOf(group) !== null
}

export function awaitsUsageData(group: UsageProviderGroup): boolean {
  return group.reading && !group.accounts.some((account) => account.status === 'subscription')
}

export function usageReadingLayout(provider: AgentId): UsageReadingLayout {
  return provider === 'antigravity' ? 'model-groups' : 'windows'
}

export function usageReadingHosts(overview: UsageOverview): string[] {
  const labels = new Set(overview.loadingHosts)
  for (const group of overview.providers) {
    for (const account of group.accounts) {
      if (account.status !== 'reading') continue
      for (const host of account.hosts) labels.add(host.label)
    }
  }
  return [...labels]
}

export function toneForRemaining(remainingPercent: number): UsageTone {
  if (remainingPercent <= 10) return 'spent'
  if (remainingPercent <= 30) return 'low'
  return 'ok'
}

export function paceLabel(pace: UsagePace): string {
  switch (pace) {
    case 'ahead': return 'Ahead of pace'
    case 'on': return 'On pace'
    case 'under': return 'Under pace'
  }
}

export function maskEmail(email: string): string {
  return email.includes('@') ? '••••••@••••••' : email
}

export function emailInitials(email: string): string {
  const [local = '', domain = ''] = email.split('@')
  return `${local[0] ?? ''}${domain[0] ?? ''}`.toUpperCase() || '?'
}

export function accountHue(seed: string): number {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0
  }
  return Math.abs(hash) % 360
}

export interface FormattedUsagePercent {
  readonly value: number
  readonly formatted: string
  readonly suffix: string
  readonly barPercent: number
}

export function formatUsagePercent(
  remainingPercent: number,
  usedPercent: number,
  mode: UsageDisplayMode,
): FormattedUsagePercent {
  if (mode === 'used') {
    const rounded = Math.round(usedPercent)
    const formatted = usedPercent > 99 && usedPercent < 100 ? '>99' : String(rounded)
    return { value: rounded, formatted, suffix: '% used', barPercent: clampPercent(usedPercent) }
  }
  const rounded = Math.round(remainingPercent)
  const formatted = remainingPercent > 0 && remainingPercent < 1 ? '<1' : String(rounded)
  return { value: rounded, formatted, suffix: '% left', barPercent: clampPercent(remainingPercent) }
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, value))
}

function elapsedShare(resetsAt: number | null, windowDurationMins: number | null, now: number): number | null {
  if (resetsAt === null || windowDurationMins === null || windowDurationMins <= 0) return null
  const length = windowDurationMins * MINUTE
  const remaining = resetsAt - now
  if (remaining > length || remaining <= 0) return null
  return Math.max(0, Math.min(1, (length - remaining) / length))
}

function paceFromShares(usedPercent: number, elapsed: number): UsagePace {
  const gap = usedPercent - elapsed * 100
  if (gap > 5) return 'ahead'
  if (gap < -5) return 'under'
  return 'on'
}

function resolveWindowReset(window: UsageWindow, now: number): number | null {
  if (window.resetsAt !== null && Number.isFinite(window.resetsAt)) return window.resetsAt
  if (window.resetsLabel) return parseUsageResetLabel(window.resetsLabel, now)
  return null
}

function durationForKind(kind: UsageWindowKind): number | null {
  if (kind === 'session') return FIVE_HOUR_WINDOW_MINS
  if (kind === 'weekly') return WEEKLY_WINDOW_MINS
  return null
}

interface SuppressedSessionResult {
  usedPercent: number
  resetsAt: number | null
  resetsLabel: string | null
  refillPercent: number
}

function suppressSessionByWeekly(
  usedPercent: number,
  sessionReset: number | null,
  spentWeekly: UsageWindow,
  fetchedAt: number,
  now: number,
): SuppressedSessionResult {
  const weeklyReset = resolveWindowReset(spentWeekly, now)
  const cutoff = Math.max(now, fetchedAt)
  if (weeklyReset !== null && sessionReset !== null && weeklyReset > cutoff && sessionReset > cutoff) {
    if (sessionReset <= weeklyReset) {
      return { usedPercent: 100, resetsAt: weeklyReset, resetsLabel: spentWeekly.resetsLabel, refillPercent: 100 }
    }
    if (usedPercent >= 100) {
      return { usedPercent: 100, resetsAt: sessionReset, resetsLabel: null, refillPercent: 100 }
    }
    return {
      usedPercent: 100,
      resetsAt: weeklyReset,
      resetsLabel: spentWeekly.resetsLabel,
      refillPercent: clampPercent(100 - usedPercent),
    }
  }
  if (weeklyReset !== null && weeklyReset > cutoff) {
    return { usedPercent: 100, resetsAt: weeklyReset, resetsLabel: spentWeekly.resetsLabel, refillPercent: 100 }
  }
  return { usedPercent: 100, resetsAt: null, resetsLabel: null, refillPercent: 0 }
}

function buildWindowView(
  id: string,
  kind: UsageWindowKind,
  label: string,
  window: UsageWindow,
  now: number,
  options?: {
    groupId?: string
    groupLabel?: string
    spentWeekly?: UsageWindow | null
    fetchedAt?: number
  },
): UsageWindowView {
  let usedPercent = clampPercent(window.usedPercent)
  let resetsAt = resolveWindowReset(window, options?.fetchedAt || now)
  let resetsLabel = window.resetsLabel
  let durationMins = durationForKind(kind)
  let suppressedByWeekly = false
  let refillPercent = usedPercent

  if (kind === 'session' && options?.spentWeekly && clampPercent(options.spentWeekly.usedPercent) >= 100) {
    const suppressed = suppressSessionByWeekly(usedPercent, resetsAt, options.spentWeekly, options.fetchedAt ?? 0, now)
    usedPercent = suppressed.usedPercent
    resetsAt = suppressed.resetsAt
    resetsLabel = suppressed.resetsLabel
    refillPercent = suppressed.refillPercent
    suppressedByWeekly = true
    durationMins = null
  }

  const remainingPercent = clampPercent(100 - usedPercent)
  const countdown = formatResetCountdown(resetsAt, resetsLabel, now)
  const elapsed = elapsedShare(resetsAt, durationMins, now)
  const paceRemainingPercent = elapsed === null ? null : Math.round((1 - elapsed) * 100)
  const paceUsedPercent = elapsed === null ? null : Math.round(elapsed * 100)
  const pace = elapsed === null ? null : paceFromShares(usedPercent, elapsed)

  const base: UsageWindowView = {
    id,
    kind,
    label,
    usedPercent,
    remainingPercent,
    tone: toneForRemaining(remainingPercent),
    resetsAt,
    resetsLabel,
    resetCountdown: countdown?.full ?? null,
    resetCompact: countdown?.compact ?? null,
    paceRemainingPercent,
    paceUsedPercent,
    pace,
    suppressedByWeekly,
    refillPercent,
  }
  if (options?.groupId) {
    return { ...base, groupId: options.groupId, groupLabel: options.groupLabel }
  }
  return base
}

function buildAccountWindows(snapshot: AgentUsageLimits, now: number): UsageWindowView[] {
  const windows: UsageWindowView[] = []
  function add(id: string, kind: UsageWindowKind, label: string, window?: UsageWindow | null, group?: { id: string; label: string }): void {
    if (!window || !Number.isFinite(window.usedPercent) || window.usedPercent < 0) return
    windows.push(buildWindowView(group ? group.id + ':' + id : id, kind, label, window, now, {
      groupId: group?.id,
      groupLabel: group?.label,
      fetchedAt: snapshot.fetchedAt,
    }))
  }
  if (snapshot.modelGroups?.length) {
    for (const group of snapshot.modelGroups) {
      add('fiveHour', 'session', 'Session', group.fiveHour, group)
      add('weekly', 'weekly', 'Weekly', group.weekly, group)
    }
  } else {
    add('fiveHour', 'session', 'Session', snapshot.fiveHour)
    add('weekly', 'weekly', 'Weekly', snapshot.weekly)
    add('fableWeekly', 'weekly', 'Fable weekly', snapshot.fableWeekly)
    add('monthly', 'monthly', 'Monthly', snapshot.monthly)
    add('spendLimit', 'monthly', 'Spending', snapshot.spendLimit)
  }
  return windows
}

function accountStatus(snapshot: AgentUsageLimits, windows: readonly UsageWindowView[]): UsageAccountEntry['status'] {
  if (snapshot.unavailableReason) return 'unsupported'
  if (snapshot.usageMode === 'api') return 'api'
  if (snapshot.usageMode === 'signed_out') return 'signed_out'
  if (windows.length > 0 || snapshot.blockedBy) return 'subscription'
  if (snapshot.reading) return 'reading'
  return 'unavailable'
}

function planCapacity(provider: AgentId, planType: string | null, kind: UsageWindowKind): number | undefined {
  if (!planType) return undefined
  const lower = planType.trim().toLowerCase()
  if (provider === 'codex' && (kind === 'session' || kind === 'weekly')) {
    if (lower.includes('200')) return 20
    if (lower.includes('100') || lower === 'pro') return 5
    if (lower.includes('plus')) return 1
  }
  if (provider === 'claude-code' && kind === 'session') {
    if (lower.includes('ultra')) return 20
    if (lower.includes('max')) return 5
    if (lower.includes('pro')) return 1
  }
  return undefined
}

const WINDOW_KIND_ORDER = {
  session: 0,
  weekly: 1,
  monthly: 2,
} as const satisfies Record<UsageWindowKind, number>

const MODEL_GROUP_ORDER: readonly string[] = ['gemini', '3p']

function modelGroupRank(groupId: string | undefined, seenOrder: Map<string, number>): number {
  const key = groupId ?? ''
  const canonical = MODEL_GROUP_ORDER.indexOf(key)
  if (canonical !== -1) return canonical
  return MODEL_GROUP_ORDER.length + (seenOrder.get(key) ?? Number.MAX_SAFE_INTEGER)
}

function groupCurrentWindows(accounts: readonly UsageAccountEntry[], now: number) {
  const byWindowId = new Map<string, Array<{ account: UsageAccountEntry; window: UsageWindowView }>>()
  const groupOrder = new Map<string, number>()
  const current = usageAccountGroups(accounts).flatMap(({ scopes }) => {
    const fresh = scopes.filter((account) => !account.stale)
    return fresh.length > 1 ? fresh.filter(knownUsageScope) : fresh
  })
  for (const account of current) {
    for (const balance of account.balances) {
      if (balance.excludeFromPool || balance.status === 'unknown' || balance.status === 'stale') continue
      const weekly = balance.windows.find((entry) => entry.kind === 'weekly' && entry.remainingPercent === 0)
      for (const reported of balance.windows) {
        const window = weekly && reported.kind === 'session'
          ? buildWindowView(reported.id, reported.kind, reported.label, reported, now, {
              groupId: reported.groupId, groupLabel: reported.groupLabel, spentWeekly: weekly, fetchedAt: account.fetchedAt,
            })
          : reported
        const groupKey = window.groupId ?? ''
        if (!groupOrder.has(groupKey)) groupOrder.set(groupKey, groupOrder.size)
        const list = byWindowId.get(window.id)
        if (list) list.push({ account, window })
        else byWindowId.set(window.id, [{ account, window }])
      }
    }
  }

  return { byWindowId, groupOrder }
}

function poolProviderWindows(accounts: readonly UsageAccountEntry[], now: number): UsagePoolWindow[] {
  const { byWindowId, groupOrder } = groupCurrentWindows(accounts, now)
  const pools: UsagePoolWindow[] = []
  for (const [id, entries] of byWindowId) {
    const first = entries[0]!.window
    const capacities = entries.map((entry) => planCapacity(entry.account.provider, entry.account.planType, first.kind))
    const weights = capacities.every((cap): cap is number => cap !== undefined)
      ? capacities
      : entries.map(() => 1)
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
    const members: UsagePoolMember[] = entries.map((entry, index) => ({
      account: entry.account,
      window: entry.window,
      weight: weights[index]!,
    }))

    const usedPercent = members.reduce((sum, member) => sum + member.window.usedPercent * member.weight, 0) / totalWeight
    const remainingPercent = clampPercent(100 - usedPercent)

    const timed = members.flatMap((member) =>
      member.window.paceUsedPercent === null
        ? []
        : [{ used: member.window.usedPercent, elapsed: member.window.paceUsedPercent / 100, weight: member.weight }],
    )
    const timedWeight = timed.reduce((sum, item) => sum + item.weight, 0)
    const meanElapsed = timedWeight > 0
      ? timed.reduce((sum, item) => sum + item.elapsed * item.weight, 0) / timedWeight
      : null
    const timedUsed = timedWeight > 0
      ? timed.reduce((sum, item) => sum + item.used * item.weight, 0) / timedWeight
      : 0

    const nextRefillEntry = members
      .flatMap((member) => {
        const at = member.window.resetsAt
        if (at === null || at <= now || member.window.refillPercent <= 0) return []
        const restoresPercent = Math.round((member.window.refillPercent * member.weight) / totalWeight)
        if (restoresPercent <= 0) return []
        const countdown = formatResetCountdown(at, member.window.resetsLabel, now)
        if (!countdown) return []
        return [{
          at,
          restoresPercent,
          countdown: countdown.compact === 'now' ? `↻ +${restoresPercent}% now` : `↻ +${restoresPercent}% in ${countdown.compact}`,
          accountKey: member.account.key,
        }]
      })
      .sort((left, right) => left.at - right.at)[0] ?? null

    const basePoolWindow: UsagePoolWindow = {
      id,
      kind: first.kind,
      label: first.label,
      remainingPercent: Math.round(remainingPercent),
      usedPercent: Math.round(usedPercent),
      tone: toneForRemaining(remainingPercent),
      pace: meanElapsed === null ? null : paceFromShares(timedUsed, meanElapsed),
      paceRemainingPercent: meanElapsed === null ? null : Math.round((1 - meanElapsed) * 100),
      paceUsedPercent: meanElapsed === null ? null : Math.round(meanElapsed * 100),
      members,
      nextRefill: nextRefillEntry,
    }
    if (first.groupId) {
      pools.push({ ...basePoolWindow, groupId: first.groupId, groupLabel: first.groupLabel })
    } else {
      pools.push(basePoolWindow)
    }
  }

  return pools.sort((left, right) => {
    const leftGroup = modelGroupRank(left.groupId, groupOrder)
    const rightGroup = modelGroupRank(right.groupId, groupOrder)
    if (leftGroup !== rightGroup) return leftGroup - rightGroup
    return WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind]
  })
}

function providerOrderIndex(provider: AgentId): number {
  const index = PROVIDER_ORDER.indexOf(provider)
  return index === -1 ? PROVIDER_ORDER.length : index
}

function preferredReading(left: UsageAccountEntry, right: UsageAccountEntry): UsageAccountEntry {
  const quality = (account: UsageAccountEntry) => account.status !== 'subscription' ? 0 : account.stale ? 1 : 2
  const timestamp = (account: UsageAccountEntry) => Number.isFinite(account.fetchedAt) ? account.fetchedAt : 0
  const priority = quality(left) - quality(right) || timestamp(left) - timestamp(right) ||
    right.source.serverId.localeCompare(left.source.serverId) || right.instanceId.localeCompare(left.instanceId)
  return priority >= 0 ? left : right
}

function mergeUsageAccount(
  accountsByKey: Map<string, UsageAccountEntry>,
  host: HostUsageInput,
  snapshot: AgentUsageLimits,
  now: number,
  index: number,
): void {
  const windows = buildAccountWindows(snapshot, now)
  const status = accountStatus(snapshot, windows)
  const stale = snapshot.stale || !host.connected || !Number.isFinite(snapshot.fetchedAt) ||
    snapshot.fetchedAt <= 0 || now - snapshot.fetchedAt > 10 * MINUTE
  const instanceId = snapshot.instanceId ?? snapshot.provider
  const providerLabel = usageProviderLabel(snapshot.provider)
  const displayName = safeUsageLabel(snapshot.instanceLabel?.trim() || providerLabel)
  const dedupKey = usageAccountKey(snapshot, host.serverId, index)
  const source = { serverId: host.serverId, label: host.label }
  const balances = usageBalances(snapshot, windows, stale, now)

  const candidate: UsageAccountEntry = {
    key: dedupKey,
    quotaScope: usageQuotaScope(snapshot),
    provider: snapshot.provider,
    providerLabel,
    instanceId,
    displayName,
    email: snapshot.accountEmail?.includes('@') ? snapshot.accountEmail.trim() : null,
    source,
    balances,
    planType: snapshot.planType ? safeUsageLabel(snapshot.planType) : null,
    hosts: [source],
    windows,
    status,
    unavailableReason: snapshot.unavailableReason ?? null,
    stale: stale || (balances.length > 0 && balances.every((balance) => balance.status === 'stale')),
    fetchedAt: snapshot.fetchedAt,
  }

  const existing = accountsByKey.get(dedupKey)
  if (!existing) {
    accountsByKey.set(dedupKey, candidate)
    return
  }

  const mergedHosts = existing.hosts.some((entry) => entry.serverId === host.serverId)
    ? existing.hosts
    : [...existing.hosts, { serverId: host.serverId, label: host.label }]
  const winner = preferredReading(candidate, existing)
  accountsByKey.set(dedupKey, {
    ...winner,
    planType: winner.planType ?? existing.planType ?? candidate.planType,
    hosts: mergedHosts,
  })
}

function mergePlaceholderAccount(
  accountsByKey: Map<string, UsageAccountEntry>,
  host: HostUsageInput,
  provider: AgentId,
  status: 'unsupported' | 'reading',
): void {
  const dedupKey = `${provider}:${status}`
  const existing = accountsByKey.get(dedupKey)
  if (!existing) {
    const providerLabel = usageProviderLabel(provider)
    accountsByKey.set(dedupKey, {
      key: dedupKey,
      provider,
      providerLabel,
      instanceId: provider,
      displayName: providerLabel,
      email: null,
      source: { serverId: host.serverId, label: host.label },
      balances: [],
      planType: null,
      hosts: [{ serverId: host.serverId, label: host.label }],
      windows: [],
      status,
      unavailableReason: null,
      stale: false,
      fetchedAt: 0,
    })
    return
  }
  if (existing.hosts.some((entry) => entry.serverId === host.serverId)) return
  accountsByKey.set(dedupKey, {
    ...existing,
    hosts: [...existing.hosts, { serverId: host.serverId, label: host.label }],
  })
}

export function buildUsageOverview(hosts: readonly HostUsageInput[], now: number): UsageOverview {
  const loadingHosts: string[] = []
  const failedHosts: UsageFailedHost[] = []
  const unreachableHosts: string[] = []
  const staleHostSet = new Set<string>()
  const accountsByKey = new Map<string, UsageAccountEntry>()

  for (const input of hosts) {
    const host = { ...input, label: safeUsageLabel(input.label) }
    if (host.state === 'loading') {
      loadingHosts.push(host.label)
      for (const provider of host.availableProviders ?? []) {
        mergePlaceholderAccount(accountsByKey, host, provider, 'reading')
      }
      continue
    }
    if (host.state === 'error' && !host.connected) {
      unreachableHosts.push(host.label)
      continue
    }
    if (host.state === 'error') {
      failedHosts.push({
        serverId: host.serverId,
        label: host.label,
        message: 'Could not read usage limits.',
      })
      continue
    }
    const seenProviders = new Set<AgentId>()
    for (const [index, snapshot] of host.snapshots.entries()) {
      seenProviders.add(snapshot.provider)
      mergeUsageAccount(accountsByKey, host, snapshot, now, index)
    }
    for (const provider of host.availableProviders ?? []) {
      if (!UNSUPPORTED_USAGE_PROVIDERS.has(provider) || seenProviders.has(provider)) continue
      mergePlaceholderAccount(accountsByKey, host, provider, 'unsupported')
    }
  }

  const byProvider = new Map<AgentId, UsageAccountEntry[]>()
  for (const account of accountsByKey.values()) {
    if (account.stale && account.status === 'subscription') staleHostSet.add(account.source.label)
    const list = byProvider.get(account.provider)
    if (list) list.push(account)
    else byProvider.set(account.provider, [account])
  }

  const providers: UsageProviderGroup[] = [...byProvider.entries()]
    .sort(([left], [right]) => providerOrderIndex(left) - providerOrderIndex(right) || left.localeCompare(right))
    .map(([provider, accounts]) => {
      const sorted = [...checkUsageCoverage(accounts)].sort((left, right) => {
        const leftReset = left.windows[0]?.resetsAt ?? Number.POSITIVE_INFINITY
        const rightReset = right.windows[0]?.resetsAt ?? Number.POSITIVE_INFINITY
        return Number(left.stale) - Number(right.stale) || leftReset - rightReset ||
          left.displayName.localeCompare(right.displayName) || left.key.localeCompare(right.key)
      })
      const windows = poolProviderWindows(sorted, now)
      const nonMeteredAccounts = sorted.filter((account) => account.status !== 'subscription' && account.status !== 'reading')
      return {
        provider,
        label: usageProviderLabel(provider),
        accounts: sorted,
        windows,
        nonMeteredAccounts,
        reading: sorted.some((account) => account.status === 'reading'),
      }
    })

  return {
    checkedAt: now,
    providers,
    loadingHosts,
    failedHosts,
    unreachableHosts,
    staleHosts: [...staleHostSet],
  }
}

export function unreachableHostsNotice(labels: readonly string[]) {
  const hosts = labels.length <= 2
    ? labels.join(' and ')
    : `${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}`
  return {
    hosts,
    detail: labels.length === 1
      ? 'is not connected, so its limits are not shown.'
      : 'are not connected, so their limits are not shown.',
  }
}

export function filterUsageOverview(
  overview: UsageOverview,
  criteria: UsageFilterCriteria,
): UsageOverview {
  const providersFilter = criteria.providers
  const state = criteria.state ?? 'all'
  const filterByProvider = providersFilter !== undefined && providersFilter.size > 0
  if (!filterByProvider && state === 'all') return overview

  const providers: UsageProviderGroup[] = []
  for (const group of overview.providers) {
    if (filterByProvider && !providersFilter.has(group.provider)) continue
    const accounts = group.accounts.filter((account) => accountMatchesState(account, state))
    if (!accounts.length) continue
    const windows = state === 'all' ? group.windows : poolProviderWindows(accounts, overview.checkedAt)
    const nonMeteredAccounts = group.nonMeteredAccounts.filter((account) => accounts.includes(account))
    providers.push({
      ...group,
      accounts,
      reading: accounts.some((account) => account.status === 'reading'),
      windows,
      nonMeteredAccounts,
    })
  }
  return {
    ...overview,
    providers,
  }
}

export function groupUsageWindowsByModelGroup(
  windows: readonly UsagePoolWindow[],
): UsageModelGroupSection[] {
  const groups = new Map<string, { groupId: string | null; groupLabel: string | null; windows: UsagePoolWindow[] }>()
  for (const window of windows) {
    const key = window.groupId ?? ''
    const existing = groups.get(key)
    if (existing) existing.windows.push(window)
    else {
      groups.set(key, {
        groupId: window.groupId ?? null,
        groupLabel: window.groupLabel ?? null,
        windows: [window],
      })
    }
  }
  return [...groups.values()]
}

export function buildPooledBarSegments(
  window: UsagePoolWindow,
  displayMode: UsageDisplayMode,
  gapUnits = 1.2,
): UsagePooledChartSegment[] {
  const count = window.members.length
  if (count === 0) return []
  const totalWeight = window.members.reduce((sum, member) => sum + Math.max(0.01, member.weight), 0)
  const totalGap = count > 1 ? gapUnits * (count - 1) : 0
  const usableWidth = Math.max(10, 100 - totalGap)

  const segments: UsagePooledChartSegment[] = []
  let cursor = 0
  for (let index = 0; index < count; index += 1) {
    const member = window.members[index]!
    const weight = Math.max(0.01, member.weight)
    const width = (weight / totalWeight) * usableWidth
    const start = cursor
    const end = start + width
    cursor = end + gapUnits

    const display = formatUsagePercent(
      member.window.remainingPercent,
      member.window.usedPercent,
      displayMode,
    )
    const fillWidth = (display.barPercent / 100) * width
    const fillEnd = start + fillWidth

    const refillPct =
      member.window.resetsAt && displayMode === 'remaining'
        ? Math.min(100 - member.window.remainingPercent, member.window.refillPercent)
        : 0
    const refillWidth = (clampPercent(refillPct) / 100) * width
    const refillStart = end - refillWidth

    const pacePct =
      displayMode === 'used' ? member.window.paceUsedPercent : member.window.paceRemainingPercent
    const paceX =
      pacePct === null
        ? null
        : start + (Math.max(4, Math.min(96, pacePct)) / 100) * width

    const restoresPoolPercent = Math.round((member.window.refillPercent * weight) / totalWeight)

    segments.push({
      key: member.account.key,
      index,
      member,
      start,
      end,
      width,
      fillEnd,
      refillStart,
      refillEnd: end,
      paceX,
      restoresPoolPercent,
    })
  }
  return segments
}
