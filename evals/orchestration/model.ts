import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk'
import { join } from 'node:path'
import { z } from 'zod'
import { runtimeInstructions } from '../../packages/server/src/execution/agents/runtime-instructions'
import { child, exchange, type Case } from './cases'
import { callSchema, type Call } from './grade'

// Load only the public tool definitions at runtime. No handler gets a real session.
const folder = join(import.meta.dir, '../../packages/server/src/execution/agents/tools')
const sessions = await import(join(folder, 'session-tools.ts'))
const start = await import(join(folder, 'start-sessions-tool.ts'))
const definitions = z.array(z.object({
  name: z.string(), description: z.string(), inputFields: z.record(z.string(), z.instanceof(z.ZodType)),
})).parse([
  start.delegateTaskAgentTool, sessions.taskStatusAgentTool, sessions.taskCancelAgentTool,
  sessions.readSessionAgentTool, sessions.readSessionExchangeAgentTool, sessions.sendSessionAgentTool,
  sessions.listAgentTargetsAgentTool, start.startSessionsAgentTool, sessions.stopSessionAgentTool,
])

function reply(item: Case, { name, input }: Call): string {
  if (name === 'delegate_task') return 'Delegated. Its result wakes this session. End your turn.'
  if (name === 'task_cancel' && input.task_id === exchange) return 'Cancellation requested.'
  if (name === 'task_status' && input.task_id === exchange)
    return item.state === 'completed' ? item.report ?? item.transcript : 'Mobile is running.'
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
  const tools = definitions.map(({ name, description, inputFields }) =>
    tool(name, description, inputFields, async (input) => {
      const call = callSchema.parse({ name, input })
      calls.push(call)
      return { content: [{ type: 'text', text: reply(item, call) }] }
    }))
  const instructions = runtimeInstructions({ harness: 'Claude Code', model, reasoningEffort: 'low', workingDirectory: cwd }, definitions)
  const context = item.attached ? '' : `You previously started Mobile (session_id=${child}, exchange_id=${exchange}). Status: ${item.state}.`
  const task = item.expect === 'cancel' || item.expect === 'status' ? `Mobile task_id=${exchange}.` : ''
  const stream = query({
    prompt: item.prompt,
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
