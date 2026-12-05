import type { NormalizedEvent } from '@solus/contracts/types'
import type { CodexAppServerClient } from './codex-agent'
import type { CodexTurnNormalizer } from './codex-event-normalizer'
import type { CodexServerNotification } from './codex-protocol'
import { codexSpawnedThreadLinks } from './codex-utils'
import type { Turn } from './generated/v2/Turn'
import type { TurnStatus } from './generated/v2/TurnStatus'

export interface NativeChildOwner {
  sessionId: string
  client: CodexAppServerClient
  normalizer: CodexTurnNormalizer
}

type BackgroundTaskStatus = Extract<NormalizedEvent, { type: 'background_task_settled' }>['status']

export interface SettledChild {
  sessionId: string
  client: CodexAppServerClient
  status: BackgroundTaskStatus
  threadId: string
  report: string | null
}

export interface ChildTurn {
  sessionId: string
  threadId: string
  turnId: string
  client: CodexAppServerClient
}

export type ChildStop = Omit<ChildTurn, 'turnId'> & { turnId: string | null }

interface NativeChild extends NativeChildOwner {
  toolUseId: string
  turnId: string | null
  isWorking: boolean
  isDetached: boolean
  isStopping: boolean
  wakesRoot: boolean
  answer: string | null
}

function isCardEvent(event: NormalizedEvent): boolean {
  if (event.type === 'subagent_running') return true
  return 'parentToolUseId' in event && !!event.parentToolUseId
}

function threadIdOf(message: CodexServerNotification): string | null {
  return 'threadId' in message.params ? message.params.threadId ?? null : null
}

function settledStatus(child: NativeChild, turnStatus: TurnStatus): BackgroundTaskStatus {
  if (child.isStopping || turnStatus === 'interrupted') return 'stopped'
  return turnStatus === 'completed' ? 'completed' : 'failed'
}

function childReport(child: NativeChild, turn: Turn): string {
  if (turn.status === 'failed') return turn.error?.message ?? ''
  for (let index = turn.items.length - 1; index >= 0; index--) {
    const item = turn.items[index]!
    if (item.type === 'agentMessage' && item.text) return item.text
  }
  return child.answer ?? ''
}

function turnEnd(threadId: string, turnId: string | null, status: TurnStatus, error: string | null): CodexServerNotification {
  return {
    method: 'turn/completed',
    params: {
      threadId,
      turn: {
        id: turnId ?? '',
        items: [],
        itemsView: 'notLoaded',
        status,
        error: error === null ? null : { message: error, codexErrorInfo: null, additionalDetails: null },
        startedAt: null,
        completedAt: null,
        durationMs: null,
      },
    },
  }
}

export class CodexNativeChildren {
  private readonly children = new Map<string, NativeChild>()

  constructor(private readonly hooks: {
    emit: (sessionId: string, event: NormalizedEvent) => void
    settled: (child: SettledChild) => void
    interrupt: (turn: ChildTurn) => void
  }) {}

  observeRootRunEvent(message: CodexServerNotification, owner: NativeChildOwner, rootThreadId: string | null): void {
    if (message.method === 'item/started' || message.method === 'item/completed') {
      const item = message.params.item
      const isDirect = threadIdOf(message) === rootThreadId
      for (const link of codexSpawnedThreadLinks(item)) this.link(link.threadId, link.toolId, owner, isDirect)
      if (item.type === 'subAgentActivity' && item.kind === 'interrupted') this.stopWorking(item.agentThreadId, owner)
      return
    }
    const threadId = threadIdOf(message)
    if (!threadId || threadId === rootThreadId) return
    const child = this.children.get(threadId)
    if (child?.normalizer !== owner.normalizer) return
    if (message.method === 'turn/started') {
      child.isWorking = true
      child.turnId = message.params.turn.id
    }
    if (message.method === 'turn/completed') this.stopWorking(threadId, owner)
  }

  private link(threadId: string, toolUseId: string, owner: NativeChildOwner, isDirect: boolean): void {
    const child = this.children.get(threadId)
    if (child?.normalizer === owner.normalizer) return
    if (child?.isDetached) {
      this.children.delete(threadId)
      this.reportSettled(threadId, child, 'completed', null)
    }
    this.children.set(threadId, { ...owner, toolUseId, turnId: null, isWorking: true, isDetached: false, isStopping: false, wakesRoot: isDirect, answer: null })
  }

  private stopWorking(threadId: string, owner: NativeChildOwner): void {
    const child = this.children.get(threadId)
    if (child?.normalizer !== owner.normalizer || child.isDetached) return
    child.isWorking = false
    child.turnId = null
  }

  detach(sessionId: string): string[] {
    const detached: string[] = []
    for (const [threadId, child] of this.children) {
      if (child.sessionId !== sessionId || child.isDetached) continue
      if (!child.isWorking) {
        this.children.delete(threadId)
        continue
      }
      child.isDetached = true
      detached.push(threadId)
      this.hooks.emit(sessionId, { type: 'background_task_started', taskId: threadId, toolUseId: child.toolUseId, kind: 'subagent' })
    }
    return detached
  }

