import { setTimeout as delay } from 'node:timers/promises'
import { resolve } from 'node:path'
import { z } from 'zod'
import type { NormalizedEvent, TodoItem } from '@solus/contracts/types'
import type { TurnNormalizer, TurnSummary } from '../turn-normalizer'
import type { AcpStopReason, AcpSessionUpdate, AcpToolCall, AcpToolCallContent } from './acp-protocol'

type JsonValue = AcpToolCall['rawInput']

export interface AcpToolPresentation {
  toolName: string
  toolInput?: string
  isSubagent?: boolean
  subagentType?: string
}

export type AcpToolNamer = (toolCall: AcpToolCall) => AcpToolPresentation | null
type AcpBackgroundCommand = (toolCall: AcpToolCall) => boolean

export interface AcpStepsTool {
  isStepsCall(toolCall: AcpToolCall): boolean
  stepsOf(rawInput: AcpToolCall['rawInput']): TodoItem[] | null
}

export interface AcpPlanTool {
  planOf(toolCall: AcpToolCall): { content: string; path: string } | null
}

export interface AcpChildCalls {
  note(toolCall: AcpToolCall): void
  parentOf(toolCallId: string): string | null
  toolIdOf?(toolCall: AcpToolCall): string
  transcript?: {
    poll(normalizer: AcpTurnNormalizer): Promise<NormalizedEvent[]>
    drain(normalizer: AcpTurnNormalizer, signal: AbortSignal, emit: (event: NormalizedEvent) => void): Promise<void>
  }
}

export interface AcpTurnHooks {
  planTool?: AcpPlanTool | null
  childCalls?: AcpChildCalls | null
  failureNotice?: ((text: string) => string | null) | null
}

interface ToolState {
  index: number
  parent: string | null
  kind: AcpToolCall['kind']
  title: string | null
  rawInput: JsonValue | undefined
  locations: AcpToolCall['locations']
  diff: Extract<AcpToolCallContent, { type: 'diff' }> | null
  output: string
  done: boolean
  status: AcpToolCall['status']
  exitCode: number | null
  transcriptOnly: boolean
}

const MAX_TOOL_NAME = 80
const MAX_TOOL_OUTPUT = 64 * 1024
const OUTPUT_CUT = '[Earlier output left out]\n\n'

export function boundToolOutput(text: string): string {
  if (text.length <= MAX_TOOL_OUTPUT) return text
  return OUTPUT_CUT + text.slice(-MAX_TOOL_OUTPUT).replace(/^[\uDC00-\uDFFF]/, '')
}

const commandInputSchema = z.looseObject({ command: z.string().optional(), CommandLine: z.string().optional(), cmd: z.string().optional() })
const pathInputSchema = z.looseObject({ path: z.string().optional(), file_path: z.string().optional(), filePath: z.string().optional(), absolute_path: z.string().optional() })
const outputFieldsSchema = z.looseObject({ output: z.string().optional(), stdout: z.string().optional(), content: z.string().optional(), result: z.string().optional() })
const exitCodeSchema = z.number().int().nullish().catch(undefined)
const exitFieldsSchema = z.looseObject({ exit_code: exitCodeSchema, exitCode: exitCodeSchema })
const MCP_NAME = /^(?!.*__)[A-Za-z0-9_.-]+$/
const RESERVED_MCP_SERVER = 'solus'
const proxiedMcpInputSchema = z.looseObject({ ServerName: z.string().regex(MCP_NAME), ToolName: z.string().regex(MCP_NAME), Arguments: z.json().optional() })

function commandOf(rawInput: JsonValue | undefined): string | null {
  const input = commandInputSchema.safeParse(rawInput)
  return input.success ? input.data.command || input.data.CommandLine || input.data.cmd || null : null
}

function pathOf(rawInput: JsonValue | undefined): string | null {
  const input = pathInputSchema.safeParse(rawInput)
  return input.success ? input.data.path || input.data.file_path || input.data.filePath || input.data.absolute_path || null : null
}

function exitCodeOf(rawOutput: JsonValue | undefined): number | null {
  const fields = exitFieldsSchema.safeParse(rawOutput)
  if (!fields.success) return null
  return fields.data.exit_code ?? fields.data.exitCode ?? null
}

function presentProxiedMcpTool(title: string | null, rawInput: JsonValue | undefined): AcpToolPresentation | null {
  const tool = /^MCP Tool (?<tool>\S+?)\??$/.exec((title ?? '').trim())?.groups?.tool
  const input = proxiedMcpInputSchema.safeParse(rawInput)
  if (!tool || !input.success || input.data.ToolName !== tool || input.data.ServerName.toLowerCase() === RESERVED_MCP_SERVER) return null
  const presentation: AcpToolPresentation = { toolName: `mcp__${input.data.ServerName}__${tool}` }
  if (input.data.Arguments !== undefined) presentation.toolInput = JSON.stringify(input.data.Arguments)
  return presentation
}

