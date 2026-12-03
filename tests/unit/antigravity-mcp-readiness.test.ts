import { describe, expect, spyOn, test } from 'bun:test'
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { HOST_LOGIN_SEAT } from '@solus/contracts/seats'
import { SessionRuntime } from '@solus/server/execution/session-runtime'
import { orchestrateSessions } from '@solus/server/execution/orchestration/orchestrate-sessions'
import { antigravityAgent } from '@solus/server/execution/agents/acp/antigravity'
import { ANTIGRAVITY_APP_DATA_DIR } from '@solus/server/execution/agents/acp/antigravity-auth'
import { runToolBindingFor, setAgentToolEndpointUrl } from '@solus/server/execution/agents/tools/agent-tool-endpoint'
import type { AgentTool } from '@solus/server/execution/agents/tools/agent-tool'
import { request, setup, temporaryDirectory } from './helpers/acp-fake-agent'

const integrationTool: AgentTool = {
  name: 'docs__search',
  description: 'Search docs.',
  inputFields: {},
  requiresApproval: false,
  execute: async () => ({ ok: true }),
}

function profileWithMcp() {
  const home = temporaryDirectory()
  mkdirSync(join(home, 'config'))
  writeFileSync(join(home, 'config', 'mcp_config.json'), JSON.stringify({
    mcpServers: { slow: { command: 'fake-mcp' }, disabled: { command: 'off', disabled: true } },
  }))
  const marker = join(home, ANTIGRAVITY_APP_DATA_DIR, 'mcp', 'slow')
  return { home, marker }
}

function fixture(home: string, marker: string) {
  setAgentToolEndpointUrl('http://127.0.0.1:1/mcp')
  const toolsAtPrompt: Array<string[] | undefined> = []
  const readinessAtPrompt: boolean[] = []
  const state = setup({
    initialize: () => ({ protocolVersion: 1 }),
    'session/set_model': () => ({}),
    'session/prompt': (_params, agent) => {
      const session = agent.received.find(({ method }) => method === 'session/new')?.params as {
        mcpServers: Array<{ headers: Array<{ name: string; value: string }> }>
      }
      const token = session.mcpServers[0]?.headers.find(({ name }) => name === 'Authorization')?.value.slice('Bearer '.length)
      toolsAtPrompt.push(token ? runToolBindingFor(token)?.tools.map(({ name }) => name) : undefined)
      readinessAtPrompt.push(existsSync(join(marker, 'tools.json')))
      return { stopReason: 'end_turn' }
    },
  }, {
    agent: {
      acceptsHttpMcp: antigravityAgent.acceptsHttpMcp,
      launch: (input) => antigravityAgent.launch({ ...input, seat: input.seat ?? { home, provider: 'antigravity', seat: HOST_LOGIN_SEAT, launch: { env: {} } } }),
    },
  })
  const sessionOpen = Promise.withResolvers<void>()
  state.backend.on('normalized', (_threadId, event) => {
    if (event.type === 'session_init') sessionOpen.resolve()
  })
  return {
    ...state, toolsAtPrompt, readinessAtPrompt, sessionOpen: sessionOpen.promise,
    markReady() {
      mkdirSync(marker, { recursive: true })
      writeFileSync(join(marker, 'tools.json'), '{}')
    },
  }
}

