import { z } from 'zod'
import { cutText } from '@solus/contracts/text-cut'

import type { BackgroundTask, BackgroundTaskKind, Message, TurnStartKind } from '@solus/contracts/types'
import { isQuestionTool } from '@solus/contracts/question-history'
import { prettyToolName } from '../../../contexts/workspace/session.utils'
import { integrationAgentToolLabel, mcpToolLabel } from '@solus/client-core/mcp-tool-label'
import { solusAgentToolName } from '@solus/contracts/agent-tools'
import { pullRequestBatchOf } from '@solus/contracts/session-pull-requests'
import type { GroupedItem } from './turns'
import { parseSubagentInput } from '@solus/contracts/subagent-input'
import { agentsAwaitingReply, awaitedAgents, waitingOnLabel } from '../agent-conversation/lib/agent-conversation'
import { intentAsPurpose, intentInProgress } from './activity-phrase'
import { hostPathBaseName } from '@solus/contracts/host-path'
import { agentActivityKind, type AgentActivityKind } from '@solus/contracts/agent-activity'

const VERB_FOR_KIND = {
  think: 'thought',
  ask: 'asked you',
  search: 'searched',
  read: 'read',
  edit: 'edited',
  run: 'ran commands',
  other: 'used tools',
} as const satisfies Record<AgentActivityKind, string>

const CHANGE_PATH_KEYS = [
  'file_path',
  'notebook_path',
  'filePath',
  'path',
  'file',
  'fileName',
  'filename',
  'old_path',
  'new_path',
  'oldPath',
  'newPath',
] as const

const toolPathSchema = z.object({
  file_path: z.string().optional(),
  notebook_path: z.string().optional(),
  filePath: z.string().optional(),
  path: z.string().optional(),
  file: z.string().optional(),
  fileName: z.string().optional(),
  filename: z.string().optional(),
  old_path: z.string().optional(),
  new_path: z.string().optional(),
  oldPath: z.string().optional(),
  newPath: z.string().optional(),
})

const toolInputSchema = toolPathSchema.extend({
  changes: z.array(toolPathSchema).optional(),
  pattern: z.string().optional(),
  command: z.string().optional(),
  query: z.string().optional(),
  search_query: z.string().optional(),
  url: z.string().optional(),
  prompt: z.string().optional(),
  description: z.string().optional(),
  skill: z.string().optional(),
})

type ParsedToolFields = z.infer<typeof toolInputSchema>

export type ParsedToolInput = ParsedToolFields & {
  sourceJson: string
}



const PARSE_CACHE_MAX_ENTRIES = 1000
const PARSE_CACHE_MAX_CHARS = 2_000_000
let parseCacheChars = 0
const parseCache = new Map<string, ParsedToolInput | null>()

export function parseToolInput(value: string): ParsedToolInput | null {
  const cached = parseCache.get(value)
  if (cached !== undefined || parseCache.has(value)) return cached ?? null
  let parsed: ParsedToolInput | null = null
  try {
    const result = toolInputSchema.safeParse(JSON.parse(value))
    parsed = result.success ? { ...result.data, sourceJson: value } : null
  } catch {
    parsed = null
  }
  if (value.length > PARSE_CACHE_MAX_CHARS) return parsed
  for (const key of parseCache.keys()) {
    if (parseCache.size < PARSE_CACHE_MAX_ENTRIES && parseCacheChars + value.length <= PARSE_CACHE_MAX_CHARS) break
    parseCache.delete(key)
    parseCacheChars -= key.length
  }
  parseCache.set(value, parsed)
  parseCacheChars += value.length
  return parsed
}

export interface LiveToolStep {
  label: string
  target: string
}

function filesTarget(parsed: ParsedToolInput | null): string {
  const paths = parsed ? toolPathsFromParsed(parsed) : []
  if (paths.length === 0) return ''
  const name = hostPathBaseName(paths[0]) || paths[0]
  return paths.length === 1 ? name : `${name} and ${paths.length - 1} more`
}

function toolNameWords(name: string): string {
  return (name.split('__').at(-1) ?? name).replace(/_/g, ' ').trim()
}

