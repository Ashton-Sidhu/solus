
import { z } from 'zod'
import { commandText, isCommandTool } from '@solus/contracts/session-feed-item'
import { solusAgentToolName } from '@solus/contracts/agent-tools'
import { hostPathBaseName } from '@solus/contracts/host-path'
import { isSecretTool, secretReceiptRows, secretReceiptText } from '@solus/contracts/secret-request'
import { pullRequestBatchOf } from '@solus/contracts/session-pull-requests'
import { toolCallCode, type ToolCallCode } from '@solus/client-core/tool-call-code'
import { integrationAgentToolLabel, mcpToolLabel } from '@solus/client-core/mcp-tool-label'
import type { TranscriptItem } from '../conversation/lib/transcript-model'


export type ToolTranscriptItem = Extract<TranscriptItem, { kind: 'tool' }>

export type ToolGroupAction = 'read' | 'code-search' | 'edit' | 'command' | 'search' | 'browser' | 'device' | 'agent' | 'other'

const ACTION_BY_TOOL: Readonly<Partial<Record<string, ToolGroupAction>>> = {
  Read: 'read',
  NotebookRead: 'read',
  LS: 'read',
  read_file: 'read',
  view_image: 'read',
  Glob: 'code-search',
  Grep: 'code-search',
  grep: 'code-search',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  apply_patch: 'edit',
  file_change: 'edit',
  WebSearch: 'search',
  web_search: 'search',
  WebFetch: 'browser',
  Task: 'agent',
  Agent: 'agent',
}

export function toolGroupAction(toolName: string): ToolGroupAction {
  if (isCommandTool(toolName)) return 'command'
  const known = ACTION_BY_TOOL[toolName]
  if (known) return known
  if (/browser_/.test(toolName)) return 'browser'
  if (/device_/.test(toolName)) return 'device'
  return 'other'
}

const toolPathSchema = z.object({
  file_path: z.string().optional(),
  notebook_path: z.string().optional(),
  path: z.string().optional(),
})

const toolInputSchema = toolPathSchema.extend({
  changes: z.array(toolPathSchema).optional().catch(undefined),
  command: z.union([z.string(), z.array(z.string())]).optional(),
  cmd: z.union([z.string(), z.array(z.string())]).optional(),
  pattern: z.string().optional(),
  query: z.string().optional(),
  url: z.string().optional(),
  description: z.string().optional(),
  prompt: z.string().optional(),
})

export type ParsedToolInput = z.infer<typeof toolInputSchema>

const parseCache = new Map<string, ParsedToolInput | null>()
const PARSE_CACHE_MAX_ENTRIES = 500

export function parseToolInput(input: string | null): ParsedToolInput | null {
  if (!input) return null
  const cached = parseCache.get(input)
  if (cached !== undefined) return cached
  let parsed: ParsedToolInput | null = null
  try {
    const result = toolInputSchema.safeParse(JSON.parse(input))
    parsed = result.success ? result.data : null
  } catch {
    parsed = null
  }
  if (parseCache.size >= PARSE_CACHE_MAX_ENTRIES) {
    const oldest = parseCache.keys().next().value
    if (oldest !== undefined) parseCache.delete(oldest)
  }
  parseCache.set(input, parsed)
  return parsed
}

function filePath(parsed: z.infer<typeof toolPathSchema> | null): string | null {
  return parsed?.file_path ?? parsed?.notebook_path ?? parsed?.path ?? null
}

function toolFilePaths(parsed: ParsedToolInput | null): string[] {
  const paths = [parsed, ...(parsed?.changes ?? [])].map((target) => filePath(target)?.trim())
  return [...new Set(paths.filter((path): path is string => !!path && path !== '/dev/null'))]
}

function basename(path: string): string {
  return hostPathBaseName(path) || path
}

export function commandProgramName(command: string): string {
  const words = command.trim().split(/\s+/)
  const program = words.find((word) => !/^[A-Z_][A-Z0-9_]*=/.test(word)) ?? words[0] ?? command
  return basename(program)
}

function filesLabel(paths: readonly string[]): string {
  const first = basename(paths[0] ?? '')
  if (paths.length < 2) return first
  return `${first} and ${paths.length - 1} more ${paths.length === 2 ? 'file' : 'files'}`
}

function compact(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}


function secretReceipt(tool: Pick<ToolTranscriptItem, 'toolName' | 'input' | 'secretOutcomes'>): string | null {
  if (!isSecretTool(tool.toolName) || !tool.secretOutcomes) return null
  return secretReceiptText(secretReceiptRows(tool.secretOutcomes, tool.input ?? undefined))
}

