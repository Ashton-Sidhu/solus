import { StringDecoder } from 'node:string_decoder'
import { stripVTControlCharacters } from 'node:util'
import { sessionUpdateSchema, type AcpSessionUpdate, type AcpToolCall, type AcpToolCallContent } from './acp-protocol'
import { boundToolOutput } from './acp-turn-normalizer'
import type { AcpV2ContentBlock, AcpV2SessionUpdate, AcpV2ToolCall, AcpV2ToolContent } from './acp-v2-protocol'

type DiffContent = Extract<AcpV2ToolContent, { type: 'diff' }>
type ProseUpdate = 'agent_message_chunk' | 'agent_thought_chunk'

interface TerminalState {
  decoder: StringDecoder
  output: string
  exitCode: number | null
}

interface ContextState {
  used?: number | null
  size?: number | null
}

interface ToolState {
  call: AcpToolCall
  content: AcpV2ToolContent[]
}

const MAX_TERMINAL_OUTPUT = 128 * 1024

function textOf(content: readonly AcpV2ContentBlock[]): string {
  return content.map((block) => block.type === 'text' ? block.text ?? '' : '').join('')
}

export function patchTexts(diff: DiffContent): Array<{ oldText: string; newText: string }> {
  const { changes, patch } = diff
  const text = patch?.format === 'git_patch' ? patch.text : ''
  const sections = text.split(/^(?=diff --git )/m).filter((section) => section.trim())
  return changes.map((change, index) => {
    const named = sections.find((section) => {
      const header = section.split(/^@@/m, 1)[0]!
      return Array.from(header.matchAll(/^(?:---|\+\+\+) (?:[ab]\/)?(.+?)\t?$/gm), (match) => match[1]!)
        .some((path) => change.path === path || change.path === `/${path}` || change.path.endsWith(`/${path}`))
    })
    const section = named ?? (sections.length === changes.length ? sections[index]! : '')
    const oldLines: string[] = []
    const newLines: string[] = []
    let inHunk = false
    for (const line of section.split('\n')) {
      if (line.startsWith('@@')) inHunk = true
      else if (!inHunk || line.startsWith('\\')) continue
      else if (line.startsWith('-')) oldLines.push(line.slice(1))
      else if (line.startsWith('+')) newLines.push(line.slice(1))
      else if (line.startsWith(' ')) {
        oldLines.push(line.slice(1))
        newLines.push(line.slice(1))
      }
    }
    return { oldText: oldLines.join('\n'), newText: newLines.join('\n') }
  })
}

export class AcpV2Updates {
  private readonly prose = new Map<string, string>()
  private lastProse: string | null = null
  private readonly tools = new Map<string, ToolState>()
  private readonly finished = new Set<string>()
  private readonly terminals = new Map<string, TerminalState>()
  private readonly context: ContextState = {}

