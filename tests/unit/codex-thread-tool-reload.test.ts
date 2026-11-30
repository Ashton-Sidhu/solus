import { EventEmitter } from 'node:events'
import { beforeAll, describe, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { AgentTool } from '@solus/server/execution/agents/tools/agent-tool'
import type { AgentRunRequest } from '@solus/server/execution/agents/agent-runner'

mock.module('node:sqlite', () => ({ DatabaseSync }))

let CodexBackend: typeof import('@solus/server/execution/agents/codex/codex-backend')['CodexBackend']

beforeAll(async () => {
  ;({ CodexBackend } = await import('@solus/server/execution/agents/codex/codex-backend'))
  ;(await import('@solus/server/execution/agents/tools/agent-tool-endpoint')).setAgentToolEndpointUrl('http://127.0.0.1:1/mcp')
})

/**
 * A loaded Codex thread keeps the MCP servers and tool list it loaded with,
 * and `thread/resume` only rejoins it (docs/plans/project-mcp-servers.md). A
 * person who turned a server off between two turns saw the agent still list
 * its tools. What matters: a turn whose Solus tools changed loads the thread
 * again with them; a turn with the same tools does not reload; and a thread
 * with background work keeps running.
 */

type Params = { threadId?: string; config?: Record<string, { url?: string } | undefined> | null }

/** An app-server that answers each request and closes a thread at once on `thread/unsubscribe`. */
class FakeAppServer extends EventEmitter {
  readonly calls: Array<{ method: string; params: Params }> = []
  private turns = 0
  private onTurn: (() => void) | null = null

  request = async (method: string, params: Params) => {
    this.calls.push({ method, params })
    if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thread-1' }, model: 'gpt-6.2-sol' }
    if (method === 'config/read') return { config: {} }
    if (method === 'thread/unsubscribe') {
      queueMicrotask(() => this.emit('notification', { method: 'thread/closed', params: { threadId: params.threadId } }))
      return { status: 'unsubscribed' }
    }
    if (method === 'turn/start') {
      this.turns++
      this.onTurn?.()
      return { turn: { id: `turn-${this.turns}` } }
    }
    throw new Error(`Unexpected method: ${method}`)
  }

  nextTurn(): Promise<void> {
    return new Promise((resolve) => { this.onTurn = resolve })
  }

  /** The thread's lifecycle and turns, without the config reads of each turn. */
  methods(): string[] {
    return this.calls.map((call) => call.method).filter((method) => method !== 'config/read')
  }
}

function tool(name: string): AgentTool {
  return { name, description: `${name} tool`, inputFields: {}, requiresApproval: false, execute: async () => ({ ok: true, text: '' }) }
}

function setup() {
  const backend = new CodexBackend()
  const server = new FakeAppServer()
  Reflect.set(backend, 'client', server)
  const finishRun = Reflect.get(backend, 'finishRun') as (handle: unknown) => void
  /** One turn with these tools; it ends before the next turn starts, and the thread stays loaded. */
  const turn = async (tools: AgentTool[], conversation: AgentRunRequest['conversation']) => {
    const started = server.nextTurn()
    const handle = backend.startRun({
      provider: 'codex', prompt: 'List your MCP servers', cwd: '/tmp/project', tools,
      model: 'gpt-6.2-sol', permissionMode: 'full-access', persistence: 'session', service: 'sessions', conversation,
    })
    await started
    finishRun.call(backend, handle)
  }
  const resumeUrls = () => server.calls
    .filter((call) => call.method === 'thread/start' || call.method === 'thread/resume')
    .map((call) => call.params.config?.['mcp_servers.solus']?.url)
  return { backend, server, turn, resumeUrls }
}

const RESUME: AgentRunRequest['conversation'] = { kind: 'resume', threadId: 'thread-1' }

describe('Codex thread tools', () => {
  test('a turn after a server was turned off loads the thread again without its tools', async () => {
    const { server, turn, resumeUrls } = setup()
    await turn([tool('linear__list'), tool('lovable__deploy')], { kind: 'start' })
    await turn([tool('linear__list')], RESUME)
    // WHY: a resume of a loaded thread keeps its old tools, so the thread must close and load again.
    expect(server.methods()).toEqual(['thread/start', 'turn/start', 'thread/unsubscribe', 'thread/resume', 'turn/start'])
    // WHY: Codex keeps an HTTP server's tool list by its address; the new tools have a new address.
    const [first, second] = resumeUrls()
    expect(second).not.toBe(first)
  })

  test('a turn with the same tools rejoins the loaded thread without a reload', async () => {
    const { server, turn } = setup()
    await turn([tool('linear__list')], { kind: 'start' })
    await turn([tool('linear__list')], RESUME)
    expect(server.methods()).toEqual(['thread/start', 'turn/start', 'thread/resume', 'turn/start'])
  })

  test('a change of a tool\'s description reloads too, as Codex lists it', async () => {
    const { server, turn } = setup()
    await turn([tool('linear__list')], { kind: 'start' })
    await turn([{ ...tool('linear__list'), description: 'List the issues of one team.' }], RESUME)
    expect(server.methods()).toContain('thread/unsubscribe')
  })

  test('a thread with a background command keeps its tools until the command ends', async () => {
    const { backend, server, turn } = setup()
    await turn([tool('linear__list'), tool('lovable__deploy')], { kind: 'start' })
    const commands = Reflect.get(backend, 'runningCommands') as Map<string, unknown>
    commands.set('item-1', { threadId: 'thread-1', processId: 'proc-1', client: server, isBackground: true })
    await turn([tool('linear__list')], RESUME)
    // WHY: an unload ends the thread's terminals; the command the person started must keep running.
    expect(server.methods()).not.toContain('thread/unsubscribe')

    commands.delete('item-1')
    await turn([tool('linear__list')], RESUME)
    // The thread still has its old tools, so the next turn after the command loads it again.
    expect(server.methods().filter((method) => method === 'thread/unsubscribe')).toHaveLength(1)
  })
})
