import { urgentGroupStatus, type SessionGroupStatus } from '@solus/client-core/session-groups'
import { agentActivityOfTool, type AgentActivity } from '@solus/contracts/agent-activity'
import { DOT_MARK_FOR_ACTIVITY, type DotMarkName } from '@solus/client-core/dot-marks'
import { sessionExecutionStatus, type SessionExecution } from '@solus/contracts/session-execution'
import type { Message, SessionStatus } from '@solus/contracts/types'
import type { GlyphStatus } from '../../session/lib/sidebar-rows'
import type { SubagentRowState } from './subagent-group'


export type AgentStanding = 'live' | 'done' | 'failed' | 'stopped'

export type AgentStateMark =
  | { kind: 'dot'; mark: DotMarkName }
  | { kind: 'glyph'; status: GlyphStatus; limitResetsAt?: number }

export interface AgentLinkStatus {
  standing: AgentStanding
  mark: AgentStateMark | null
  label: string
}

export function dotMarkOfActivity(activity: AgentActivity | null | undefined): DotMarkName {
  return activity ? DOT_MARK_FOR_ACTIVITY[activity] : 'working'
}

const executionLabels = {
  connecting: 'Starting',
  running: 'Running',
  background: 'Background',
  awaiting_input: 'Waiting for input',
  awaiting_plan: 'Waiting for plan approval',
  rate_limited: 'Rate limited',
  idle: 'Idle',
  completed: 'Completed',
  failed: 'Failed',
  interrupted: 'Interrupted',
  dead: 'Run lost',
} satisfies Record<SessionStatus, string>

function agentRequestLink(execution: SessionExecution, status: SessionStatus): AgentLinkStatus | null {
  if (status === 'awaiting_plan') return { standing: 'live', mark: { kind: 'glyph', status: 'plan' }, label: executionLabels[status] }
  if (execution.awaitingApproval) return { standing: 'live', mark: { kind: 'glyph', status: 'approval' }, label: 'Waiting for approval' }
  if (execution.hasPendingQuestion || status === 'awaiting_input' || execution.delegatedRequest === 'question') {
    return { standing: 'live', mark: { kind: 'glyph', status: 'question' }, label: 'Waiting for answer' }
  }
  if (execution.delegatedRequest === 'permission') return { standing: 'live', mark: { kind: 'glyph', status: 'approval' }, label: 'Waiting for approval' }
  if (execution.delegatedRequest === 'plan') return { standing: 'live', mark: { kind: 'glyph', status: 'plan' }, label: 'Waiting for plan approval' }
  if (execution.needsUserAction || execution.delegatedRequest === 'action') {
    return { standing: 'live', mark: { kind: 'glyph', status: 'action' }, label: 'Needs you' }
  }
  return null
}

export function agentExecutionLink(
  execution: SessionExecution | undefined,
  { activity, providerSubagent = false }: { activity?: AgentActivity | null; providerSubagent?: boolean } = {},
): AgentLinkStatus {
  if (!execution) return { standing: 'stopped', mark: null, label: 'Unknown' }
  const status = sessionExecutionStatus(execution)
  const label = executionLabels[status]
  const request = agentRequestLink(execution, status)
  if (request) return request
  if (status === 'rate_limited') {
    const limitResetsAt = execution.current?.rateLimitResetsAt
    return { standing: 'live', mark: { kind: 'glyph', status: 'limit', ...(limitResetsAt !== undefined && { limitResetsAt }) }, label }
  }
  if (execution.current) {
    if (status === 'background') {
      return execution.current.waitingForAgents
        ? { standing: 'live', mark: { kind: 'dot', mark: 'delegating' }, label: 'Waiting on agents' }
        : { standing: 'live', mark: { kind: 'dot', mark: 'background' }, label }
    }
    const mark = status === 'connecting' ? 'starting' : dotMarkOfActivity(activity)
    return { standing: 'live', mark: { kind: 'dot', mark }, label }
  }
  if (status === 'completed') return { standing: 'done', mark: { kind: 'glyph', status: 'finished' }, label }
  if (status === 'failed' || status === 'dead') return { standing: 'failed', mark: { kind: 'glyph', status: 'error' }, label }
  return { standing: 'stopped', mark: null, label: providerSubagent && status === 'interrupted' ? 'Stopped' : label }
}

