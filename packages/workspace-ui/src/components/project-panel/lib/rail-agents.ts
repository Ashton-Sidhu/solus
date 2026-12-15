

import type { AgentConversationRef, AgentId, Message, SessionMeta } from '@solus/contracts/types'
import type { SessionExecution } from '@solus/contracts/session-execution'
import type { DigestWorkflow, SessionTree, SessionTreeNode, SessionTreeRelation } from '@solus/contracts/session-digest'
import { parseSubagentInput } from '@solus/contracts/subagent-input'
import type { TurnSpan } from '@solus/client-core/session-artifact-chips'
import { isInScope } from '@solus/client-core/session-overview'
import { nodeTitle } from '@solus/client-core/session-tree'
import { serverConnections } from '@solus/client-core/server-connections'
import { knownRunnerFor } from '@solus/client-core/session-runner'
import type { AgentActivity } from '@solus/contracts/agent-activity'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { sessionTitle } from '../../../lib/sessionUtils'
import {
  subagentRow,
  type SubagentModelFallback,
} from '../../conversation/lib/subagent-group'
import { agentExecutionElapsedMs, agentExecutionLink, type AgentStanding, type AgentStateMark } from '../../conversation/lib/agent-link'
import {
  agentConversationLink,
  agentConversationTitle,
  isPendingAgent,
  provenanceLine,
} from '../../conversation/agent-conversation/lib/agent-conversation'

export function relatedSessionTitle(
  relation: SessionTreeRelation,
  serverId: string,
  workspace: Pick<WorkspaceContext, 'tabIdForHostSession' | 'sessionFor'>,
): string {
  if (relation.hostLabel) return relation.title
  const runner = relation.runnerHostId
  const host = serverConnections.resolveId(runner ? knownRunnerFor(runner) ?? runner : serverId)
  const tabId = workspace.tabIdForHostSession(relation.sessionId, host)
  const opened = tabId ? workspace.sessionFor(tabId) : undefined
  return opened ? sessionTitle(opened) : relation.title
}

export function sessionAgentMessages(messages: Message[]): Message[] {
  return messages.filter(
    (message) => (message.role === 'tool' && !!message.subMessages) || !!message.agentConversationRef,
  )
}

export interface RailAgentRow {
  key: string
  kind: 'subagent' | 'session'
  id: string
  title: string
  provider: AgentId | null
  standing: AgentStanding
  mark: AgentStateMark | null
  status: string
  elapsedMs: number
  detail: string
  tooltip: string
  ref: AgentConversationRef | null
  pending: boolean
  startedAt: number
}

export interface RailAgentList {
  active: RailAgentRow[]
  previous: RailAgentRow[]
  detail: string
}

export interface RailAgentContext {
  fallback: SubagentModelFallback
  metaFor: (sessionId: string) => SessionMeta | undefined
  hostLabel: string | null
  activityOf: (ref: AgentConversationRef) => AgentActivity | null
  executionOf: (ref: AgentConversationRef) => SessionExecution | undefined
  subagentExecutionOf: (toolId: string) => SessionExecution | undefined
}

export function railAgentTooltip(title: string, status: string, detail: string): string {
  return detail ? `${title}\n${status} · ${detail}` : `${title}\n${status}`
}

export type TreeAgentRow = {
  key: string
  id: string
  title: string
  provider: AgentId
  standing: AgentStanding
  mark: AgentStateMark | null
  status: string
  detail: string
  startedAt: number
  runStartedAt: number
  endedAt: number | null
} & (
  | { kind: 'subagent'; canStop: boolean; workflow?: DigestWorkflow }
  | { kind: 'session'; serverId: string; cwd: string; isRemote: boolean }
)

type ReadExecution = (serverId: string, sessionId: string, toolId?: string) => SessionExecution | undefined
type ReadActivity = (serverId: string, sessionId: string) => AgentActivity | null

function newestExecution(saved: SessionExecution | undefined, live: SessionExecution | undefined): SessionExecution | undefined {
  return live && (!saved || live.revision >= saved.revision) ? live : saved
}

