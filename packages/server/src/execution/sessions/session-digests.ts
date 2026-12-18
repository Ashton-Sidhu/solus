import {
  DIGEST_SUBAGENTS,
  DIGEST_TOOL_BUCKET_MS,
  DIGEST_TURNS,
  digestLine,
  type DigestSubagent,
  type DigestTurn,
  type DigestWorkflow,
  type SessionDigest,
} from '@solus/contracts/session-digest'
import type { NormalizedEvent } from '@solus/contracts/types'
import { parseSubagentInput, subagentTitle } from '@solus/contracts/subagent-input'
import { isSubagentTool } from '../../data/sessions/result-projection'
import type { TurnCheckpointed } from '../../git/turn-checkpoints'
import type { TurnCostRecorded } from '../observability/session-emitter'
import { createLogger } from '../../logger'

const log = createLogger('SessionDigests', 'session-digests.ts')

export const DIGEST_WRITE_INTERVAL_MS = 5_000

export interface SessionDigestsDeps {
  load(sessionId: string): Promise<SessionDigest | null>
  write(digest: SessionDigest): Promise<void>
  announce(sessionId: string): void
  subagentChanged?(sessionId: string, agent: DigestSubagent): void
  now?: () => number
}

type When = 'now' | 'soon' | 'none'
type EventOf<T extends NormalizedEvent['type']> = Extract<NormalizedEvent, { type: T }>

interface LiveDigest {
  digest: SessionDigest
  reply: string | null
  timer: ReturnType<typeof setTimeout> | null
  taskTools: Map<string, string>
}

const READ_EVENTS = new Set<NormalizedEvent['type']>([
  'user_message', 'tool_call', 'tool_call_update', 'tool_call_complete', 'tool_result',
  'subagent_running', 'subagent_report', 'assistant_message', 'turn_settled',
  'background_task_started', 'background_task_progress', 'background_task_settled',
])

export class SessionDigests {
  private readonly live = new Map<string, LiveDigest>()
  private readonly queues = new Map<string, Promise<void>>()
  private readonly now: () => number

  constructor(private readonly deps: SessionDigestsDeps) {
    this.now = deps.now ?? Date.now
  }

  observe(sessionId: string, event: NormalizedEvent, to?: { only?: string }): void {
    if (to?.only || !READ_EVENTS.has(event.type)) return
    if (event.type === 'background_task_progress' && !event.workflow) return
    if (event.type === 'background_task_started' && !event.toolUseId && !event.lineageTask) return
    if (event.type === 'background_task_settled' && !event.toolUseId && !this.live.has(sessionId) && !this.queues.has(sessionId)) return
    const at = this.now()
    this.enqueue(sessionId, (live) => {
      const tracksAgents = this.deps.subagentChanged && (
        event.type === 'background_task_started' || event.type === 'background_task_progress' || event.type === 'background_task_settled'
        || event.type === 'subagent_running' || event.type === 'subagent_report' || event.type === 'turn_settled'
        || (event.type === 'tool_result' && subagentOf(live.digest, event.toolUseId) !== undefined)
        || (event.type === 'tool_call' && isSubagentTool(event))
      )
      const before = tracksAgents ? new Map(live.digest.subagents.map((agent) => [agent.id, agent.status])) : null
      const when = apply(live, event, at)
      if (before) {
        for (const agent of live.digest.subagents) {
          if (before.get(agent.id) !== agent.status) this.deps.subagentChanged?.(sessionId, { ...agent })
        }
      }
      return when
    })
  }

  checkpointed({ sessionId, changes, turn }: TurnCheckpointed): void {
    this.enqueue(sessionId, (live) => {
      live.digest.changes = changes
      const owner = live.digest.turns.findLast((candidate) => candidate.startedAt <= turn.endedAt)
      if (owner) {
        owner.changes = { filesChanged: turn.filesChanged, additions: turn.additions, deletions: turn.deletions }
        if (turn.repositories) owner.changes.repositories = turn.repositories
      }
      return 'now'
    })
  }

  costed({ sessionId, startedAt, endedAt, costUsd }: TurnCostRecorded): void {
    this.enqueue(sessionId, (live) => {
      const middle = (startedAt + endedAt) / 2
      const owner = live.digest.turns.findLast((candidate) => candidate.startedAt <= middle)
      if (!owner) return 'none'
      owner.costUsd = costUsd
      return 'now'
    })
  }

  async settled(): Promise<void> {
    await Promise.all(this.queues.values())
  }

