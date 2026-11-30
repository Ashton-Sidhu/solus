import { expect, test } from 'bun:test'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { antigravityAgent } from '@solus/server/execution/agents/acp/antigravity'
import { backgroundWaitAgentTool } from '@solus/server/execution/agents/tools/background-wait-tool'
import { runToolBindingFor, runToolServer, setAgentToolEndpointUrl } from '@solus/server/execution/agents/tools/agent-tool-endpoint'
import { setSessionController } from '@solus/server/execution/agents/tools/session-tools'
import { markAwaitedTasks } from '@solus/server/execution/sessions/background-work'
import { request, setup, type FakeAgent } from './helpers/acp-fake-agent'

const command = { sessionUpdate: 'tool_call', toolCallId: 'call-command', kind: 'execute', title: 'Run command', status: 'in_progress', rawInput: { CommandLine: 'npm run dev', WaitMsBeforeAsync: 500 } }

function startCommands(onPrompt: FakeAgent['handlers']['session/prompt'], supportsWait = true) {
  setAgentToolEndpointUrl('http://127.0.0.1:1/mcp')
  const fixture = setup({
    'session/prompt': onPrompt,
  }, { agent: {
    isBackgroundCommand: supportsWait ? antigravityAgent.isBackgroundCommand : undefined,
    deferToolsProxy: antigravityAgent.deferToolsProxy,
  } })
  const { backend } = fixture
  const run = backend.startRun(request({ tools: [backgroundWaitAgentTool] }), { sessionId: 'solus-session' })
  const wakes: string[] = []
  backend.on('background-task-completed', (threadId) => wakes.push(threadId))
  setSessionController({
    getSessionInfo: async () => null,
    loadSessionTail: async () => [],
    liveStatus: () => null,
    pendingInputEvents: () => [],
    loadPlanContent: async () => null,
    listPlans: async () => [],
    invalidatePlanCaches: () => {},
    awaitBackgroundTasks: (sessionId, ids, waiting) => sessionId === run.sessionId
      ? markAwaitedTasks({
        sessionId, agentSessionId: 'thread-1', backendId: 'antigravity', status: 'running',
        pendingInputEvents: [], lastActivityAt: 0, promptCount: 1,
      }, ids, waiting, backend)
      : null,
  })
  return { ...fixture, run, wakes }
}

async function commandToolClient(agent: FakeAgent): Promise<Client> {
  const params = agent.received.find(({ method }) => method === 'session/new')?.params as {
    mcpServers: Array<{ headers: Array<{ name: string; value: string }> }>
  }
  const token = params.mcpServers[0]?.headers.find(({ name }) => name === 'Authorization')?.value.replace(/^Bearer /, '')
  const binding = token && runToolBindingFor(token)
  if (!binding) throw new Error('The running fixture did not receive Solus tools.')
  const server = runToolServer(binding)
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'antigravity-fixture', version: '1' })
  await client.connect(clientTransport)
  return client
}