export function agentExecutionElapsedMs(execution: SessionExecution | undefined, now: number): number | null {
  if (execution?.current) return Math.max(0, now - execution.current.startedAt)
  if (execution?.lastTurn) return Math.max(0, execution.lastTurn.endedAt - execution.lastTurn.startedAt)
  return null
}

export function agentGroupElapsedMs(executions: readonly (SessionExecution | undefined)[], now: number): number | null {
  let start = Infinity
  let end = -Infinity
  for (const execution of executions) {
    const run = execution?.current ?? execution?.lastTurn
    if (!run) continue
    start = Math.min(start, run.startedAt)
    end = Math.max(end, 'endedAt' in run ? run.endedAt : now)
  }
  return start === Infinity ? null : Math.max(0, end - start)
}

const GROUP_TONES = ['needsYou', 'working', 'limited', 'done', 'failed', 'stopped', 'unknown'] as const
type AgentGroupTone = typeof GROUP_TONES[number]

function toneOf(link: AgentLinkStatus): AgentGroupTone {
  if (link.standing !== 'live') return link.label === 'Unknown' ? 'unknown' : link.standing
  if (link.mark?.kind !== 'glyph') return 'working'
  return link.mark.status === 'limit' ? 'limited' : 'needsYou'
}

function toneCount(tone: AgentGroupTone, count: number): string {
  if (tone === 'needsYou') return `${count} ${count === 1 ? 'needs' : 'need'} you`
  return `${count} ${tone === 'limited' ? 'rate limited' : tone}`
}

export function agentGroupStatus(rows: readonly Pick<AgentLinkStatus, 'mark'>[]): SessionGroupStatus | null {
  let status: SessionGroupStatus | null = null
  let finished = false
  for (const { mark } of rows) {
    if (!mark) continue
    const next = mark.kind === 'glyph' ? mark.status
      : mark.mark === 'background' || mark.mark === 'delegating' ? 'background' : mark.mark === 'starting' ? 'starting' : 'running'
    if (next === 'finished') finished = true
    else status = urgentGroupStatus(status, next)
  }
  return status ?? (finished ? 'finished' : null)
}

export function summarizeAgentLinks(links: readonly AgentLinkStatus[]) {
  const counts = { needsYou: 0, working: 0, limited: 0, done: 0, failed: 0, stopped: 0, unknown: 0 } satisfies Record<AgentGroupTone, number>
  for (const link of links) counts[toneOf(link)] += 1
  const groupStatus = agentGroupStatus(links)
  return {
    status: links.length > 1 && counts.done === links.length
      ? 'all done'
      : GROUP_TONES.filter((tone) => counts[tone] > 0).map((tone) => toneCount(tone, counts[tone])).join(' · '),
    live: counts.needsYou + counts.working + counts.limited > 0,
    failed: counts.failed > 0,
    groupStatus,
    showsElapsed: groupStatus === 'running' || groupStatus === 'finished' || groupStatus === 'error',
  }
}

export function agentMarkShowsElapsed(mark: AgentStateMark | null): boolean {
  if (!mark) return true
  if (mark.kind === 'dot') return mark.mark !== 'starting' && mark.mark !== 'background' && mark.mark !== 'offline'
  return mark.status === 'finished' || mark.status === 'error'
}

export function plainDetail(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`/g, '')
    .replace(/^[ \t]*[-*][ \t]+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function subagentDotMark(message: Message): DotMarkName {
  const last = message.subMessages?.at(-1)
  if (last) {
    if (last.role === 'tool' && last.toolStatus === 'running') return dotMarkOfActivity(agentActivityOfTool(last.toolName))
    if (last.role === 'assistant' && last.isStreaming) return 'writing'
    return 'thinking'
  }
  const lastToolName = message.backgroundTaskProgress?.lastToolName
  return lastToolName ? dotMarkOfActivity(agentActivityOfTool(lastToolName)) : 'working'
}

export function subagentLinkStatus(row: { state: SubagentRowState; liveMark: DotMarkName | null }): AgentLinkStatus {
  switch (row.state) {
    case 'running':
      return { standing: 'live', mark: { kind: 'dot', mark: row.liveMark ?? 'working' }, label: 'Running' }
    case 'done':
      return { standing: 'done', mark: { kind: 'glyph', status: 'finished' }, label: 'Completed' }
    case 'failed':
      return { standing: 'failed', mark: { kind: 'glyph', status: 'error' }, label: 'Failed' }
  }
}
