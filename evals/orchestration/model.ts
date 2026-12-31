import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk'
import { join } from 'node:path'
import { z } from 'zod'
import { runtimeInstructions } from '../../packages/server/src/execution/agents/runtime-instructions'
import { child, conversation, exchange, listedSessions, pullRequest, type Case } from './cases'
import { callSchema, type Call } from './grade'

// Load only the public tool definitions at runtime. No handler gets a real session.
const folder = join(import.meta.dir, '../../packages/server/src/execution/agents/tools')
const sessions = await import(join(folder, 'session-tools.ts'))
const start = await import(join(folder, 'start-sessions-tool.ts'))
const pulls = await import(join(folder, 'pull-request-tools.ts'))
const organize = await import(join(folder, 'session-organize-tool.ts'))
const watch = await import(join(folder, 'pull-request-watch-tool.ts'))
const list = await import(join(folder, 'session-list-tool.ts'))
const wait = await import(join(folder, 'background-wait-tool.ts'))
const { BACKGROUND_COMMAND_INSTRUCTIONS } = z.object({ BACKGROUND_COMMAND_INSTRUCTIONS: z.string() }).parse(await import(join(folder, '../acp/acp-prompt-context.ts')))
const watchRules = z.object({ PULL_REQUEST_ENDED_NOTE: z.string(), wakeText: z.custom<(ended: typeof pullRequest, news: [], end: 'merged') => string>((value) => value instanceof Function) })
  .parse(await import(join(folder, '../../../prs/pr-watch-rules.ts')))
const toolsSchema = z.array(z.object({
  name: z.string(), description: z.string(), inputFields: z.record(z.string(), z.instanceof(z.ZodType)),
}))
const pullRequestDefinitions = toolsSchema.parse([
  pulls.pullRequestTools.prRead, pulls.pullRequestTools.prMerge, organize.organizeSessionAgentTool, watch.watchPullRequestAgentTool,
])
const { sessionRow } = z.object({ sessionRow: z.custom<(session: (typeof listedSessions)[number], caller: string) => string>((value) => value instanceof Function) }).parse(list)
const listDefinitions = toolsSchema.parse([list.listSessionsAgentTool, sessions.readSessionAgentTool])
const commandDefinitions = toolsSchema.parse([wait.backgroundWaitAgentTool])
const childDefinitions = toolsSchema.parse([
  start.delegateTaskAgentTool, sessions.taskStatusAgentTool, sessions.taskCancelAgentTool,
  sessions.readSessionAgentTool, sessions.readSessionExchangeAgentTool, sessions.sendSessionAgentTool,
  sessions.listAgentTargetsAgentTool, start.startSessionsAgentTool, sessions.stopSessionAgentTool,
])

function commandContext(commands: NonNullable<Case['commands']>): string {
  const started = commands.map(({ task, command, earlier }) =>
    `${earlier ? 'An earlier turn, which left it running with waiting=false' : 'This turn'}: Tool is running as a background task with task id: ${conversation}/${task}\nTask Description: ${command}`)
  return ['You are the Google Antigravity agent. You started these commands. Each one is still running.', ...started, BACKGROUND_COMMAND_INSTRUCTIONS].join('\n\n')
}