function childAgentRow({ record, digest }: SessionTreeNode, serverId: string, readExecution?: ReadExecution, readActivity?: ReadActivity): TreeAgentRow {
  const runner = record.runnerHostId ?? serverId
  const execution = newestExecution(record.execution, readExecution?.(runner, record.sessionId))
  const { label: status, ...state } = agentExecutionLink(execution, {
    activity: execution?.current?.phase === 'running' ? readActivity?.(runner, record.sessionId) : null,
  })
  return {
    key: `session:${record.sessionId}`,
    kind: 'session',
    id: record.sessionId,
    title: nodeTitle(record),
    provider: record.provider,
    serverId: runner,
    isRemote: record.runnerHostId !== null,
    cwd: record.cwd ?? '',
    detail: digest?.lastReply ?? '',
    startedAt: record.createdAt,
    runStartedAt: execution?.current?.startedAt ?? execution?.lastTurn?.startedAt ?? record.createdAt,
    endedAt: state.standing === 'live' ? null : execution?.lastTurn?.endedAt ?? record.lastActivityAt,
    status,
    ...state,
  }
}

function addProviderAgents(rows: Map<string, TreeAgentRow>, node: SessionTreeNode, serverId: string, scope: TurnSpan | null, readExecution?: ReadExecution): void {
  const { record, digest, subagentExecutions } = node
  if (!digest) return
  const executions = new Map(subagentExecutions?.map(({ toolId, execution }) => [toolId, execution]))
  const runner = record.runnerHostId ?? serverId
  for (const subagent of digest.subagents) {
    if (!isInScope(scope, subagent.startedAt)) continue
    const key = `subagent:${subagent.providerTaskId ?? subagent.id}`
    const previous = rows.get(key)
    if (previous && previous.startedAt > subagent.startedAt) continue
    const execution = newestExecution(executions.get(subagent.id), readExecution?.(runner, record.sessionId, subagent.id))
    const { label: status, ...state } = agentExecutionLink(execution, { providerSubagent: true })
    rows.set(key, {
      key,
      kind: 'subagent',
      id: subagent.id,
      title: subagent.title,
      provider: record.provider,
      detail: subagent.detail,
      startedAt: subagent.startedAt,
      runStartedAt: execution?.current?.startedAt ?? execution?.lastTurn?.startedAt ?? subagent.startedAt,
      endedAt: execution?.lastTurn?.endedAt ?? null,
      canStop: subagent.canStop === true,
      workflow: subagent.workflow,
      status,
      ...state,
    })
  }
}

export function treeAgentRows(tree: SessionTree | null, sessionId: string, serverId: string, readExecution?: ReadExecution, readActivity?: ReadActivity, scope: TurnSpan | null = null): TreeAgentRow[] {
  const rows = new Map<string, TreeAgentRow>()
  const children = new Map<string, SessionTreeNode>()
  for (const node of tree?.nodes ?? []) {
    const { record } = node
    if (record.sessionId === sessionId) {
      addProviderAgents(rows, node, serverId, scope, readExecution)
    } else if (record.parentSessionId === sessionId) {
      if (!isInScope(scope, record.createdAt) && !node.digest?.turns.some((turn) => isInScope(scope, turn.startedAt))) continue
      const previous = children.get(record.sessionId)
      if ((previous?.record.execution?.revision ?? -1) <= (record.execution?.revision ?? -1)) {
        children.set(record.sessionId, node)
      }
    }
  }
  const agents = [...rows.values()]
  for (const child of children.values()) agents.push(childAgentRow(child, serverId, readExecution, readActivity))
  return agents.sort((a, b) => b.startedAt - a.startedAt)
}