export function presentAcpTool(tool: Pick<ToolState, 'kind' | 'title' | 'rawInput' | 'locations' | 'diff'>): AcpToolPresentation {
  return presentProxiedMcpTool(tool.title, tool.rawInput) ?? presentKindTool(tool)
}

function presentKindTool(tool: Pick<ToolState, 'kind' | 'title' | 'rawInput' | 'locations' | 'diff'>): AcpToolPresentation {
  const path = tool.diff?.path ?? tool.locations?.[0]?.path ?? pathOf(tool.rawInput)
  if (tool.kind === 'edit') {
    if (!tool.diff) return path ? { toolName: 'Edit', toolInput: JSON.stringify({ file_path: path }) } : { toolName: 'Edit' }
    return { toolName: 'Edit', toolInput: JSON.stringify({ file_path: tool.diff.path, old_string: tool.diff.oldText ?? '', new_string: tool.diff.newText }) }
  }
  if (tool.kind === 'execute') {
    const command = commandOf(tool.rawInput) ?? tool.title ?? ''
    return { toolName: 'Bash', toolInput: JSON.stringify({ command }) }
  }
  if (tool.kind === 'read' && path) return { toolName: 'Read', toolInput: JSON.stringify({ file_path: path }) }
  const title = (tool.title ?? '').trim()
  const toolName = title ? (title.length > MAX_TOOL_NAME ? `${title.slice(0, MAX_TOOL_NAME - 1)}…` : title) : tool.kind ?? 'Tool'
  return tool.rawInput === undefined ? { toolName } : { toolName, toolInput: JSON.stringify(tool.rawInput) }
}

function contentText(content: AcpToolCall['content']): string {
  let text = ''
  for (const item of content ?? []) {
    if (item.type === 'content' && item.content.text) text += item.content.text
  }
  return text
}

function outputText(value: JsonValue | undefined): string {
  if (value === undefined || value === null) return ''
  const text = z.string().safeParse(value)
  if (text.success) return text.data
  const fields = outputFieldsSchema.safeParse(value)
  const field = fields.success ? fields.data.output || fields.data.stdout || fields.data.content || fields.data.result : undefined
  return field || JSON.stringify(value)
}

export class AcpTurnNormalizer implements TurnNormalizer<AcpSessionUpdate> {
  private readonly tools = new Map<string, ToolState>()
  private thought: { id: string; text: string } | null = null
  private nextThought = 1
  private interrupted = false
  readonly summary: TurnSummary = { toolCallCount: 0, sawRateLimit: false, sawProtocolError: false, permissionDenials: [] }

  private readonly stepsCalls = new Set<string>()
  failureReport: string | null = null
  private readonly planCalls = new Map<string, { content: string; path: string }>()

  constructor(
    private readonly nameTool: AcpToolNamer = () => null,
    private readonly stepsTool: AcpStepsTool | null = null,
    private readonly hooks: AcpTurnHooks = {},
  ) {}