function commandStep(parsed: ParsedToolInput | null): LiveToolStep {
  const intent = parsed?.description ? intentInProgress(parsed.description) : null
  if (intent) return { label: intent, target: '' }
  const command = parsed?.command?.trim() ?? ''
  return command ? { label: 'Running', target: command } : { label: 'Running a command', target: '' }
}

function webSearchStep(parsed: ParsedToolInput | null): LiveToolStep {
  const query = parsed?.query || parsed?.search_query
  return { label: query ? `Searching the web for “${query}”` : 'Searching the web', target: '' }
}

function objectStep(label: string, emptyLabel: string, target: string | undefined): LiveToolStep {
  return target ? { label, target } : { label: emptyLabel, target: '' }
}

const STEP_FOR_TOOL = new Map<string, (parsed: ParsedToolInput | null) => LiveToolStep>([
  ['Bash', commandStep],
  ['exec_command', commandStep],
  ['Read', (parsed) => ({ label: 'Reading', target: filesTarget(parsed) })],
  ['read_file', (parsed) => ({ label: 'Reading', target: filesTarget(parsed) })],
  ['view_image', (parsed) => ({ label: 'Viewing', target: filesTarget(parsed) })],
  ['NotebookRead', (parsed) => ({ label: 'Reading', target: filesTarget(parsed) })],
  ['Edit', (parsed) => ({ label: 'Editing', target: filesTarget(parsed) })],
  ['NotebookEdit', (parsed) => ({ label: 'Editing', target: filesTarget(parsed) })],
  ['Write', (parsed) => ({ label: 'Writing', target: filesTarget(parsed) })],
  ['Grep', (parsed) => objectStep('Searching for', 'Searching the code', parsed?.pattern)],
  ['Glob', (parsed) => objectStep('Finding files matching', 'Finding files', parsed?.pattern)],
  ['WebSearch', webSearchStep],
  ['WebFetch', (parsed) => objectStep('Fetching', 'Fetching a page', parsed?.url)],
  ['Skill', (parsed) => ({ label: parsed?.skill ? `Using the ${parsed.skill} skill` : 'Using a skill', target: '' })],
  ['Agent', () => ({ label: 'Starting a subagent', target: '' })],
])

export function liveToolStep(name: string, input?: string): LiveToolStep {
  if (isQuestionTool(name)) return { label: 'Asking you a question', target: '' }
  const step = STEP_FOR_TOOL.get(name)
  if (step) return step(input ? parseToolInput(input) : null)
  const words = integrationAgentToolLabel(name) ?? (solusAgentToolName(name) ? prettyToolName(name) : toolNameWords(name))
  return { label: intentInProgress(words) ?? `Using ${words}`, target: '' }
}

export function liveActivityLabel(
  activity: string | undefined,
  elapsedMs: number,
  hasTools: boolean,
  turnStart: TurnStartKind | null = null,
): string {
  const normalized = activity?.replace(/\.{3}$|…$/u, '').trim().toLowerCase()
  if (!hasTools && turnStart === 'fresh') {
    if (elapsedMs < 1_500) return 'Getting things ready…'
    if (elapsedMs < 3_500) return 'Connecting to your agent…'
    if (normalized === 'starting session' || normalized === 'connecting') {
      return 'Thinking it through…'
    }
  }
  if (!hasTools && turnStart === 'follow_up') {
    if (elapsedMs < 1_500) return 'Picking this back up…'
    if (normalized === 'resuming' || normalized === 'connecting') {
      return 'Thinking it through…'
    }
  }
  if (turnStart === 'steer' && (!hasTools || normalized === 'thinking' || normalized === 'steering')) {
    return 'Adjusting course…'
  }

  if (normalized === 'starting session') return 'Getting things ready…'
  if (normalized === 'connecting') return 'Connecting to your agent…'
  if (normalized === 'resuming') return 'Picking this back up…'
  if (normalized === 'steering') return 'Adjusting course…'
  if (normalized === 'thinking') {
    return hasTools ? 'Planning the next step…' : 'Thinking it through…'
  }
  if (normalized === 'writing') return 'Putting the response together…'
  return activity || (hasTools ? 'Planning the next step…' : 'Thinking it through…')
}