  translate(update: AcpV2SessionUpdate): AcpSessionUpdate | null {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk':
        return this.appendProse(update.sessionUpdate, update.messageId, textOf([update.content]))
      case 'agent_message':
        return update.content ? this.replaceProse('agent_message_chunk', update.messageId, textOf(update.content)) : null
      case 'agent_thought':
        return update.content ? this.replaceProse('agent_thought_chunk', update.messageId, textOf(update.content)) : null
      case 'tool_call_update':
        return this.translateTool(update)
      case 'tool_call_content_chunk':
        return this.appendToolContent(update.toolCallId, update.content)
      case 'terminal_update':
        return this.updateTerminal(update)
      case 'terminal_output_chunk':
        return this.appendTerminalOutput(update.terminalId, update.data)
      case 'plan_update':
        if (update.plan.type !== 'items') return null
        return sessionUpdateSchema.safeParse({ sessionUpdate: 'plan', entries: update.plan.entries?.filter(({ status }) => status !== 'cancelled') }).data ?? null
      case 'plan_removed':
        return { sessionUpdate: 'plan', entries: [] }
      case 'usage_update':
        return this.updateContext(update)
      case 'available_commands_update':
        return sessionUpdateSchema.safeParse(update).data ?? null
      case 'config_option_update':
        return { sessionUpdate: 'config_option_update', configOptions: update.configOptions }
      default:
        return null
    }
  }

  endMessage(): void {
    this.lastProse = null
  }

  permissionTool(toolCall: AcpV2ToolCall): AcpToolCall {
    this.translateTool(toolCall)
    const tool = this.tools.get(toolCall.toolCallId)
    return tool ? { ...tool.call, content: this.render(tool.content) } : this.toolFields(toolCall)
  }

  private appendTerminalOutput(terminalId: string, data: string): null {
    const terminal = this.terminal(terminalId)
    terminal.output = (terminal.output + terminal.decoder.write(Buffer.from(data, 'base64'))).slice(-MAX_TERMINAL_OUTPUT)
    return null
  }

  private updateContext(update: ContextState): AcpSessionUpdate | null {
    if (update.used !== undefined) this.context.used = update.used
    if (update.size !== undefined) this.context.size = update.size
    const { used, size } = this.context
    return used == null || size == null ? null : { sessionUpdate: 'usage_update', used, size }
  }

  private proseKey(kind: ProseUpdate, messageId: string): string {
    return `${kind}:${messageId}`
  }

  private appendProse(kind: ProseUpdate, messageId: string, text: string): AcpSessionUpdate | null {
    if (!text) return null
    const key = this.proseKey(kind, messageId)
    const separator = this.lastProse !== null && this.lastProse !== key && this.lastProse.startsWith(kind) ? '\n\n' : ''
    this.prose.set(key, (this.prose.get(key) ?? '') + text)
    this.lastProse = key
    return { sessionUpdate: kind, messageId, content: { type: 'text', text: separator + text } }
  }

  private replaceProse(kind: ProseUpdate, messageId: string, text: string): AcpSessionUpdate | null {
    const shown = this.prose.get(this.proseKey(kind, messageId)) ?? ''
    if (text === shown) return null
    if (text.startsWith(shown)) return this.appendProse(kind, messageId, text.slice(shown.length))
    this.prose.delete(this.proseKey(kind, messageId))
    this.lastProse = this.proseKey(kind, '')
    return this.appendProse(kind, messageId, text)
  }

  private toolFields(toolCall: AcpV2ToolCall): AcpToolCall {
    const call: AcpToolCall = { toolCallId: toolCall.toolCallId }
    const title = toolCall.title ?? (this.tools.get(toolCall.toolCallId)?.call.title ? null : toolCall.name)
    if (title) call.title = title
    if (toolCall.kind) call.kind = toolCall.kind
    if (toolCall.status) call.status = toolCall.status
    if (toolCall.locations) call.locations = toolCall.locations
    if (toolCall.rawInput !== undefined) call.rawInput = toolCall.rawInput
    if (toolCall.rawOutput !== undefined) call.rawOutput = toolCall.rawOutput
    if (toolCall._meta !== undefined) call._meta = toolCall._meta
    return call
  }

  private translateTool(toolCall: AcpV2ToolCall): AcpSessionUpdate | null {
    const { toolCallId } = toolCall
    if (this.finished.has(toolCallId)) return null
    this.lastProse = null
    const fields = this.toolFields(toolCall)
    const tool: ToolState = this.tools.get(toolCallId) ?? { call: { toolCallId }, content: [] }
    this.tools.set(toolCallId, tool)
    Object.assign(tool.call, fields)
    if (toolCall.content !== undefined) tool.content = toolCall.content ?? []
    const ended = fields.status === 'completed' || fields.status === 'failed'
    if ((ended || toolCall.content) && tool.content.length) fields.content = this.render(tool.content)
    if (ended) {
      const exitCode = this.exitCodeOf(tool)
      if (exitCode && fields.rawOutput === undefined) fields.rawOutput = { exit_code: exitCode }
      this.finished.add(toolCallId)
      this.tools.delete(toolCallId)
      for (const entry of tool.content) if (entry.type === 'terminal') this.terminals.delete(entry.terminalId)
    }
    return { ...fields, sessionUpdate: 'tool_call_update' }
  }

  private appendToolContent(toolCallId: string, content: AcpV2ToolContent): AcpSessionUpdate | null {
    if (this.finished.has(toolCallId)) return null
    const tool = this.tools.get(toolCallId)
    if (!tool) return this.translateTool({ toolCallId, content: [content], name: null, title: null, status: null })
    const last = tool.content.at(-1)
    if (content.type === 'content' && last?.type === 'content' && last.content.type === 'text' && content.content.type === 'text') {
      last.content = { ...last.content, text: boundToolOutput((last.content.text ?? '') + (content.content.text ?? '')) }
    } else {
      tool.content.push(content)
    }
    return content.type === 'diff' ? { toolCallId, content: this.render(tool.content), sessionUpdate: 'tool_call_update' } : null
  }

  private terminal(terminalId: string): TerminalState {
    let terminal = this.terminals.get(terminalId)
    if (!terminal) this.terminals.set(terminalId, terminal = { decoder: new StringDecoder('utf8'), output: '', exitCode: null })
    return terminal
  }

  private updateTerminal(update: Extract<AcpV2SessionUpdate, { sessionUpdate: 'terminal_update' }>): null {
    const terminal = this.terminal(update.terminalId)
    if (update.output !== undefined) {
      terminal.decoder = new StringDecoder('utf8')
      terminal.output = update.output ? terminal.decoder.write(Buffer.from(update.output.data, 'base64')).slice(-MAX_TERMINAL_OUTPUT) : ''
    }
    if (update.exitStatus !== undefined) terminal.exitCode = update.exitStatus?.exitCode ?? null
    return null
  }

  private exitCodeOf(tool: ToolState): number | null {
    for (const entry of tool.content.toReversed()) {
      const exitCode = entry.type === 'terminal' ? this.terminals.get(entry.terminalId)?.exitCode : null
      if (exitCode != null) return exitCode
    }
    return null
  }

  private render(content: readonly AcpV2ToolContent[]): AcpToolCallContent[] {
    return content.flatMap((entry): AcpToolCallContent[] => {
      if (entry.type === 'content') return [{ type: 'content', content: entry.content }]
      if (entry.type === 'terminal') {
        const output = this.terminals.get(entry.terminalId)?.output
        return output ? [{ type: 'content', content: { type: 'text', text: stripVTControlCharacters(output) } }] : []
      }
      if (entry.type !== 'diff') return []
      const texts = patchTexts(entry)
      const changed = entry.changes.map((change, index): AcpToolCallContent => ({ type: 'diff', path: change.path, ...texts[index]! }))
      const moved = entry.changes.flatMap((change): AcpToolCallContent[] => change.oldPath == null ? [] : [{ type: 'diff', path: change.oldPath, newText: '' }])
      return [...changed, ...moved]
    })
  }
}