  private enqueue(sessionId: string, change: (live: LiveDigest) => When): void {
    const previous = this.queues.get(sessionId) ?? Promise.resolve()
    const next = previous.then(async () => {
      const live = await this.liveDigest(sessionId)
      const when = change(live)
      if (when === 'now' || (when === 'soon' && !openTurn(live.digest))) await this.flush(sessionId, live)
      else if (when === 'soon') this.schedule(sessionId, live)
    }).catch((error) => {
      log.warn('session_digest_update_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
    })
    this.queues.set(sessionId, next)
    void next.then(() => {
      if (this.queues.get(sessionId) === next) this.queues.delete(sessionId)
    })
  }

  private async liveDigest(sessionId: string): Promise<LiveDigest> {
    const held = this.live.get(sessionId)
    if (held) return held
    const live: LiveDigest = { digest: await this.deps.load(sessionId) ?? emptyDigest(sessionId), reply: null, timer: null, taskTools: new Map() }
    this.live.set(sessionId, live)
    return live
  }

  private schedule(sessionId: string, live: LiveDigest): void {
    if (live.timer) return
    live.timer = setTimeout(() => {
      live.timer = null
      this.enqueue(sessionId, () => 'now')
    }, DIGEST_WRITE_INTERVAL_MS)
    live.timer.unref?.()
  }

  private async flush(sessionId: string, live: LiveDigest): Promise<void> {
    if (live.timer) {
      clearTimeout(live.timer)
      live.timer = null
    }
    live.digest.updatedAt = this.now()
    await this.deps.write(live.digest)
    this.deps.announce(sessionId)
    if (!openTurn(live.digest) && !live.digest.subagents.some((subagent) => subagent.status === 'running')) this.live.delete(sessionId)
  }
}

function apply(live: LiveDigest, event: NormalizedEvent, at: number): When {
  const turn = openTurn(live.digest)
  if (turn && event.type !== 'user_message' && event.type !== 'turn_settled') turn.endedAt = Math.max(turn.endedAt, at)
  switch (event.type) {
    case 'user_message': return turnStarted(live, event, at)
    case 'tool_call': return toolCalled(live, event, at)
    case 'tool_call_update':
    case 'tool_call_complete': return subagentInputStreamed(live, event)
    case 'tool_result': return toolAnswered(live, event, at)
    case 'subagent_running': {
      const agent = subagentOf(live.digest, event.toolUseId)
      if (!agent || agent.status === 'running') return 'none'
      agent.status = 'running'
      agent.startedAt = at
      agent.endedAt = null
      agent.detail = ''
      return 'now'
    }
    case 'subagent_report': return subagentReported(live, event, at)
    case 'background_task_started': return agentTaskStarted(live, event, at)
    case 'background_task_progress': return agentTaskProgress(live, event, at)
    case 'background_task_settled': return agentTaskSettled(live, event, at)
    case 'assistant_message': return replied(live, event)
    case 'turn_settled': return turnSettled(live, event)
    default: return 'none'
  }
}

function turnStarted(live: LiveDigest, event: EventOf<'user_message'>, at: number): When {
  const { turns } = live.digest
  const previous = openTurn(live.digest)
  if (previous && event.delivery === 'steer') return 'none'
  if (previous) previous.settled = true
  turns.push({ id: event.clientPromptId ?? crypto.randomUUID(), startedAt: at, endedAt: at, settled: false, prompt: digestLine(event.text), toolCalls: [], changes: null })
  if (turns.length > DIGEST_TURNS) turns.splice(0, turns.length - DIGEST_TURNS)
  live.reply = null
  return 'now'
}

function toolCalled(live: LiveDigest, event: EventOf<'tool_call'>, at: number): When {
  if (event.parentToolUseId) return 'none'
  const turn = openTurn(live.digest)
  if (turn) countToolCall(turn, at)
  const isSubagent = isSubagentTool(event)
  if (isSubagent) {
    const agent = addSubagent(live.digest, event.toolId, digestLine(subagentTitle(event.toolInput)), at)
    if (event.toolName === 'spawnAgent') {
      agent.canStop = true
      agent.providerTaskId = parseSubagentInput(event.toolInput).agent_thread_id
    }
  }
  return turn || isSubagent ? 'soon' : 'none'
}

function addSubagent(digest: SessionDigest, id: string, title: string, at: number): DigestSubagent {
  const existing = subagentOf(digest, id)
  if (existing) return existing
  const agent: DigestSubagent = { id, title, status: 'running', startedAt: at, endedAt: null, detail: '' }
  digest.subagents.push(agent)
  if (digest.subagents.length > DIGEST_SUBAGENTS) digest.subagents.shift()
  return agent
}

function agentTaskStarted(live: LiveDigest, event: EventOf<'background_task_started'>, at: number): When {
  const id = event.toolUseId ?? event.taskId
  const task = event.lineageTask
  const agent = task ? addSubagent(live.digest, id, digestLine(task.title), at) : subagentOf(live.digest, id)
  if (!agent) return 'none'
  if (task?.kind === 'subagent' || event.kind === 'subagent') agent.providerTaskId ??= event.taskId
  live.taskTools.set(event.taskId, id)
  agent.canStop = true
  if (task?.kind === 'workflow') {
    agent.title = digestLine(task.title)
    agent.workflow ??= { phases: [], agents: [] }
  }
  return 'soon'
}

function agentTaskProgress(live: LiveDigest, event: EventOf<'background_task_progress'>, at: number): When {
  if (!event.workflow) return 'none'
  const id = live.taskTools.get(event.taskId) ?? event.toolUseId ?? event.taskId
  const agent = addSubagent(live.digest, id, digestLine(event.description ?? 'Workflow'), at)
  live.taskTools.set(event.taskId, id)
  agent.workflow = mergeWorkflow(agent.workflow, event.workflow)
  return 'soon'
}

function mergeWorkflow(previous: DigestWorkflow | undefined, update: DigestWorkflow): DigestWorkflow {
  const phases = new Map(previous?.phases.map((phase) => [phase.index, phase]))
  for (const phase of update.phases) phases.set(phase.index, phase)
  const agents = new Map(previous?.agents.map((agent) => [agent.index, agent]))
  for (const agent of update.agents) {
    const prior = agents.get(agent.index)
    if (prior && (agent.attempt ?? prior.attempt ?? 1) <= (prior.attempt ?? 1)) {
      if (prior.state === 'completed' || prior.state === 'failed') continue
      if (prior.state === 'running' && agent.state === 'queued') continue
    }
    agents.set(agent.index, {
      ...agent,
      phaseIndex: agent.phaseIndex ?? prior?.phaseIndex,
      phaseTitle: agent.phaseTitle ?? prior?.phaseTitle,
    })
  }
  return {
    phases: [...phases.values()].sort((a, b) => a.index - b.index).slice(0, 256),
    agents: [...agents.values()].sort((a, b) => a.index - b.index).slice(0, 256),
  }
}

function agentTaskSettled(live: LiveDigest, event: EventOf<'background_task_settled'>, at: number): When {
  const id = live.taskTools.get(event.taskId) ?? event.toolUseId
  live.taskTools.delete(event.taskId)
  const agent = id ? subagentOf(live.digest, id) : undefined
  const status = event.status === 'killed' ? 'stopped' : event.status
  if (!agent || agent.status === status || (agent.status !== 'running' && status !== 'stopped')) return 'none'
  endSubagent(agent, status, agent.detail, at)
  return 'now'
}

function subagentInputStreamed(live: LiveDigest, event: EventOf<'tool_call_update' | 'tool_call_complete'>): When {
  const subagent = event.toolId ? subagentOf(live.digest, event.toolId) : undefined
  if (!subagent || !event.toolInput || event.parentToolUseId) return 'none'
  subagent.title = digestLine(subagentTitle(event.toolInput))
  return 'soon'
}

function toolAnswered(live: LiveDigest, event: EventOf<'tool_result'>, at: number): When {
  const subagent = subagentOf(live.digest, event.toolUseId)
  if (!subagent || (event.parentToolUseId && !event.isSubagentReport) || event.isAsyncLaunch || subagent.status === 'stopped'
    || (subagent.workflow && !event.isError)) return 'none'
  endSubagent(subagent, event.isError ? 'failed' : 'completed', event.content, at)
  return 'soon'
}

function subagentReported(live: LiveDigest, event: EventOf<'subagent_report'>, at: number): When {
  const subagent = subagentOf(live.digest, event.toolUseId)
  if (!subagent) return 'none'
  if (subagent.status === 'stopped') return 'none'
  endSubagent(subagent, event.isError ? 'failed' : 'completed', event.text, at)
  return 'soon'
}

function replied(live: LiveDigest, event: EventOf<'assistant_message'>): When {
  if (!event.parentToolUseId && event.text.trim()) live.reply = digestLine(event.text)
  return 'none'
}

function turnSettled(live: LiveDigest, event: EventOf<'turn_settled'>): When {
  const turn = openTurn(live.digest)
  if (turn) {
    turn.settled = true
    turn.outcome = event.outcome
    turn.endedAt = Math.max(turn.endedAt, event.settledAt)
  }
  if (live.reply) live.digest.lastReply = live.reply
  live.reply = null
  if (event.outcome !== 'completed') {
    const tracked = new Set(live.taskTools.values())
    for (const subagent of live.digest.subagents) {
      if (subagent.status === 'running' && !tracked.has(subagent.id)) endSubagent(subagent, 'stopped', '', event.settledAt)
    }
  }
  return 'now'
}

function emptyDigest(sessionId: string): SessionDigest {
  return { sessionId, turns: [], changes: null, subagents: [], lastReply: null, updatedAt: 0 }
}

function openTurn(digest: SessionDigest): DigestTurn | null {
  const last = digest.turns.at(-1)
  return last && !last.settled ? last : null
}

function subagentOf(digest: SessionDigest, toolId: string): DigestSubagent | undefined {
  return digest.subagents.find((subagent) => subagent.id === toolId)
}

function countToolCall(turn: DigestTurn, at: number): void {
  const bucket = turn.startedAt + Math.floor(Math.max(0, at - turn.startedAt) / DIGEST_TOOL_BUCKET_MS) * DIGEST_TOOL_BUCKET_MS
  const last = turn.toolCalls.at(-1)
  if (last && last[0] === bucket) last[1] += 1
  else turn.toolCalls.push([bucket, 1])
}

function endSubagent(subagent: DigestSubagent, status: 'completed' | 'failed' | 'stopped', text: string, at: number): void {
  subagent.status = status
  subagent.endedAt = at
  if (text.trim()) subagent.detail = digestLine(text)
}

