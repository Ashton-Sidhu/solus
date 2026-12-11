import type { MetricsTurnListingSummary, MetricsTurnTrace } from '@solus/contracts/observability-types'
import type { OrganizationInsightsSummary, OrganizationInsightsTurn, OrganizationInsightsTurnDetail } from '@solus/contracts/organization-insights'
import type { AccountResponse } from '@solus/contracts/uplink'
import { DAY } from '../../../lib/duration'
import type { HostRow } from '../../servers/lib/host-row'
import { shortId } from './format'
import type { TimeRange } from './time-range'
import { turnHostChoices, type TurnHostChoice } from './turn-hosts'
import type { TurnRow, TurnSort } from './turn-rows'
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

export function organizationTurnRow(turn: OrganizationInsightsTurn): TurnRow {
  return { ...turn, startedAt: Date.parse(turn.startedAt) }
}

export function organizationListingSummary(summary: OrganizationInsightsSummary): MetricsTurnListingSummary {
  return {
    totalRows: summary.totalCount,
    statusCounts: summary.statusCounts,
    stats: summary.stats,
    volume: summary.volume.map(({ startedAt, endedAt, ...bucket }) => ({ ...bucket, at: Date.parse(startedAt), endAt: Date.parse(endedAt) })),
  }
}

export function organizationTurnTrace(turn: OrganizationInsightsTurnDetail): MetricsTurnTrace {
  return {
    traceId: turn.traceId,
    spans: turn.spans.map(({ attributes, startedAt: start, endedAt: end, userId: _userId, userEmail: _userEmail, ...span }) => {
      const startedAt = Date.parse(start)
      const endedAt = end === null ? null : Date.parse(end)
      return { ...span, startedAt, endedAt, durationMs: endedAt === null ? null : endedAt - startedAt, attrs: attributes, hostId: turn.hostId }
    }),
    logEvents: turn.events.map(({ attributes, occurredAt, ...event }) => ({ ...event, traceId: turn.traceId, occurredAt: Date.parse(occurredAt), attrs: attributes })),
    providerWaitMs: turn.providerWaitMs,
    gapSegments: turn.gaps.map((gap) => ({ ...gap, startedAt: Date.parse(gap.startedAt), endedAt: Date.parse(gap.endedAt) })),
  }
}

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