export interface BackgroundWait {
  label: string
  command: string
  agentCardKey?: string
  agentsNeedYou?: number
}

export function describeBackgroundWait(items: GroupedItem[]): BackgroundWait | null {
  const awaited = agentsAwaitingReply(items)
  if (awaited) {
    return {
      label: waitingOnLabel(awaited),
      command: '',
      agentCardKey: awaited.firstItemKey,
      ...(awaited.needYou > 0 && { agentsNeedYou: awaited.needYou }),
    }
  }
  const subagents: Message[] = []
  const commands: Message[] = []
  for (const item of items) {
    if (item.kind === 'subagent-group') {
      for (const message of item.messages) {
        if (message.toolStatus === 'running') subagents.push(message)
      }
      continue
    }
    if (item.kind !== 'tool-group') continue
    for (const message of item.messages) {
      if (!message.backgroundTaskId) continue
      if (message.backgroundTaskSettledAt !== undefined) continue
      commands.push(message)
    }
  }
  if (subagents.length > 1) {
    return { label: `Waiting on ${subagents.length} subagents…`, command: '' }
  }
  if (subagents.length === 1) return { label: `${subagentWait(subagents[0])}…`, command: '' }
  if (commands.length === 0) return null
  if (commands.length > 1) {
    return { label: `Running ${commands.length} commands in the background…`, command: '' }
  }
  return backgroundCommandWait(commands[0])
}

function subagentWait(message: Message): string {
  const description = parseSubagentInput(message.toolInput).description?.trim()
  if (!description) return 'Waiting on a subagent'
  const purpose = intentAsPurpose(description)
  return purpose ? `Waiting on a subagent ${purpose}` : `Waiting on the subagent “${description}”`
}

export function backgroundRows(items: GroupedItem[], tasks: readonly BackgroundTask[] | undefined, showOrdinary: boolean) {
  const actions = tasks?.filter(task => task.needsUserAction) ?? []
  const ordinary = actions.length ? tasks?.filter(task => !task.needsUserAction) : tasks
  const showWait = showOrdinary && (!actions.length || ordinary?.length || agentsAwaitingReply(items))
  return {
    actions,
    wait: showWait ? settledBackgroundWait(items, ordinary) : null,
    entries: showWait && (!actions.length || ordinary?.length) ? backgroundWorkEntries(items, ordinary) : [],
  }
}

export function settledBackgroundWait(items: GroupedItem[], tasks?: readonly BackgroundTask[]): BackgroundWait {
  const wait = (tasks?.length && !agentsAwaitingReply(items) && backgroundTasksWait(tasks)) || describeBackgroundWait(items)
  return {
    label: (wait?.label ?? 'Running in the background').replace(/…$/, ''),
    command: wait?.command ?? '',
    ...(wait?.agentCardKey && { agentCardKey: wait.agentCardKey }),
    ...(wait?.agentsNeedYou && { agentsNeedYou: wait.agentsNeedYou }),
  }
}

const TASK_NOUNS = {
  command: ['command', 'commands'],
  monitor: ['monitor', 'monitors'],
  subagent: ['subagent', 'subagents'],
  workflow: ['workflow', 'workflows'],
  schedule: ['scheduled prompt', 'scheduled prompts'],
} as const satisfies Record<BackgroundTaskKind, readonly [string, string]>

export function backgroundTasksWait(tasks: readonly BackgroundTask[]): BackgroundWait {
  if (tasks.length === 1) return { label: backgroundTaskLabel(tasks[0]), command: '' }
  const counts = new Map<BackgroundTaskKind, number>()
  for (const task of tasks) counts.set(task.kind, (counts.get(task.kind) ?? 0) + 1)
  const groups = [...counts].map(([kind, count]) => count === 1 ? `a ${TASK_NOUNS[kind][0]}` : `${count} ${TASK_NOUNS[kind][1]}`)
  const listed = groups.length === 1 ? groups[0] : `${groups.slice(0, -1).join(', ')} and ${groups[groups.length - 1]}`
  return { label: `Running ${listed} in the background`, command: '' }
}

