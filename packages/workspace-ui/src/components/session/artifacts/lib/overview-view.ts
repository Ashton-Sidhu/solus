import type { RailAgentRow } from '../../../project-panel/lib/rail-agents'
import type { AgentStanding } from '../../../conversation/lib/agent-link'

export type AgentGroupKey = AgentStanding | 'snoozed'

export interface AgentGroup {
  key: AgentGroupKey
  label: string
  rows: RailAgentRow[]
}

const AGENT_GROUPS: readonly { key: AgentGroupKey; label: string }[] = [
  { key: 'live', label: 'Working' },
  { key: 'done', label: 'Done' },
  { key: 'failed', label: 'Failed' },
  { key: 'stopped', label: 'Stopped' },
  { key: 'snoozed', label: 'Snoozed' },
]

export function agentGroups(rows: readonly RailAgentRow[], isSnoozed: (row: RailAgentRow) => boolean): AgentGroup[] {
  const keyOf = (row: RailAgentRow): AgentGroupKey => (isSnoozed(row) ? 'snoozed' : row.standing)
  return AGENT_GROUPS.map(({ key, label }) => ({ key, label, rows: rows.filter((row) => keyOf(row) === key) })).filter(
    (group) => group.rows.length > 0,
  )
}

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const CLOCK_WITH_SECONDS = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })

const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: 'short' })

export function clockTime(timestamp: number): string {
  return CLOCK.format(timestamp)
}

export function wakeTimeLabel(wakesAt: number, now: number): string {
  return new Date(wakesAt).toDateString() === new Date(now).toDateString()
    ? CLOCK.format(wakesAt)
    : `${WEEKDAY.format(wakesAt)} ${CLOCK.format(wakesAt)}`
}

function clockPart(timestamp: number, type: Intl.DateTimeFormatPartTypes): string {
  return CLOCK.formatToParts(timestamp).find((part) => part.type === type)?.value ?? ''
}

export function turnClockLabel(startedAt: number, previousStartedAt: number | null): string {
  const time = `${clockPart(startedAt, 'hour')}:${clockPart(startedAt, 'minute')}`
  const period = clockPart(startedAt, 'dayPeriod')
  if (previousStartedAt === null) return `${time} ${period}`.trim()
  if (new Date(startedAt).toDateString() !== new Date(previousStartedAt).toDateString()) {
    return `${WEEKDAY.format(startedAt)} ${time} ${period}`.trim()
  }
  return period && clockPart(previousStartedAt, 'dayPeriod') !== period ? `${time} ${period}` : time
}

export function barClockTime(timestamp: number, spanSeconds: number): string {
  return (spanSeconds < 60 ? CLOCK_WITH_SECONDS : CLOCK).format(timestamp)
}

export function textMatchesQuery(text: string, query: string): boolean {
  const needle = query.trim().toLowerCase()
  return !needle || text.toLowerCase().includes(needle)
}
