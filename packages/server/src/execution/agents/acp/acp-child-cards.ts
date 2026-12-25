import { randomUUID } from 'node:crypto'
import type { AgentId, NormalizedEvent } from '@solus/contracts/types'
import { isSubagentTranscriptEvent, parentSubagentEvent } from '../subagent-events'
import type { AcpChildSession, AcpChildSessions, AcpChildStep } from './acp-child-sessions'
import type { AcpToolCall } from './acp-protocol'
import { AcpTurnNormalizer, type AcpToolNamer } from './acp-turn-normalizer'

interface ChildView {
  child: AcpChildSession
  normalizer: AcpTurnNormalizer
  launchIds: Set<string>
  launchId: string | null
  prompt: string
  rowId: string | null
  isOpen: boolean
  hasWorked: boolean
  shownInput: string
  messageId: string | null
  text: string
  reply: string
}

function isLaunchKind(kind: AcpToolCall['kind']): boolean {
  return kind == null || kind === 'other' || kind === 'think'
}

export class AcpChildCards {
  private readonly views = new Map<string, ChildView>()
  private cardCount = 0

  constructor(
    private readonly children: AcpChildSessions,
    private readonly root: AcpTurnNormalizer,
    private readonly nameTool: AcpToolNamer,
    private readonly agentId: AgentId,
  ) {}

  get toolCallCount(): number {
    let count = this.cardCount
    for (const view of this.views.values()) count += view.normalizer.summary.toolCallCount
    return count
  }

  get isWorking(): boolean {
    for (const { child } of this.views.values()) if (child.activity === 'working') return true
    return false
  }

  coversLaunch(parentSessionId: string, { toolCallId, kind }: AcpToolCall): boolean {
    if (!isLaunchKind(kind)) return false
    for (const { child, launchIds, rowId } of this.views.values()) {
      if (child.parentId === parentSessionId && launchIds.has(toolCallId)) return rowId === toolCallId || this.launchTool(child, toolCallId) === 'unseen'
    }
    return false
  }

  toolId(child: AcpChildSession, toolCallId: string): string {
    return `${child.id}:${toolCallId}`
  }

  push(step: AcpChildStep): NormalizedEvent[] {
    const view = this.viewOf(step.child)
    if (step.kind === 'changed') return this.settle(view)
    if (step.kind === 'delegated') {
      view.launchIds.add(step.launchId)
      view.launchId = step.launchId
      view.prompt = step.prompt
      return view.isOpen || this.children.isBusy(step.child) ? this.open(view) : []
    }
    const { child, update } = step
    if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return this.pushOther(view, update)
    return this.coversLaunch(child.id, update) ? [] : this.pushTool(child, update)
  }

  pushTool(child: AcpChildSession, call: AcpToolCall): NormalizedEvent[] {
    const view = this.viewOf(child)
    const scoped = { ...call, toolCallId: this.toolId(child, call.toolCallId), sessionUpdate: 'tool_call_update' as const }
    return [...this.open(view), ...this.closeMessage(view), ...this.inCard(view, view.normalizer.push(scoped))]
  }

  finish(interruption: string | null): NormalizedEvent[] {
    return Array.from(this.views.values()).toReversed().flatMap((view) => {
      if (!view.isOpen) return this.closeMessage(view)
      const wasStopped = interruption !== null || view.child.activity === 'working'
      return this.close(view, wasStopped ? { failed: true, notice: interruption ?? 'The subagent did not finish.' } : view.child.end ?? { failed: false, notice: null })
    })
  }

  private viewOf(child: AcpChildSession): ChildView {
    let view = this.views.get(child.id)
    if (!view) {
      const parent = this.children.get(child.parentId)
      if (parent) this.viewOf(parent)
      view = {
        child, normalizer: new AcpTurnNormalizer(this.nameTool), launchIds: new Set(), launchId: null, prompt: '', rowId: null, isOpen: false, hasWorked: false,
        shownInput: '', messageId: null, text: '', reply: '',
      }
      this.views.set(child.id, view)
    }
    return view
  }

  private pushOther(view: ChildView, update: Extract<AcpChildStep, { kind: 'update' }>['update']): NormalizedEvent[] {
    if (update.sessionUpdate === 'agent_message_chunk') {
      const text = update.content.type === 'text' ? update.content.text : undefined
      if (!text) return []
      const messageId = String(update.messageId ?? '')
      const before = [...this.open(view), ...(view.messageId !== null && view.messageId !== messageId ? this.closeMessage(view) : [])]
      view.messageId = messageId
      const shown = view.text ? text : text.trimStart()
      view.text += shown
      return [...before, ...this.inCard(view, view.normalizer.push({ ...update, content: { type: 'text', text: shown } }))]
    }
    if (update.sessionUpdate !== 'agent_thought_chunk' && update.sessionUpdate !== 'plan') return []
    return [...this.open(view), ...this.closeMessage(view), ...this.inCard(view, view.normalizer.push(update))]
  }

