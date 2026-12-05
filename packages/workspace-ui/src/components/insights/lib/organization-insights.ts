import type { MetricsTurnSortField } from '@solus/contracts/observability-types'
import type { OrganizationInsightsSummary } from '@solus/contracts/organization-insights'
import type { AccountResponse } from '@solus/contracts/uplink'
import { DAY } from '../../../lib/duration'
import type { HostRow } from '../../servers/lib/host-row'
import { shortId } from './format'
import type { TimeRange } from './time-range'
import { turnHostChoices, type TurnHostChoice } from './turn-hosts'
import type { TurnSort, TurnSortKey } from './turn-rows'
import type { TurnUserChoice } from './turn-users'



export interface InsightsOrganization {
  organizationId: string
  name: string
}

export const ORGANIZATION_DEFAULT_RANGE: TimeRange = { kind: 'relative', ms: 7 * DAY }

export function insightsOrganizations(account: AccountResponse | null): InsightsOrganization[] {
  return (account?.organizations ?? []).map((organization) => ({
    organizationId: organization.organizationId,
    name: organization.name,
  }))
}

export const ORGANIZATION_SORT_FIELDS = {
  startedAt: 'started_at',
  durationMs: 'duration_ms',
  costUsd: 'cost_usd',
  tokens: 'tokens',
  model: 'model',
  sessionId: 'session_id',
  prompt: 'prompt',
  host: 'host',
  user: 'user',
} as const satisfies Record<TurnSortKey, MetricsTurnSortField>

export function organizationHostChoices(
  summary: OrganizationInsightsSummary | null,
  rowOf: (hostId: string | null, label: string) => HostRow,
): TurnHostChoice[] {
  return turnHostChoices(
    (summary?.hosts ?? []).map((host) => ({ hostId: host.id, hostname: host.label, count: host.count })),
    (host) => rowOf(host.hostId, host.hostname ?? (host.hostId ? shortId(host.hostId) : 'Unknown host')),
  )
}

export function organizationMemberChoices(summary: OrganizationInsightsSummary | null): TurnUserChoice[] {
  return (summary?.users ?? []).map((user) => ({ id: user.id, label: user.label ?? shortId(user.id), count: user.count }))
}

export interface OrganizationQuestion {
  id: string
  label: string
  description: string
  sort: TurnSort
}

export const ORGANIZATION_QUESTIONS: OrganizationQuestion[] = [
  { id: 'slowest', label: 'Slowest turns', description: 'The turns you can see, longest first', sort: { key: 'durationMs', dir: 'desc' } },
]