  release(sessionId: string): void {
    for (const [threadId, child] of this.children) {
      if (child.sessionId === sessionId && !child.isDetached) this.children.delete(threadId)
    }
  }

  deliver(message: CodexServerNotification): boolean {
    const threadId = threadIdOf(message)
    const child = threadId ? this.children.get(threadId) : undefined
    if (!threadId || !child?.isDetached) return false
    if (message.method === 'turn/started') {
      const isStopPending = child.isStopping && !child.turnId
      child.turnId = message.params.turn.id
      if (isStopPending) this.hooks.interrupt({ sessionId: child.sessionId, threadId, turnId: child.turnId, client: child.client })
    }
    if (message.method === 'item/completed' && message.params.item.type === 'agentMessage' && message.params.item.text) {
      child.answer = message.params.item.text
    }
    if (message.method === 'turn/completed') this.children.delete(threadId)
    for (const event of child.normalizer.push(message)) {
      if (isCardEvent(event)) this.hooks.emit(child.sessionId, event)
    }
    if (message.method === 'turn/completed') {
      const status = settledStatus(child, message.params.turn.status)
      const isOwnEnd = status === 'completed' || status === 'failed'
      this.reportSettled(threadId, child, status, child.wakesRoot && isOwnEnd ? childReport(child, message.params.turn) : null)
    }
    return true
  }

  private reportSettled(threadId: string, child: NativeChild, status: BackgroundTaskStatus, report: string | null): void {
    this.hooks.emit(child.sessionId, { type: 'background_task_settled', taskId: threadId, toolUseId: child.toolUseId, status })
    this.hooks.settled({ sessionId: child.sessionId, client: child.client, status, threadId, report })
  }

  hasDetached(sessionId: string): boolean {
    for (const child of this.children.values()) {
      if (child.sessionId === sessionId && child.isDetached) return true
    }
    return false
  }

  hasWorkOn(client: CodexAppServerClient): boolean {
    for (const child of this.children.values()) {
      if (child.client === client && child.isWorking) return true
    }
    return false
  }

  runningTurnsOf(sessionId: string): ChildTurn[] {
    const turns: ChildTurn[] = []
    for (const [threadId, child] of this.children) {
      if (child.sessionId === sessionId && !child.isDetached && child.turnId) turns.push({ sessionId, threadId, turnId: child.turnId, client: child.client })
    }
    return turns
  }

  stopsOf(sessionId: string): ChildStop[] {
    const stops: ChildStop[] = []
    for (const threadId of this.children.keys()) {
      const stop = this.taskToStop(sessionId, threadId)
      if (stop) stops.push(stop)
    }
    return stops
  }

  taskToStop(sessionId: string, taskId: string): ChildStop | null {
    const child = this.children.get(taskId)
    if (!child?.isDetached || child.sessionId !== sessionId) return null
    child.isStopping = true
    child.wakesRoot = false
    return { sessionId, threadId: taskId, turnId: child.turnId, client: child.client }
  }

  stopsForTool(sessionId: string, toolId: string) {
    const active: ChildTurn[] = []
    const detached: ChildStop[] = []
    for (const [threadId, child] of this.children) {
      if (child.sessionId !== sessionId || child.toolUseId !== toolId || !child.isWorking) continue
      const stop = this.taskToStop(sessionId, threadId)
      if (stop) detached.push(stop)
      else if (child.turnId) active.push({ sessionId, threadId, turnId: child.turnId, client: child.client })
    }
    return { active, detached }
  }

  abandonStop(threadId: string): void {
    const child = this.children.get(threadId)
    if (child?.isDetached) child.isStopping = false
  }

  resolveStop(threadId: string, turns: Turn[]): ChildTurn | null {
    const child = this.children.get(threadId)
    if (!child?.isDetached) return null
    const running = turns.findLast((turn) => turn.status === 'inProgress')
    if (running) {
      child.turnId = running.id
      return { sessionId: child.sessionId, threadId, turnId: running.id, client: child.client }
    }
    const ended = turns.at(-1)
    if (!ended) return null
    child.isStopping = false
    this.deliver({ method: 'turn/completed', params: { threadId, turn: ended } })
    return null
  }

  releaseClient(client: CodexAppServerClient): void {
    for (const [threadId, child] of this.children) {
      if (child.client !== client) continue
      this.children.delete(threadId)
      if (!child.isDetached) continue
      for (const event of child.normalizer.push(turnEnd(threadId, child.turnId, 'failed', 'Codex app-server exited'))) {
        if (isCardEvent(event)) this.hooks.emit(child.sessionId, event)
      }
      this.reportSettled(threadId, child, 'killed', null)
    }
  }

  clear(): void {
    this.children.clear()
  }
}