  private launchTool(child: AcpChildSession, toolCallId: string): 'unseen' | 'launch' | 'other' {
    const parent = this.children.get(child.parentId)
    const kind = parent ? this.viewOf(parent).normalizer.kindOf(this.toolId(parent, toolCallId)) : this.root.kindOf(toolCallId)
    if (kind === undefined) return 'unseen'
    return isLaunchKind(kind) ? 'launch' : 'other'
  }

  private isDirect(view: ChildView): boolean {
    return this.children.topOf(view.child) === view.child
  }

  private cardOf(view: ChildView): string {
    return this.viewOf(this.children.topOf(view.child)).rowId!
  }

  private inCard(view: ChildView, events: NormalizedEvent[]): NormalizedEvent[] {
    const isDirect = this.isDirect(view)
    const card = this.cardOf(view)
    return events.flatMap((event): NormalizedEvent[] => {
      if (!isSubagentTranscriptEvent(event)) return []
      if (!isDirect && (event.type === 'text_chunk' || event.type === 'thinking' || event.type === 'progress')) return []
      const owned = parentSubagentEvent(event, card)
      if (owned.type === 'thinking' && owned.thoughtId) owned.thoughtId = `${card}:${owned.thoughtId}`
      if (owned.type === 'tool_call') {
        delete owned.isSubagent
        delete owned.subagentType
      }
      return [owned]
    })
  }

  private inputOf({ child, prompt }: ChildView): string {
    const description = child.title?.trim() || child.description?.trim()
    return JSON.stringify({ ...(description && { description }), ...(prompt && { prompt }) })
  }

  private open(view: ChildView): NormalizedEvent[] {
    const parent = this.children.get(view.child.parentId)
    const events = parent ? this.open(this.viewOf(parent)) : []
    if (!view.isOpen && view.rowId && !this.children.isBusy(view.child)) return events
    const toolInput = this.inputOf(view)
    if (view.isOpen) {
      if (!view.rowId || toolInput === view.shownInput) return events
      view.shownInput = toolInput
      return [...events, { type: 'tool_call_update', toolId: view.rowId, index: 0, toolInput, ...(parent && { parentToolUseId: this.cardOf(view) }) }]
    }
    view.isOpen = true
    view.reply = ''
    if (view.rowId && !parent) return [...events, { type: 'subagent_running', toolUseId: view.rowId }, ...this.open(view)]
    view.shownInput = toolInput
    const launchId = view.launchId && this.launchTool(view.child, view.launchId) === 'launch' ? view.launchId : null
    if (parent && launchId) {
      view.rowId = null
      return events
    }
    view.rowId = launchId ?? `agent_${randomUUID()}`
    if (!launchId) this.cardCount += 1
    const row: NormalizedEvent = { type: 'tool_call', toolName: 'Agent', toolId: view.rowId, index: 0, toolInput, startedAtMs: Date.now() }
    if (parent) row.parentToolUseId = this.cardOf(view)
    else {
      row.isSubagent = true
      row.subagentType = this.agentId
    }
    return [...events, row]
  }

  private closeMessage(view: ChildView): NormalizedEvent[] {
    const text = view.text.trim()
    view.text = ''
    view.messageId = null
    if (!text) return []
    view.reply = text
    return this.isDirect(view) ? [{ type: 'assistant_message', text, parentToolUseId: this.cardOf(view) }] : []
  }

  private settle(view: ChildView): NormalizedEvent[] {
    const { child } = view
    if (this.children.isBusy(child)) {
      view.hasWorked = true
      return view.isOpen || view.rowId ? this.open(view) : []
    }
    if (!child.end) return []
    const opened = view.hasWorked && !view.isOpen && !view.rowId ? this.open(view) : []
    const closed = view.isOpen ? this.close(view, child.end) : []
    const parent = this.children.get(child.parentId)
    return [...opened, ...closed, ...(parent ? this.settle(this.viewOf(parent)) : [])]
  }

  private close(view: ChildView, { failed, notice }: { failed: boolean; notice: string | null }): NormalizedEvent[] {
    const events = [
      ...this.inCard(view, [...view.normalizer.finish(), ...view.normalizer.endOpenTools(failed ? 'failed' : 'completed')]),
      ...this.closeMessage(view),
    ]
    view.isOpen = false
    view.hasWorked = false
    if (!view.rowId) return events
    const content = [view.reply, notice].filter(Boolean).join('\n\n')
    if (this.isDirect(view)) return [...events, { type: 'tool_result', toolUseId: view.rowId, isSubagentReport: true, content, isError: failed }]
    const parentToolUseId = this.cardOf(view)
    return [
      ...events,
      { type: 'tool_call_complete', index: 0, toolId: view.rowId, completedAtMs: Date.now(), outcome: { status: failed ? 'failed' : 'completed' }, parentToolUseId },
      { type: 'tool_result', toolUseId: view.rowId, content, isError: failed, parentToolUseId },
    ]
  }
}