  push(update: AcpSessionUpdate): NormalizedEvent[] {
    if (this.interrupted) return []
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = update.content.text
        if (update.content.type !== 'text' || !text) return []
        const failure = this.hooks.failureNotice?.(text)
        if (failure) {
          this.failureReport = failure
          return this.closeThought()
        }
        return [...this.closeThought(), { type: 'text_chunk', text, streaming: true }]
      }
      case 'agent_thought_chunk': {
        const text = update.content.text
        if (update.content.type !== 'text' || !text) return []
        const events: NormalizedEvent[] = []
        if (!this.thought) {
          this.thought = { id: `thought-${this.nextThought++}`, text: '' }
          events.push({ type: 'thinking', state: 'start', thoughtId: this.thought.id })
        }
        this.thought.text += text
        events.push({ type: 'thinking', state: 'update', thoughtId: this.thought.id, text: this.thought.text })
        return events
      }
      case 'tool_call':
      case 'tool_call_update':
        return this.pushTool(update)
      case 'plan':
        return [{ type: 'progress', todos: update.entries.map((entry) => ({ content: entry.content, status: entry.status })) }]
      case 'usage_update':
        return [{ type: 'usage', context: { usedTokens: update.used, windowTokens: update.size } }]
      default:
        return []
    }
  }

  private pushTool(update: AcpToolCall): NormalizedEvent[] {
    if (this.stepsTool && (this.stepsCalls.has(update.toolCallId) || this.stepsTool.isStepsCall(update))) return this.pushSteps(update, this.stepsTool)
    const plan = this.pushPlan(update)
    if (plan) return plan
    const children = this.hooks.childCalls
    children?.note(update)
    const toolCallId = children?.toolIdOf?.(update) ?? update.toolCallId
    const call = toolCallId === update.toolCallId ? update : { ...update, toolCallId }
    const existing = this.tools.get(toolCallId)
    if (existing) existing.transcriptOnly = false
    return [...this.closeThought(), ...this.projectToolCall(call, 'acp')]
  }

  projectToolCall(call: AcpToolCall, source: 'transcript' | 'acp' = 'transcript'): NormalizedEvent[] {
    const start = this.startTool(call, source === 'transcript')
    return [...start, ...this.updateTool(call, start.length > 0)]
  }

  async followChildTranscripts(
    signal: AbortSignal,
    work: () => Promise<AcpStopReason>,
    emit: (event: NormalizedEvent) => void,
  ): Promise<AcpStopReason> {
    const children = this.hooks.childCalls?.transcript
    if (!children) return work()
    const stop = new AbortController()
    const polling = (async () => {
      const pollSignal = AbortSignal.any([stop.signal, signal])
      while (!pollSignal.aborted) {
        await delay(1_000, undefined, { signal: pollSignal }).catch(() => {})
        if (pollSignal.aborted) break
        for (const event of await children.poll(this)) emit(event)
      }
    })()
    let reason: AcpStopReason
    try {
      reason = await work()
    } finally {
      stop.abort()
      await polling
    }
    if (reason !== 'cancelled' && !signal.aborted) await children.drain(this, signal, emit)
    return reason
  }

  hasOpenTools(released: ReadonlySet<string>): boolean {
    for (const [id, tool] of this.tools) if (!tool.done && !tool.transcriptOnly && !released.has(id)) return true
    return false
  }

  kindOf(toolCallId: string): AcpToolCall['kind'] {
    return this.tools.get(toolCallId)?.kind
  }

  endOpenTools(status: 'completed' | 'failed'): NormalizedEvent[] {
    return Array.from(this.tools).flatMap(([toolCallId, tool]) => tool.done ? [] : this.updateTool({ toolCallId, status }, false))
  }

  *runningCommands(isCommand: AcpBackgroundCommand): IterableIterator<{ id: string; command: string }> {
    for (const [toolCallId, tool] of this.tools) {
      if (tool.status === 'in_progress' && !tool.done && !tool.parent && !tool.transcriptOnly &&
        isCommand({ toolCallId, kind: tool.kind, title: tool.title, rawInput: tool.rawInput })) {
        yield { id: toolCallId, command: (commandOf(tool.rawInput) ?? tool.title ?? 'Command').slice(0, 80) }
      }
    }
  }

  detachCommand(toolCallId: string): AcpTurnNormalizer {
    const detached = new AcpTurnNormalizer(this.nameTool)
    detached.tools.set(toolCallId, this.tools.get(toolCallId)!)
    return detached
  }

  interrupt(): void {
    this.interrupted = true
  }

  finish(): NormalizedEvent[] {
    return this.interrupted ? [] : this.closeThought()
  }

  completeServedRead(path: string, isClientRead: (title: string) => boolean, cwd?: string): NormalizedEvent[] {
    const served = cwd ? resolve(cwd, path) : resolve(path)
    for (const [toolCallId, tool] of this.tools) {
      const target = tool.locations?.[0]?.path ?? pathOf(tool.rawInput)
      if (tool.done || !tool.title || !isClientRead(tool.title) || !target || (cwd ? resolve(cwd, target) : resolve(target)) !== served) continue
      return this.updateTool({ toolCallId, status: 'completed' }, false)
    }
    return []
  }

  private pushSteps(update: AcpToolCall, stepsTool: AcpStepsTool): NormalizedEvent[] {
    if (update.status === 'completed' || update.status === 'failed') this.stepsCalls.delete(update.toolCallId)
    else this.stepsCalls.add(update.toolCallId)
    const todos = stepsTool.stepsOf(update.rawInput)
    return todos ? [...this.closeThought(), { type: 'progress', todos }] : []
  }

  private pushPlan(update: AcpToolCall): NormalizedEvent[] | null {
    const plan = this.planCalls.get(update.toolCallId) ?? this.hooks.planTool?.planOf(update)
    if (!plan) return null
    this.planCalls.set(update.toolCallId, plan)
    if (update.status !== 'completed' && update.status !== 'failed') return []
    this.planCalls.delete(update.toolCallId)
    if (update.status === 'failed') return []
    const toolCallId = update.toolCallId
    return [...this.closeThought(), { type: 'plan', planContent: plan.content, planFilePath: plan.path, questionId: toolCallId, options: [], planToolUseId: toolCallId }]
  }

  private closeThought(): NormalizedEvent[] {
    const thought = this.thought
    if (!thought) return []
    this.thought = null
    return [{ type: 'thinking', state: 'stop', thoughtId: thought.id, text: thought.text }]
  }

  private presentation(tool: ToolState, toolCall: AcpToolCall): AcpToolPresentation {
    return this.nameTool(toolCall) ?? presentAcpTool(tool)
  }

  private startTool(toolCall: AcpToolCall, transcriptOnly = false): NormalizedEvent[] {
    if (this.tools.has(toolCall.toolCallId)) return []
    const tool: ToolState = {
      index: this.summary.toolCallCount,
      parent: this.hooks.childCalls?.parentOf(toolCall.toolCallId) ?? null,
      kind: toolCall.kind ?? 'other',
      title: toolCall.title ?? null,
      rawInput: toolCall.rawInput,
      locations: toolCall.locations,
      diff: null,
      output: '',
      done: false,
      status: toolCall.status,
      exitCode: null,
      transcriptOnly,
    }
    this.tools.set(toolCall.toolCallId, tool)
    this.summary.toolCallCount += 1
    const { toolName, toolInput, isSubagent, subagentType } = this.presentation(tool, toolCall)
    const event: NormalizedEvent = { type: 'tool_call', toolName, toolId: toolCall.toolCallId, index: tool.index, startedAtMs: Date.now() }
    if (toolInput !== undefined) event.toolInput = toolInput
    if (tool.parent) event.parentToolUseId = tool.parent
    if (isSubagent) {
      event.isSubagent = true
      if (subagentType) event.subagentType = subagentType
    }
    return [event]
  }

  private mergeInput(tool: ToolState, toolCall: AcpToolCall, justStarted: boolean): boolean {
    let changed = false
    if (!justStarted) {
      if (toolCall.kind) tool.kind = toolCall.kind
      if (toolCall.title) { tool.title = toolCall.title; changed = true }
      if (toolCall.rawInput !== undefined) { tool.rawInput = toolCall.rawInput; changed = true }
      if (toolCall.locations?.length) { tool.locations = toolCall.locations; changed = true }
    }
    const diff = toolCall.content?.find((item): item is Extract<AcpToolCallContent, { type: 'diff' }> => item.type === 'diff')
    if (diff) { tool.diff = diff; changed = true }
    return changed
  }

  private updateTool(toolCall: AcpToolCall, justStarted: boolean): NormalizedEvent[] {
    const tool = this.tools.get(toolCall.toolCallId)
    if (!tool || tool.done) return []
    if (toolCall.status) tool.status = toolCall.status
    const reportedExitCode = exitCodeOf(toolCall.rawOutput)
    if (reportedExitCode !== null) tool.exitCode = reportedExitCode
    const events: NormalizedEvent[] = []
    const inputChanged = this.mergeInput(tool, toolCall, justStarted)
    const text = contentText(toolCall.content)
    if (text) tool.output = boundToolOutput(text)
    if (inputChanged || text) {
      const update: NormalizedEvent = { type: 'tool_call_update', toolId: toolCall.toolCallId, index: tool.index }
      if (tool.parent) update.parentToolUseId = tool.parent
      if (inputChanged) {
        const { toolInput } = this.presentation(tool, toolCall)
        if (toolInput !== undefined) update.toolInput = toolInput
      }
      if (text) update.content = tool.output
      events.push(update)
    }
    if (toolCall.status === 'completed' || toolCall.status === 'failed') events.push(...this.completeTool(tool, toolCall))
    return events
  }

  private completeTool(tool: ToolState, toolCall: AcpToolCall): NormalizedEvent[] {
    tool.done = true
    const exitCode = tool.kind === 'execute' ? tool.exitCode : null
    const failed = toolCall.status === 'failed' || (exitCode !== null && exitCode !== 0)
    const result = tool.output || boundToolOutput(outputText(toolCall.rawOutput))
    const outcome = exitCode === null ? { status: failed ? 'failed' : 'completed' } : { status: failed ? 'failed' : 'completed', exitCode }
    const complete: NormalizedEvent = { type: 'tool_call_complete', index: tool.index, toolId: toolCall.toolCallId, completedAtMs: Date.now(), outcome }
    const toolResult: NormalizedEvent = { type: 'tool_result', toolUseId: toolCall.toolCallId, content: result, isError: failed }
    if (tool.parent) {
      complete.parentToolUseId = tool.parent
      toolResult.parentToolUseId = tool.parent
    }
    return [complete, toolResult]
  }
}