async function setWaiting(client: Client, id: string, waiting: boolean) {
  const result = await client.callTool({ name: 'tool_call', arguments: {
    name: 'background_wait', arguments: { task_ids: [id], waiting },
  } })
  expect(result.isError).not.toBe(true)
  const { content } = result
  if (!Array.isArray(content) || content[0]?.type !== 'text') throw new Error('The tool did not return JSON text.')
  return JSON.parse(content[0].text)
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

test('Solus releases only the named command and routes completion to its original card', async () => {
  const prompt = Promise.withResolvers<void>()
  const { backend, agents, events, run, wakes } = startCommands((_params, agent) => {
    agent.update('thread-1', command)
    agent.update('thread-1', { ...command, toolCallId: 'call-tests', rawInput: { CommandLine: 'npm test' } })
    prompt.resolve()
    return { stopReason: 'end_turn' }
  })
  let client: Client | undefined
  try {
    await prompt.promise
    await tick()
    expect(backend.isSessionRunning('thread-1')).toBe(true)
    client = await commandToolClient(agents[0]!)
    const search = await client.callTool({ name: 'tool_search', arguments: { query: 'background_wait' } })
    expect(search.content).toContainEqual(expect.objectContaining({ text: expect.stringContaining('"name":"background_wait"') }))
    expect(await setWaiting(client, 'thread-1/task-2', false)).toEqual({
      matched: [], unmatched: ['thread-1/task-2'],
      running: [{ id: 'call-command', command: 'npm run dev' }, { id: 'call-tests', command: 'npm test' }],
    })
    expect(await setWaiting(client, 'call-command', false)).toEqual({ matched: ['call-command'], unmatched: [] })
    expect(backend.isSessionRunning('thread-1')).toBe(true)
    expect(await setWaiting(client, 'call-command', true)).toEqual({ matched: ['call-command'], unmatched: [] })
    agents[0]!.update('thread-1', { sessionUpdate: 'tool_call_update', toolCallId: 'call-tests', status: 'completed' })
    await tick()
    expect(backend.isSessionRunning('thread-1')).toBe(true)
    expect(await setWaiting(client, 'call-command', false)).toEqual({ matched: ['call-command'], unmatched: [] })
    await run.runPromise
    expect(agents[0]!.methods()).not.toContain('session/cancel')
    expect((await backend.loadSession('thread-1')).find((row) => row.toolId === 'call-command')?.toolStatus).toBe('running')

    agents[0]!.update('thread-1', { sessionUpdate: 'tool_call_update', toolCallId: 'call-command', status: 'in_progress' })
    expect(wakes).toEqual([])
    agents[0]!.update('thread-1', { sessionUpdate: 'tool_call_update', toolCallId: 'call-command', status: 'completed', rawOutput: { output: 'server exited' } })
    expect(events.filter((event) => event.type === 'tool_call' && event.toolId === 'call-command')).toHaveLength(1)
    expect(events).toContainEqual({ type: 'tool_result', toolUseId: 'call-command', content: 'server exited', isError: false })
    expect((await backend.loadSessionPage({ sessionId: 'thread-1', turnLimit: 1 })).messages.filter((row) => row.toolId === 'call-command')).toEqual([
      expect.objectContaining({ toolStatus: 'completed', content: 'server exited' }),
    ])
    expect(wakes).toEqual(['thread-1'])
  } finally {
    await client?.close()
    backend.shutdown()
  }
})

test('release leaves an unanswered ACP prompt open, and a connection close fails the detached card', async () => {
  const started = Promise.withResolvers<void>()
  const answer = Promise.withResolvers<{ stopReason: string }>()
  const { backend, agents, events, run, wakes } = startCommands((_params, agent) => {
    agent.update('thread-1', command)
    started.resolve()
    return answer.promise
  })
  let client: Client | undefined
  try {
    await started.promise
    client = await commandToolClient(agents[0]!)
    expect(await setWaiting(client, 'call-command', false)).toEqual({ matched: ['call-command'], unmatched: [] })
    expect(backend.isSessionRunning('thread-1')).toBe(true)
    expect(agents[0]!.methods()).not.toContain('session/cancel')
    answer.resolve({ stopReason: 'end_turn' })
    await run.runPromise

    backend.shutdown()
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool_result', toolUseId: 'call-command', isError: true }))
    expect((await backend.loadSession('thread-1')).find((row) => row.toolId === 'call-command')?.toolStatus).toBe('error')
    expect(wakes).toEqual([])
  } finally {
    await client?.close()
    backend.shutdown()
  }
})

test('an ACP adapter without command support receives no background_wait tool', async () => {
  const { backend, agents, run } = startCommands((_params, agent) => {
    agent.update('thread-1', command)
    return { stopReason: 'end_turn' }
  }, false)
  try {
    await run.runPromise
    expect(agents[0]!.received.find(({ method }) => method === 'session/new')?.params).toMatchObject({ mcpServers: [] })
  } finally {
    backend.shutdown()
  }
})