export function toolRowLabel(tool: Pick<ToolTranscriptItem, 'toolName' | 'input' | 'secretOutcomes'>, expanded = false): string {
  const receipt = secretReceipt(tool)
  if (receipt) return receipt
  const integration = integrationAgentToolLabel(tool.toolName, tool.input)
  if (integration) return integration
  const parsed = parseToolInput(tool.input)
  const action = toolGroupAction(tool.toolName)
  const command = commandText(parsed)
  if (command) return expanded ? command : compact(command)
  const path = filePath(parsed)
  const paths = action === 'read' || action === 'edit' ? toolFilePaths(parsed) : []
  if (paths.length > 0) return expanded ? paths.join('\n') : filesLabel(paths)
  if ((action === 'code-search' || action === 'search') && (parsed?.pattern || parsed?.query)) {
    return compact(parsed.pattern ?? parsed.query ?? '')
  }
  if (action === 'browser' && parsed?.url) return parsed.url
  const detail = parsed?.description ?? path
  const name = mcpToolLabel(tool.toolName) ?? tool.toolName
  return detail ? `${name} ${compact(detail)}` : name
}

export function toolActivitySummary(tool: Pick<ToolTranscriptItem, 'toolName' | 'input' | 'status' | 'secretOutcomes'>): string {
  const receipt = secretReceipt(tool)
  if (receipt) return receipt
  const running = tool.status === 'running'
  const parsed = parseToolInput(tool.input)
  const command = commandText(parsed)
  const path = filePath(parsed)
  switch (toolGroupAction(tool.toolName)) {
    case 'command':
      if (command) return `${running ? 'Running' : tool.status === 'error' ? 'Failed' : 'Ran'} ${commandProgramName(command)}`
      return running ? 'Running command' : 'Ran command'
    case 'read':
      return `${running ? 'Reading' : 'Read'} ${path ? basename(path) : 'file'}`
    case 'edit':
      if (tool.toolName === 'Write') return `${running ? 'Writing' : 'Wrote'} ${path ? basename(path) : 'file'}`
      return `${running ? 'Editing' : 'Edited'} ${filesLabel(toolFilePaths(parsed)) || 'file'}`
    case 'code-search':
      return running ? 'Searching code' : 'Searched code'
    case 'search':
      return running ? 'Searching the web' : 'Searched the web'
    case 'browser':
      return running ? 'Using browser' : 'Used browser'
    case 'device':
      return running ? 'Using device controls' : 'Used device controls'
    case 'agent':
      return parsed?.description ? compact(parsed.description) : running ? 'Delegating' : 'Delegated'
    case 'other':
      return integrationAgentToolLabel(tool.toolName, tool.input) ?? pullRequestBatchSummary(tool, running) ?? tool.toolName
  }
}

function pullRequestBatchSummary(tool: Pick<ToolTranscriptItem, 'toolName' | 'input'>, running: boolean): string | null {
  const batch = pullRequestBatchOf(tool.toolName, tool.input)
  if (batch?.action === 'link') return `${running ? 'Linking' : 'Linked'} ${batch.count} pull ${batch.count === 1 ? 'request' : 'requests'}`
  if (batch) return `${running ? 'Unlinking' : 'Unlinked'} ${batch.states.join(' and ')} pull requests`
  return null
}

function actionLabel(action: ToolGroupAction, count: number): string {
  switch (action) {
    case 'read':
      return `Read ${count} ${count === 1 ? 'file' : 'files'}`
    case 'edit':
      return `Changed ${count} ${count === 1 ? 'file' : 'files'}`
    case 'command':
      return `Ran ${count} ${count === 1 ? 'command' : 'commands'}`
    case 'device':
      return `Used device controls ${count} ${count === 1 ? 'time' : 'times'}`
    case 'browser':
      return `Used browser ${count} ${count === 1 ? 'time' : 'times'}`
    case 'search':
      return `Searched the web ${count} ${count === 1 ? 'time' : 'times'}`
    case 'code-search':
      return `Searched code ${count} ${count === 1 ? 'time' : 'times'}`
    case 'agent':
      return `Delegated ${count} ${count === 1 ? 'task' : 'tasks'}`
    case 'other':
      return `Used ${count} ${count === 1 ? 'tool' : 'tools'}`
  }
}

function actionPriority(action: ToolGroupAction): number {
  if (action === 'command' || action === 'edit' || action === 'agent') return 0
  if (action === 'other') return 2
  return 1
}

function changedFileCount(tools: ReadonlyArray<Pick<ToolTranscriptItem, 'toolName' | 'input'>>): number {
  const paths = new Set<string>()
  let unnamed = 0
  for (const tool of tools) {
    if (toolGroupAction(tool.toolName) !== 'edit') continue
    const changed = toolFilePaths(parseToolInput(tool.input))
    if (changed.length === 0) unnamed++
    for (const path of changed) paths.add(path)
  }
  return paths.size + unnamed
}