export interface BackgroundWorkEntry {
  key: string
  kind: BackgroundTaskKind
  kindName: string
  text: string
  isCommand: boolean
  subagentCall?: Pick<Message, 'id' | 'toolId'>
  cardKey?: string
  needsYou?: boolean
}

const TASK_KIND_NAMES = {
  command: 'Command',
  monitor: 'Monitor',
  subagent: 'Subagent',
  workflow: 'Workflow',
  schedule: 'Scheduled prompt',
} as const satisfies Record<BackgroundTaskKind, string>

export function looksLikeShellCommand(text: string): boolean {
  return /&&|\|\||[|;<>`$]|(^|\s)--?[a-z]|(^|\s)\w+=\S|(^|\s)\.{0,2}\/\S/i.test(text)
}

function entryOf(key: string, kind: BackgroundTaskKind, text: string | undefined, isCommand: boolean): BackgroundWorkEntry {
  const trimmed = text?.trim().replace(/\s*\n\s*/g, isCommand ? '\n' : ' ')
  return {
    key,
    kind,
    kindName: TASK_KIND_NAMES[kind],
    text: trimmed || `A ${TASK_NOUNS[kind][0]} with no description`,
    isCommand: !!trimmed && isCommand,
  }
}

export function backgroundWorkEntries(items: GroupedItem[], tasks?: readonly BackgroundTask[]): BackgroundWorkEntry[] {
  const agents = awaitedAgents(items).map((agent): BackgroundWorkEntry => ({
    ...entryOf(`agent:${agent.sessionId}`, 'subagent', agent.title, false),
    kindName: 'Agent',
    cardKey: agent.cardKey,
    ...(agent.needsYou && { needsYou: true }),
  }))
  return [...agents, ...(tasks?.length ? taskEntries(items, tasks) : transcriptEntries(items))]
}

function taskEntries(items: GroupedItem[], tasks: readonly BackgroundTask[]): BackgroundWorkEntry[] {
  const subagentCalls = new Map<string, Message>()
  for (const item of items) {
    if (item.kind !== 'subagent-group') continue
    for (const message of item.messages) if (message.backgroundTaskId) subagentCalls.set(message.backgroundTaskId, message)
  }
  return tasks.map((task) => {
    const entry = entryOf(task.taskId, task.kind, task.description, task.kind === 'command' && looksLikeShellCommand(task.description ?? ''))
    const call = task.kind === 'subagent' ? subagentCalls.get(task.taskId) : undefined
    return call ? { ...entry, subagentCall: call } : entry
  })
}

function transcriptEntries(items: GroupedItem[]): BackgroundWorkEntry[] {
  const entries: BackgroundWorkEntry[] = []
  for (const item of items) {
    if (item.kind === 'subagent-group') {
      for (const message of item.messages) {
        if (message.toolStatus !== 'running') continue
        entries.push({ ...entryOf(message.id, 'subagent', parseSubagentInput(message.toolInput).description, false), subagentCall: message })
      }
      continue
    }
    if (item.kind !== 'tool-group') continue
    for (const message of item.messages) {
      if (!message.backgroundTaskId || message.backgroundTaskSettledAt !== undefined) continue
      const parsed = message.toolInput ? parseToolInput(message.toolInput) : null
      const description = parsed?.description?.trim()
      entries.push(entryOf(message.backgroundTaskId, 'command', description || parsed?.command, !description))
    }
  }
  return entries
}

function backgroundTaskLabel(task: BackgroundTask): string {
  const description = task.description?.trim().replace(/\.$/, '')
  if (!description) return `Running a ${TASK_NOUNS[task.kind][0]} in the background`
  switch (task.kind) {
    case 'command':
      return `${intentInProgress(description) ?? `Running “${description}”`} in the background`
    case 'subagent': {
      const purpose = intentAsPurpose(description)
      return purpose ? `Waiting on a subagent ${purpose}` : `Waiting on the subagent “${description}”`
    }
    case 'monitor':
      return `Watching “${description}” in the background`
    case 'workflow':
      return `Running the workflow “${description}” in the background`
    case 'schedule':
      return `Scheduled to run “${description}”`
  }
}

function backgroundCommandWait(message: Message): BackgroundWait {
  const parsed = message.toolInput ? parseToolInput(message.toolInput) : null
  const description = parsed?.description?.trim().replace(/\.$/, '')
  if (description) {
    const intent = intentInProgress(description)
    return { label: `${intent ?? `Running “${description}”`} in the background…`, command: '' }
  }
  const command = parsed?.command?.trim() ?? ''
  return command ? { label: 'Running in the background', command } : { label: 'Running in the background…', command: '' }
}

function addToolPath(paths: Set<string>, value: string | undefined): void {
  if (value === undefined) return
  let path = value.trim()
  if (!path || path === '/dev/null') return
  if (
    (path.startsWith('"') && path.endsWith('"')) ||
    (path.startsWith("'") && path.endsWith("'"))
  ) {
    path = path.slice(1, -1)
  }
  paths.add(path)
}

export function toolPathsFromParsed(parsed: ParsedToolInput): string[] {
  const paths = new Set<string>()
  for (const key of CHANGE_PATH_KEYS) addToolPath(paths, parsed[key])

  const changes = parsed.changes
  if (changes) {
    for (const change of changes) {
      for (const key of CHANGE_PATH_KEYS) addToolPath(paths, change[key])
    }
  }

  return [...paths]
}

function describeFilePaths(action: string, paths: string[]): string {
  if (paths.length === 0) return `${action} file`
  if (paths.length === 1) return `${action} ${paths[0]}`
  return `${action} ${paths[0]} and ${paths.length - 1} more file${paths.length > 2 ? 's' : ''}`
}

function describeSolusTool(
  name: string,
  parsed: ParsedToolInput,
  truncate: boolean,
): string {
  const label = prettyToolName(name)
  if (parsed.sourceJson.trim() === '{}') return label
  const batch = pullRequestBatchOf(name, parsed.sourceJson)
  if (batch?.action === 'link') return `Link ${batch.count} pull request${batch.count === 1 ? '' : 's'}`
  if (batch) return `Unlink ${batch.states.join(' and ')} pull requests`

  const description = `${label}: ${parsed.sourceJson}`
  return truncate && description.length > 60
    ? `${description.substring(0, 57)}...`
    : description
}

export function failedToolLabel(name: string): string {
  return `${integrationAgentToolLabel(name) ?? mcpToolLabel(name) ?? prettyToolName(name)} failed`
}

export function failedToolLine(errorHead: string | undefined): string {
  const first = (errorHead ?? '').split('\n').map((line) => line.trim()).find(Boolean)
  if (!first) return ''
  return first.length > 240 ? `${cutText(first, 237)}…` : first
}

function describeMcpTool(
  name: string,
  parsed: ParsedToolInput,
  truncate: boolean,
): string {
  const label = mcpToolLabel(name) ?? name
  if (parsed.sourceJson.trim() === '{}') return label

  const description = `${label}: ${parsed.sourceJson}`
  return truncate && description.length > 60
    ? `${description.substring(0, 57)}...`
    : description
}

export function getToolDescriptionFromParsed(
  name: string,
  parsed: ParsedToolInput,
  options: { truncate?: boolean } = {},
): string {
  const truncate = options.truncate ?? true
  const integration = integrationAgentToolLabel(name, parsed.sourceJson)
  if (integration) return integration
  if (solusAgentToolName(name)) return describeSolusTool(name, parsed, truncate)
  if (name.startsWith('mcp__')) return describeMcpTool(name, parsed, truncate)
  switch (name) {
    case 'Read':
    case 'read_file':
    case 'view_image':
    case 'NotebookRead':
      return describeFilePaths('Read', toolPathsFromParsed(parsed))
    case 'Edit':
    case 'NotebookEdit':
      return describeFilePaths('Edit', toolPathsFromParsed(parsed))
    case 'Write':
      return describeFilePaths('Write', toolPathsFromParsed(parsed))
    case 'Glob':
      return `Search files: ${parsed.pattern ?? ''}`
    case 'Grep':
      return `Search: ${parsed.pattern ?? ''}`
    case 'Bash': {
      const cmd = parsed.command ?? ''
      return truncate && cmd.length > 60 ? `${cmd.substring(0, 57)}...` : cmd || 'Bash'
    }
    case 'WebSearch':
      return `Search: ${parsed.query || parsed.search_query || ''}`
    case 'WebFetch':
      return `Fetch: ${parsed.url ?? ''}`
    case 'Agent':
      return `Agent: ${truncate ? (parsed.prompt || parsed.description || '').substring(0, 100) : parsed.prompt || parsed.description || ''}`
    case 'Skill':
      return parsed.skill ? `Skill: ${parsed.skill}` : 'Skill'
    default:
      return name
  }
}

export function getToolDescription(
  name: string,
  input?: string,
  options: { truncate?: boolean } = {},
): string {
  const pretty = integrationAgentToolLabel(name) ?? mcpToolLabel(name) ?? prettyToolName(name)
  const truncate = options.truncate ?? true
  if (!input) return pretty
  const parsed = parseToolInput(input)
  if (parsed) return getToolDescriptionFromParsed(name, parsed, { truncate })
  const trimmed = input.trim()
  if (truncate && trimmed.length > 60) return `${pretty}: ${trimmed.substring(0, 57)}...`
  return trimmed ? `${pretty}: ${trimmed}` : pretty
}

export function toolActivityTarget(name: string, input?: string): string {
  if (['Read', 'NotebookRead', 'Edit', 'NotebookEdit', 'Write'].includes(name) && !input) return ''
  const mcpLabel = mcpToolLabel(name)
  if (mcpLabel) return getToolDescription(name, input).slice(mcpLabel.length).replace(/^: /, '').trim()
  return getToolDescription(name, input).replace(/^(Read|Edit|Write|Search files|Search|Fetch)[:\s]+/i, '').trim()
}

export function formatActivityDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

export function toolEndMs(tool: Message): number | undefined {
  return tool.backgroundTaskSettledAt ?? tool.toolCompletedAt
}

export function activityDurationMs(tools: Message[], liveNow: number | null): number | null {
  let start = Infinity
  let end = liveNow ?? -Infinity
  for (const tool of tools) {
    if (tool.thinkingMs) start = Math.min(start, tool.timestamp - tool.thinkingMs)
    start = Math.min(start, tool.timestamp)
    const completed = toolEndMs(tool)
    if (completed !== undefined) end = Math.max(end, completed)
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
  return end - start
}

export type SummarySegment = { text: string; strong?: boolean }

function joinClauses(clauses: string[]): string {
  if (clauses.length === 0) return ''
  if (clauses.length === 1) return clauses[0]
  return `${clauses.slice(0, -1).join(', ')} and ${clauses[clauses.length - 1]}`
}

export function activityKinds(tools: Message[]): AgentActivityKind[] {
  const kinds: AgentActivityKind[] = []
  if (tools.some((tool) => tool.thinkingMs)) kinds.push('think')
  for (const tool of tools) {
    const kind = tool.questionAnswer ? 'ask' : agentActivityKind(tool.toolName)
    if (!kinds.includes(kind)) kinds.push(kind)
  }
  return kinds
}

export function activitySummary(tools: Message[]): SummarySegment[] {
  const thinkingMs = tools.reduce((total, tool) => total + (tool.thinkingMs ?? 0), 0)
  const clauses: string[] = []
  if (thinkingMs > 0) clauses.push(`Thought for ${formatActivityDuration(thinkingMs)}`)

  for (const kind of activityKinds(tools)) {
    if (kind === 'think') continue
    clauses.push(VERB_FOR_KIND[kind])
  }

  const paths = new Set<string>()
  for (const tool of tools) {
    if (!tool.toolInput) continue
    const parsed = parseToolInput(tool.toolInput)
    if (!parsed) continue
    for (const path of toolPathsFromParsed(parsed)) paths.add(path)
  }

  const lead = joinClauses(clauses)
  const sentence = lead ? `${lead.charAt(0).toUpperCase()}${lead.slice(1)}` : 'Used tools'
  if (paths.size === 0) return [{ text: sentence }]
  return [
    { text: `${sentence} ` },
    { text: `${paths.size} file${paths.size === 1 ? '' : 's'}`, strong: true },
  ]
}
