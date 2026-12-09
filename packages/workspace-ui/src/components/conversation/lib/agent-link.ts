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

const executionLabels: Record<SessionStatus, string> = {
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
}

export function agentExecutionLink(
  execution: SessionExecution | undefined,
  { activity, providerSubagent = false }: { activity?: AgentActivity | null; providerSubagent?: boolean } = {},
): AgentLinkStatus {
  if (!execution) return { standing: 'stopped', mark: null, label: 'Unknown' }
  const status = sessionExecutionStatus(execution)
  const label = executionLabels[status]
  if (status === 'awaiting_plan') return { standing: 'live', mark: { kind: 'glyph', status: 'plan' }, label }
  if (execution.awaitingApproval) return { standing: 'live', mark: { kind: 'glyph', status: 'approval' }, label: 'Waiting for approval' }
  if (execution.hasPendingQuestion || execution.needsUserAction || status === 'awaiting_input') {
    const waitLabel = execution.hasPendingQuestion ? 'Waiting for answer' : execution.needsUserAction ? 'Waiting for you to act' : label
    return { standing: 'live', mark: { kind: 'glyph', status: 'question' }, label: waitLabel }
  }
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

type AgentGroupTone = 'working' | 'waiting' | 'done' | 'failed' | 'stopped' | 'unknown'

export function summarizeAgentLinks(links: readonly AgentLinkStatus[]) {
  const counts: Record<AgentGroupTone, number> = { working: 0, waiting: 0, done: 0, failed: 0, stopped: 0, unknown: 0 }
  const marks = new Map<AgentGroupTone, AgentStateMark>()
  for (const link of links) {
    const tone = link.standing === 'live' ? link.mark?.kind === 'glyph' ? 'waiting' : 'working'
      : link.label === 'Unknown' ? 'unknown' : link.standing
    counts[tone] += 1
    if (link.mark && !marks.has(tone)) marks.set(tone, link.mark)
  }
  const order: readonly AgentGroupTone[] = ['working', 'waiting', 'done', 'failed', 'stopped', 'unknown']
  return {
    status: order.filter((tone) => counts[tone] > 0).map((tone) => `${counts[tone]} ${tone}`).join(' · '),
    live: counts.working + counts.waiting > 0,
    failed: counts.failed > 0,
    mark: marks.get('waiting') ?? marks.get('working') ?? marks.get('failed') ?? marks.get('done') ?? null,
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

export function subagentStatusLine(states: SubagentRowState[]): string {
  const working = states.filter((state) => state === 'running').length
  const failed = states.filter((state) => state === 'failed').length
  const done = states.length - working - failed
  return [
    working > 0 ? `${working} working` : '',
    done > 0 ? `${done} done` : '',
    failed > 0 ? `${failed} failed` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