export function summarizeToolGroup(tools: ReadonlyArray<Pick<ToolTranscriptItem, 'toolName' | 'input' | 'status' | 'secretOutcomes'>>): string {
  const only = tools.length === 1 ? tools[0] : undefined
  if (only) return toolGroupAction(only.toolName) === 'edit' ? actionLabel('edit', changedFileCount(tools)) : toolActivitySummary(only)
  const groups = new Map<ToolGroupAction, number>()
  for (const tool of tools) {
    const action = toolGroupAction(tool.toolName)
    groups.set(action, (groups.get(action) ?? 0) + 1)
  }
  const summaries = [...groups].map(([action, count], index) => ({ action, count, index, priority: actionPriority(action) }))
  const selected = [...summaries]
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .slice(0, 2)
    .sort((a, b) => a.index - b.index)
  const labels = selected.map(({ action, count }) => actionLabel(action, action === 'edit' ? changedFileCount(tools) : count))
  const remaining = tools.length - selected.reduce((count, group) => count + group.count, 0)
  if (remaining > 0) labels.push(`Performed ${remaining} other ${remaining === 1 ? 'action' : 'actions'}`)
  const sentence = labels.map((label, index) => (index === 0 ? label : label.charAt(0).toLowerCase() + label.slice(1)))
  return sentence.length < 3 ? sentence.join(' and ') : `${sentence.slice(0, -1).join(', ')}, and ${sentence.at(-1)}`
}

export function toolGroupSummaryKind(tools: ReadonlyArray<Pick<ToolTranscriptItem, 'toolName'>>): ToolGroupAction | 'mixed' {
  const actions = new Set(tools.map((tool) => toolGroupAction(tool.toolName)))
  return actions.size === 1 ? actions.values().next().value! : 'mixed'
}


export function toolDetailImages(tool: Pick<ToolTranscriptItem, 'status' | 'images'>): NonNullable<ToolTranscriptItem['images']> {
  return tool.status === 'running' ? [] : tool.images ?? []
}

export function toolFullDetail(tool: Pick<ToolTranscriptItem, 'input' | 'errorHead'>): string | null {
  const parsed = parseToolInput(tool.input)
  const command = commandText(parsed)
  let body: string | null = command
  if (!body && tool.input) {
    try {
      body = JSON.stringify(JSON.parse(tool.input), null, 2)
    } catch {
      body = tool.input
    }
  }
  return [body, tool.errorHead].filter((part): part is string => !!part && part.trim().length > 0).join('\n\n') || null
}

export interface ToolExpandedBody {
  readonly code: ToolCallCode | null
  readonly text: string | null
}

export function toolExpandedBody(tool: Pick<ToolTranscriptItem, 'toolName' | 'input' | 'status' | 'errorHead'>): ToolExpandedBody {
  const code = tool.status === 'running' ? null : toolCallCode(tool.toolName, tool.input)
  return { code, text: code ? tool.errorHead?.trim() || null : toolFullDetail(tool) }
}



export type ToolIconKind = ToolGroupAction | 'mixed' | 'solus' | 'pull-request'

function toolLogo(toolName: string): 'solus' | 'pull-request' | null {
  const name = solusAgentToolName(toolName)
  if (!name) return null
  return /pull_request|^(?:link|unlink)$/.test(name) ? 'pull-request' : 'solus'
}

export function toolIconKind(tools: ReadonlyArray<Pick<ToolTranscriptItem, 'toolName'>>): ToolIconKind {
  if (tools.length === 0) return 'other'
  const kind = toolGroupSummaryKind(tools)
  if (kind !== 'other') return kind
  const logos = new Set(tools.map((tool) => toolLogo(tool.toolName)))
  return (logos.size === 1 ? logos.values().next().value : null) ?? 'other'
}

export function toolHasDetail(tool: ToolTranscriptItem): boolean {
  return !!(
    tool.input?.trim() || tool.errorHead || tool.toolInputKey || tool.report || tool.childCount
    || tool.leftOut?.length || tool.secretOutcomes?.length || tool.images?.length || tool.audio?.length || tool.progress?.message
  )
}

export function toolReplyText(tool: ToolTranscriptItem, includesError = true): string | null {
  const lines: string[] = []
  if (includesError && tool.errorHead) lines.push(tool.errorHead)
  if (tool.secretOutcomes?.length) lines.push(secretReceiptText(secretReceiptRows(tool.secretOutcomes, tool.input ?? undefined)))
  if (tool.leftOut) lines.push(...tool.leftOut)
  for (const id of tool.children?.order ?? []) {
    const child = tool.children?.items.get(id)
    if (child?.kind === 'assistant' || child?.kind === 'user' || child?.kind === 'notice') lines.push(child.text)
    if (child?.kind === 'tool') {
      lines.push(child.toolName)
      if (child.input) lines.push(child.input)
      const reply = toolReplyText(child)
      if (reply) lines.push(reply)
    }
  }
  if (tool.report && tool.report !== lines.at(-1)) lines.push(tool.report)
  return lines.join('\n\n') || null
}

export function toolCopyText(tool: ToolTranscriptItem, label: string): string {
  return [label, toolFullDetail(tool), toolReplyText(tool, false)].filter((part): part is string => !!part).join('\n\n')
}