export function workflowPhases(workflow: DigestWorkflow) {
  const phases = new Map<number, { title: string; agents: DigestWorkflow['agents'] }>()
  const other: DigestWorkflow['agents'] = []
  for (const phase of workflow.phases) phases.set(phase.index, { title: phase.title, agents: [] })
  for (const agent of workflow.agents) {
    if (agent.phaseIndex === undefined) {
      other.push(agent)
      continue
    }
    let phase = phases.get(agent.phaseIndex)
    if (!phase) {
      phase = { title: agent.phaseTitle || `Phase ${agent.phaseIndex + 1}`, agents: [] }
      phases.set(agent.phaseIndex, phase)
    }
    phase.agents.push(agent)
  }
  const groups = [...phases].sort(([a], [b]) => a - b).map(([index, phase]) => ({ index, ...phase }))
  if (other.length) groups.push({ index: -1, title: 'Agents', agents: other })
  return groups
}

function subagentAgentRow(message: Message, now: number, context: RailAgentContext): RailAgentRow {
  const row = subagentRow(message, now, context.fallback)
  const execution = context.subagentExecutionOf(message.toolId ?? message.id)
  const link = agentExecutionLink(execution, { providerSubagent: true })
  const detail = [row.activity, row.target].filter(Boolean).join(' ')
  return {
    key: `subagent:${row.id}`,
    kind: 'subagent',
    id: row.id,
    title: row.name,
    provider: row.provider,
    standing: link.standing,
    mark: link.mark,
    status: link.label,
    elapsedMs: agentExecutionElapsedMs(execution, now) ?? 0,
    detail,
    tooltip: railAgentTooltip(row.name, link.label, detail),
    ref: null,
    pending: false,
    startedAt: message.timestamp,
  }
}

function sessionAgentRow(ref: AgentConversationRef, startedAt: number, now: number, context: RailAgentContext): RailAgentRow {
  const meta = context.metaFor(ref.sessionId)
  const pending = isPendingAgent(ref)
  const execution = context.executionOf(ref)
  const link = agentConversationLink(ref, execution, execution?.current?.phase === 'running' ? context.activityOf(ref) : null)
  const title = agentConversationTitle(ref, meta)
  const provenance = provenanceLine(ref, meta, context.hostLabel)
  return {
    key: `session:${ref.sessionId}`,
    kind: 'session',
    id: ref.sessionId,
    title,
    provider: meta?.provider ?? ref.provider,
    standing: link.standing,
    mark: link.mark,
    status: link.label,
    elapsedMs: agentExecutionElapsedMs(execution, now) ?? 0,
    detail: link.detail,
    tooltip: railAgentTooltip(title, link.label, [link.detail, provenance].filter(Boolean).join(' · ')),
    ref,
    pending,
    startedAt,
  }
}

export function railAgentList(messages: Message[], now: number, context: RailAgentContext): RailAgentList {
  const sessions = new Map<string, { ref: AgentConversationRef; startedAt: number }>()
  const subagents = new Map<string, Message>()
  for (const message of messages) {
    const ref = message.agentConversationRef
    if (ref) {
      const startedAt = sessions.get(ref.sessionId)?.startedAt ?? message.timestamp
      sessions.set(ref.sessionId, { ref, startedAt })
    } else {
      const taskId = message.backgroundTaskId ?? parseSubagentInput(message.toolInput).agent_thread_id
      subagents.set(taskId ?? message.toolId ?? message.id, message)
    }
  }
  const rows = Array.from(subagents.values(), (message) => subagentAgentRow(message, now, context))
  for (const { ref, startedAt } of sessions.values()) {
    rows.push(sessionAgentRow(ref, startedAt, now, context))
  }
  const ordered = rows.sort((a, b) => b.startedAt - a.startedAt)
  const active = ordered.filter((row) => row.standing === 'live')
  const previous = ordered.filter((row) => row.standing !== 'live')
  const failed = previous.filter((row) => row.standing === 'failed').length
  const done = previous.length - failed
  return {
    active,
    previous,
    detail:
      active.length > 0
        ? `${active.length} running`
        : [done > 0 ? `${done} done` : '', failed > 0 ? `${failed} failed` : ''].filter(Boolean).join(' · '),
  }
}

export function formatCompactElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  if (minutes >= 600) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / 6) / 10}h`
}

export const RAIL_AGENTS_PAGE_COUNT = 12