describe('Antigravity profile MCP readiness', () => {
  test('a regular first prompt waits for a fresh marker and a warm turn skips the wait', async () => {
    const { home, marker } = profileWithMcp()
    mkdirSync(marker, { recursive: true })
    utimesSync(marker, 1, 1)
    const { backend, agents, markReady, sessionOpen, readinessAtPrompt, toolsAtPrompt } = fixture(home, marker)
    try {
      const run = backend.startRun(request({ tools: [integrationTool] }), { sessionId: 'direct' })
      await sessionOpen
      await delay(125)
      expect(agents[0]!.methods()).not.toContain('session/prompt')
      markReady()
      await run.runPromise
      expect(readinessAtPrompt).toEqual([true])
      expect(toolsAtPrompt).toEqual([['docs__search']])

      utimesSync(marker, 1, 1)
      await backend.startRun(request({
        tools: [integrationTool], conversation: { kind: 'resume', threadId: 'thread-1' },
      }), { sessionId: 'direct' }).runPromise
      expect(agents).toHaveLength(1)
    } finally {
      backend.shutdown()
    }
  })

  test('a delegated session waits for its profile tools and gets the Solus MCP endpoint', async () => {
    const { home, marker } = profileWithMcp()
    const { backend, agents, markReady, sessionOpen, readinessAtPrompt, toolsAtPrompt } = fixture(temporaryDirectory(), marker)
    const parent = setup({ 'session/prompt': () => ({ stopReason: 'end_turn' }) }, { agent: { id: 'codex' } })
    const runtime = new SessionRuntime(new Map([['codex', parent.backend], ['antigravity', backend]]))
    spyOn(runtime, 'seatForTurn').mockImplementation(async (_actor, provider) => provider === 'antigravity' ? {
      home, provider, seat: { kind: 'user', userId: { kind: 'account', accountId: 'delegate-owner' } }, launch: { env: {} },
    } : null)
    const orchestrator = orchestrateSessions(runtime)
    const cwd = temporaryDirectory()
    runtime.on('error', () => {})
    try {
      const sender = await runtime.dispatch.createSession({
        sessionId: 'sender', provider: 'codex', cwd, prompt: 'Assign the work',
        modelId: null, codebaseId: null, reasoningEffort: 'medium', contextWindow: null,
      })
      const child = await orchestrator.spawn(sender.sessionId, {
        sessionId: 'delegate', provider: 'antigravity', cwd, prompt: 'Search the docs',
        modelId: 'gemini-3.8-flash', codebaseId: null, reasoningEffort: 'medium', contextWindow: null,
      })
      await sessionOpen
      expect(child.sessionId).toBe('delegate')
      const run = backend.getSessionHandle('thread-1')!
      await delay(125)
      expect(agents[0]!.methods()).not.toContain('session/prompt')
      markReady()
      await run.runPromise
      expect(readinessAtPrompt).toEqual([true])
      expect(toolsAtPrompt[0]).toContain('start_sessions')
    } finally {
      runtime.shutdown()
    }
  })

  test('a broken server stops delaying the first prompt after the wait limit', async () => {
    const { home, marker } = profileWithMcp()
    const { backend, readinessAtPrompt, sessionOpen } = fixture(home, marker)
    try {
      const run = backend.startRun(request())
      await sessionOpen
      const start = performance.now()
      await run.runPromise
      expect(performance.now() - start).toBeGreaterThanOrEqual(4_900)
      expect(readinessAtPrompt).toEqual([false])
    } finally {
      backend.shutdown()
    }
  }, 8_000)

  test('Stop during startup sends no prompt and the next turn can still wait for the tools', async () => {
    const { home, marker } = profileWithMcp()
    const { backend, agents, exits, markReady, sessionOpen, readinessAtPrompt } = fixture(home, marker)
    try {
      const run = backend.startRun(request())
      await sessionOpen
      await delay(125)
      expect(backend.cancelSession('thread-1')).toBe(true)
      await run.runPromise
      expect(agents[0]!.methods()).not.toContain('session/prompt')
      expect(exits).toEqual([{ code: null, signal: 'SIGINT' }])

      const retry = backend.startRun(request({ conversation: { kind: 'resume', threadId: 'thread-1' } }))
      await delay(125)
      expect(agents[0]!.methods()).not.toContain('session/prompt')
      markReady()
      await retry.runPromise
      expect(readinessAtPrompt).toEqual([true])
    } finally {
      backend.shutdown()
    }
  })
})
