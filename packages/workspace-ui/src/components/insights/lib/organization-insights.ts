import type { MetricsTurnSortField } from '@solus/contracts/observability-types'
import type { OrganizationInsightsSummary } from '@solus/contracts/organization-insights'
import type { AccountResponse } from '@solus/contracts/uplink'
import { DAY } from '../../../lib/duration'
import { shortId } from './format'
import type { TimeRange } from './time-range'
import { turnHostChoices, type TurnHostChoice } from './turn-hosts'
import type { TurnSort, TurnSortKey } from './turn-rows'
import type { TurnUserChoice } from './turn-users'

// The Organization scope of Insights (docs/user/insights.md): an organization's
// turns from Solus Cloud, as much of them as the caller may see
// (docs/insights-visibility.md). Pure and non-reactive.

/** An organization the signed-in person belongs to: one entry of the scope switch. */
export interface InsightsOrganization {
  organizationId: string
  name: string
}

/** A week: long enough to show a pattern across the members' turns. */
export const ORGANIZATION_DEFAULT_RANGE: TimeRange = { kind: 'relative', ms: 7 * DAY }

/** Every organization of the account. Solus Cloud decides what each one shows the person. */
export function insightsOrganizations(account: AccountResponse | null): InsightsOrganization[] {
  return (account?.organizations ?? []).map((organization) => ({
    organizationId: organization.organizationId,
    name: organization.name,
  }))
}

/** The turn list's sort keys as the organization routes name them. */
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

/** The Host filter's choices: every host with turns the caller may see. */
export function organizationHostChoices(summary: OrganizationInsightsSummary | null): TurnHostChoice[] {
  return turnHostChoices(
    (summary?.hosts ?? []).map((host) => ({ hostId: host.id, hostname: host.label, count: host.count })),
    (host) => host.hostname ?? (host.hostId ? shortId(host.hostId) : 'Unknown host'),
  )
}

/** The Member filter's choices: every member with turns the caller may see. */
export function organizationMemberChoices(summary: OrganizationInsightsSummary | null): TurnUserChoice[] {
  return (summary?.users ?? []).map((user) => ({ id: user.id, label: user.label ?? shortId(user.id), count: user.count }))
}

/** A suggested question in an organization's scope: one Solus Cloud answers, as an order of the turn list. */
export interface OrganizationQuestion {
  id: string
  label: string
  description: string
  sort: TurnSort
}

/** Of This machine's suggested questions, the ones the organization routes answer. */
export const ORGANIZATION_QUESTIONS: OrganizationQuestion[] = [
  { id: 'slowest', label: 'Slowest turns', description: 'The turns you can see, longest first', sort: { key: 'durationMs', dir: 'desc' } },
]