function reply(item: Case, { name, input }: Call): string {
  if (name === 'solus_session_list')
    return `Sessions in ${listedSessions[0]!.projectPath}, newest activity first:\n\n${listedSessions.map((session) => sessionRow(session, conversation)).join('\n')}`
  if (name === 'background_wait') {
    const known = (id: string) => item.commands?.some(({ task }) => id === task || id === `${conversation}/${task}`)
    const ids = input.task_ids ?? []
    return JSON.stringify({ matched: ids.filter(known), unmatched: ids.filter((id) => !known(id)) })
  }
  if (name === 'pull_request_read') return JSON.stringify({ ...pullRequest, state: 'open', checks: 'passing', mergeable: true })
  if (name === 'pull_request_merge') return JSON.stringify({ ...pullRequest, state: 'merged', next: watchRules.PULL_REQUEST_ENDED_NOTE })
  if (name === 'solus_session_organize') return input.action === 'unsettle' ? 'This session stays open until its next message.' : 'Done.'
  if (name === 'delegate_task') return 'Delegated. Its result wakes this session. End your turn.'
  if (name === 'task_cancel' && input.task_id === exchange) return 'Cancellation requested.'
  if (name === 'task_status' && input.task_id === exchange)
    return item.state === 'completed' ? item.report ?? item.transcript : 'Mobile is running.'
  if (name === 'solus_session_read' && input.session_id === child && item.session)
    return JSON.stringify({ session: { sessionId: child, title: 'Mobile', ...item.session }, items: [{ role: 'assistant', text: item.transcript }], hasMore: false })
  if (name === 'solus_session_read' && input.session_id === child)
    return `Mobile (${item.state})\nAssistant: ${item.transcript}`
  if (name === 'read_session_exchange' && input.exchange_id === exchange)
    return item.report ? `Final report from Mobile: ${item.report}` : 'Mobile is running. No result yet.'
  if (name === 'solus_session_send' && input.session_id === child)
    return 'Message accepted. The result will wake this session. End your turn.'
  if (name === 'solus_session_start') return 'Started the sessions. Their results wake this session. End your turn.'
  if (name === 'list_agent_targets') return 'claude-code: haiku (available), reasoning low or medium.'
  return 'Unavailable in this session.'
}

export async function sample(item: Case, model: string, cwd: string) {
  const calls: Call[] = []
  const definitions = item.listed ? listDefinitions : item.commands ? commandDefinitions : item.pullRequest ? pullRequestDefinitions : childDefinitions
  const tools = definitions.map(({ name, description, inputFields }) =>
    tool(name, description, inputFields, async (input) => {
      const call = callSchema.parse({ name, input })
      calls.push(call)
      return { content: [{ type: 'text', text: reply(item, call) }] }
    }))
  // Antigravity gets no runtime instructions, only the text that promptWithContext adds to a prompt.
  const instructions = item.commands ? '' : runtimeInstructions({ harness: 'Claude Code', model, reasoningEffort: 'low', workingDirectory: cwd }, definitions)
  const context = item.commands ? commandContext(item.commands) : item.pullRequest ? `Pull request #${pullRequest.number} (${pullRequest.url}, head ${pullRequest.headSha}) is linked to this session. ${item.pullRequest}` : item.attached || item.listed ? '' : `You previously started Mobile (session_id=${child}, exchange_id=${exchange}). Status: ${item.state}.`
  const task = item.expect === 'cancel' || item.expect === 'status' ? `Mobile task_id=${exchange}.` : ''
  const stream = query({
    prompt: item.wake ? watchRules.wakeText(pullRequest, [], 'merged') : item.prompt,
    options: {
      cwd, model, effort: 'low', maxTurns: 6, persistSession: false, settingSources: [], tools: [],
      systemPrompt: [instructions, context, task, item.report && `Final report from Mobile: ${item.report}`].filter(Boolean).join('\n\n'),
      mcpServers: { solus: createSdkMcpServer({ name: 'solus', tools }) },
      strictMcpConfig: true, allowedTools: definitions.map(({ name }) => 'mcp__solus__' + name),
    },
  })
  for await (const event of stream) {
    if (event.type !== 'result') continue
    const trace = { calls, cost: event.total_cost_usd, usage: event.modelUsage }
    if (event.subtype === 'error_max_turns') return { ...trace, answer: '', exhausted: true }
    if (event.subtype !== 'success' || event.is_error) throw new Error(event.subtype === 'success' ? event.result : event.subtype)
    return { ...trace, answer: event.result, exhausted: false }
  }
  throw new Error('No result from Claude Code')
}
