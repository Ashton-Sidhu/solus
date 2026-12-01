import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from '../helpers/bun-sqlite'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { startFakeServers } from './fake-servers'
import type { Integration, IntegrationConnection, IntegrationConnectNeeded } from '@solus/contracts/integration-types'
import type { NormalizedEvent } from '@solus/contracts/types'
import type { AgentToolContext } from '@solus/server/execution/agents/tools/agent-tool'
import type { SessionRuntime } from '@solus/server/execution/session-runtime'
import type { CallClock } from '@solus/server/integrations/call-progress'

mock.module('node:sqlite', () => ({ DatabaseSync }))

const { IntegrationGateway } = await import('@solus/server/integrations/gateway')
const { withActingScope } = await import('@solus/server/vault/acting-scope')
const { HOST_IDENTITY, HOST_SCOPE } = await import('@solus/server/execution/seats/acting-identity')
const { InputRequests } = await import('@solus/server/execution/sessions/input-requests')
const { integrationToolbox, setIntegrationGateway } = await import('@solus/server/integrations/integration-tools')
const { HOST_ACTOR } = await import('@solus/server/admission/actor')
const { ConnectionRequiredError } = await import('@solus/server/integrations/upstream-session')

/**
 * The gateway (docs/plans/mcp-integrations.md §5.1) against a real streamable
 * HTTP MCP server on a loopback port: one upstream session per (integration,
 * person), a cached tool list, and a list the server changes.
 */

/** The host's owner and a member: each a person with a user key, as `ownerKeyOf` gives it. */
const OWNER_SCOPE = { identity: HOST_IDENTITY, personKey: 'local:owner' }
const MEMBER_SCOPE = { identity: HOST_IDENTITY, personKey: 'member-1' }

/** The fake server: every MCP session it opened, so a test can count and change them. */
const upstream: McpServer[] = []
/** The headers the `query` tool itself takes; the transport may take more. */
const toolAccepted = new Set(['Bearer good'])
let httpServer: Server
let integration: Integration

function makeServer(): McpServer {
  const server = new McpServer({ name: 'fake', version: '1.0.0', icons: [{ src: 'data:image/png;base64,iVBO', mimeType: 'image/png' }] }, { instructions: 'Use the echo tool for text.' })
  server.registerTool('echo', {
    description: 'Echo the text.',
    inputSchema: { text: z.string() },
    annotations: { readOnlyHint: true },
    _meta: { ui: { resourceUri: 'ui://echo' } },
  }, async ({ text }) => ({ content: [{ type: 'text', text: `echo: ${text}` }] }))
  server.registerResource('echo-ui', 'ui://echo', { mimeType: 'text/html;profile=mcp-app' }, async () => ({ contents: [{ uri: 'ui://echo', mimeType: 'text/html;profile=mcp-app', text: '<button>Echo</button>' }] }))
  server.registerTool('delete_all', {
    description: 'Delete everything.',
    annotations: { destructiveHint: true },
  }, async () => ({ content: [{ type: 'text', text: 'deleted' }] }))
  server.registerTool('confirm', { description: 'Ask the person first.' }, async () => {
    const answer = await server.server.elicitInput({
      message: 'Which colour?',
      requestedSchema: { type: 'object', properties: { colour: { type: 'string', enum: ['red', 'blue'] } }, required: ['colour'] },
    })
    return { content: [{ type: 'text', text: `${answer.action}: ${String(answer.content?.colour)}` }] }
  })
  return server
}

/** As PlanetScale does: the session takes any header the transport took, and the tool refuses a revoked one in its result. */
function addQueryTool(server: McpServer): McpServer {
  server.registerTool('query', { description: 'Read with the caller\'s token.' }, async (extra) => (
    toolAccepted.has(String(extra.requestInfo?.headers.authorization))
      ? { content: [{ type: 'text', text: 'rows' }] }
      : { isError: true, content: [{ type: 'text', text: 'Permission denied. Please check your API token has the required permissions. (status: 401)' }] }
  ))
  return server
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined
}

function context(events: NormalizedEvent[] = [], abortSignal = new AbortController().signal): AgentToolContext {
  return {
    provider: 'claude-code',
    cwd: '/tmp',
    sessionId: () => 'session-1',
    abortSignal,
    parentToolUseId: () => undefined,
    emit: (event) => events.push(event),
  }
}

function gatewayFor(record: Integration) {
  return new IntegrationGateway({ get: (id) => (id === record.id ? record : null), list: () => [record] })
}

beforeAll(async () => {
  const transports = new Map<string, StreamableHTTPServerTransport>()
  httpServer = createServer(async (req, res) => {
    const parsed = req.method === 'POST' ? await body(req) : undefined
    const sessionId = req.headers['mcp-session-id']
    let transport = typeof sessionId === 'string' ? transports.get(sessionId) : undefined
    if (!transport) {
      const created: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        onsessioninitialized: (id) => { transports.set(id, created) },
      })
      const server = makeServer()
      upstream.push(server)
      await server.connect(created)
      transport = created
    }
    await transport.handleRequest(req, res, parsed)
  })
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
  const { port } = httpServer.address() as AddressInfo
  integration = {
    id: 'int-1',
    organizationId: 'local',
    ownerKey: 'local:test',
    kind: 'mcp',
    slug: 'fake',
    name: 'Fake',
    url: `http://127.0.0.1:${port}/mcp`,
    auth: { kind: 'none' },
    disabledTools: [],
    createdBy: null,
    createdAt: '2026-10-08T00:00:00Z',
    updatedAt: '2026-10-08T00:00:00Z',
  }
})

afterAll(async () => {
  await Promise.all(upstream.map((server) => server.close()))
  httpServer.closeAllConnections()
  await new Promise<void>((resolve) => httpServer.close(() => resolve()))
})

describe('integration gateway', () => {
  test('keeps app metadata and reads its UI on the existing integration connection', async () => {
    const gateway = gatewayFor(integration)
    const captures: string[] = []
    gateway.useAppCapture(async (call) => {
      expect(call.tool._meta).toEqual({ ui: { resourceUri: 'ui://echo' } })
      const resource = await gateway.readResource(call.integration.id, 'ui://echo')
      captures.push('text' in resource.contents[0] ? resource.contents[0].text : '')
    })
    try {
      const result = await withActingScope(HOST_SCOPE, () => gateway.call(integration.id, 'echo', { text: 'hi' }, context()))
      expect(result.text).toBe('echo: hi')
      expect(captures).toEqual(['<button>Echo</button>'])
    } finally {
      await gateway.close()
    }
  })

  test('a call that succeeded stays a success when its app cannot be saved', async () => {
    const gateway = gatewayFor(integration)
    gateway.useAppCapture(async () => {})
    spyOn(gateway, 'toolsFor').mockRejectedValue(new Error('tools/list failed'))
    try {
      const result = await withActingScope(HOST_SCOPE, () => gateway.call(integration.id, 'echo', { text: 'hi' }, context()))
      expect(result).toMatchObject({ ok: true, text: 'echo: hi' })
    } finally {
      await gateway.close()
    }
  })
  test('lists the tools once, caches them, and calls one', async () => {
    const gateway = gatewayFor(integration)
    const opened = upstream.length
    const tools = await withActingScope(HOST_SCOPE, () => gateway.tools(integration.id))
    expect(tools.map((tool) => [tool.name, tool.readOnly, tool.destructive])).toEqual([
      ['echo', true, false],
      ['delete_all', false, true],
      ['confirm', false, false],
    ])
    expect(await withActingScope(HOST_SCOPE, () => gateway.tools(integration.id))).toEqual(tools)
    const result = await withActingScope(HOST_SCOPE, () => gateway.call(integration.id, 'echo', { text: 'hi' }, context()))
    expect(result).toEqual({ ok: true, text: 'echo: hi' })
    // WHY: a second list and a call reuse the session the first list opened.
    expect(upstream.length - opened).toBe(2)
    await gateway.close()
  })

  test('after a tool list, the server\'s own icons go to the icon cache, and a removal drops them', async () => {
    const refreshed: Array<[string, unknown]> = []
    const removed: string[] = []
    const icons = { refresh: async (id: string, served: unknown) => { refreshed.push([id, served]) }, remove: (id: string) => { removed.push(id); return true } }
    const gateway = new IntegrationGateway({ get: (id) => (id === integration.id ? integration : null), list: () => [integration] }, undefined, { icons })
    await withActingScope(HOST_SCOPE, () => gateway.tools(integration.id))
    expect(refreshed).toEqual([[integration.id, [{ src: 'data:image/png;base64,iVBO', mimeType: 'image/png' }]]])
    gateway.forget(integration.id)
    expect(removed).toEqual([integration.id])
    await gateway.close()
  })

  test('a tool the owner turned off leaves the agents\' catalog, and a call to it is refused', async () => {
    // WHY: turning a tool off in Settings must keep agents from using it, also in a run
    // whose tool list was built before the change (docs/plans/mcp-integrations.md §6.1).
    const record: Integration = { ...integration, id: 'int-off', disabledTools: ['delete_all'] }
    const gateway = gatewayFor(record)
    await withActingScope(HOST_SCOPE, () => gateway.tools(record.id))
    setIntegrationGateway(gateway)
    try {
      const toolbox = await integrationToolbox(HOST_ACTOR)
      // The server also lists a resource, so the two resource tools join (mcp-first-class.md §11.2).
      expect(toolbox.tools.map((tool) => tool.name).filter((name) => name.startsWith('fake__')).sort()).toEqual(['fake__confirm', 'fake__echo'])
      expect(toolbox.instructions).toEqual([{ name: 'Fake', slug: 'fake', text: 'Use the echo tool for text.' }])
      record.disabledTools = ['echo', 'delete_all', 'confirm']
      expect((await integrationToolbox(HOST_ACTOR)).instructions).toEqual([])
      const refused = await withActingScope(HOST_SCOPE, () => gateway.call(record.id, 'delete_all', {}, context()))
      expect(refused.ok).toBe(false)
      expect(refused.text).toContain('turned off')
      // The list for Settings still names every tool, so the person can turn it on again.
      expect((await withActingScope(HOST_SCOPE, () => gateway.tools(record.id))).map((tool) => tool.name)).toContain('delete_all')
    } finally {
      setIntegrationGateway(null)
      await gateway.close()
    }
  })

  test('two people get two upstream sessions', async () => {
    const gateway = gatewayFor(integration)
    const opened = upstream.length
    await withActingScope(OWNER_SCOPE, () => gateway.call(integration.id, 'echo', { text: 'a' }, context()))
    await withActingScope(MEMBER_SCOPE, () => gateway.call(integration.id, 'echo', { text: 'b' }, context()))
    await withActingScope(MEMBER_SCOPE, () => gateway.call(integration.id, 'echo', { text: 'c' }, context()))
    // WHY: a later sign-in puts each person's token on their own session (§4.1).
    expect(upstream.length - opened).toBe(3)
    await gateway.close()
  })

  test('invalidate drops the list and the next list opens a new session', async () => {
    const gateway = gatewayFor(integration)
    await withActingScope(HOST_SCOPE, () => gateway.tools(integration.id))
    const opened = upstream.length
    gateway.invalidate(integration.id)
    expect((await withActingScope(HOST_SCOPE, () => gateway.tools(integration.id))).length).toBe(3)
    expect(upstream.length - opened).toBe(2)
    await gateway.close()
  })

  test('tools/list_changed from the server drops the cache and tells the listeners', async () => {
    const gateway = gatewayFor(integration)
    await withActingScope(HOST_SCOPE, () => gateway.tools(integration.id))
    const server = upstream.at(-1)!
    const changed = new Promise<string>((resolve) => gateway.onToolsChanged(resolve))
    server.registerTool('added', { description: 'New.' }, async () => ({ content: [{ type: 'text', text: 'new' }] }))
    expect(await changed).toBe(integration.id)
    const names = (await withActingScope(HOST_SCOPE, () => gateway.tools(integration.id))).map((tool) => tool.name)
    expect(names).toContain('added')
    await gateway.close()
  })

  test('an elicitation asks the person, and their answer reaches the server', async () => {
    const gateway = gatewayFor(integration)
    const events: NormalizedEvent[] = []
    const inputRequests = new InputRequests(fakeRuntime(events))
    const call = withActingScope(HOST_SCOPE, () => gateway.call(integration.id, 'confirm', {}, {
      ...context(),
      emit: (event) => {
        events.push(event)
        // The provider-event path files the request on its session, as a provider's would be.
        if (event.type === 'question_request') inputRequests.questionIdToSession.set(event.questionId, 'session-1')
      },
    }))
    const asked = await waitFor(() => events.find((event) => event.type === 'question_request'))
    expect(asked.type === 'question_request' && asked.kind).toBe('mcp_form')
    if (asked.type !== 'question_request') throw new Error('no question')
    // WHY: the answer goes through the same RPC path a Codex elicitation's does.
    expect(await inputRequests.respondToQuestion('session-1', asked.questionId, { colour: 'blue' }, { principal: { kind: 'system' }, user: null })).toBe(true)
    expect(await call).toEqual({ ok: true, text: 'accept: blue' })
    await gateway.close()
  })

  test('an unreachable server fails the call with a short message naming the integration', async () => {
    const gateway = gatewayFor({ ...integration, url: 'http://127.0.0.1:1/mcp' })
    const result = await withActingScope(HOST_SCOPE, () => gateway.call(integration.id, 'echo', { text: 'x' }, context()))
    expect(result.ok).toBe(false)
    expect(result.text).toContain('Fake')
    await gateway.close()
  })
})

test('a modern tool list expires when its server gives ttlMs zero', async () => {
  const fake = await startFakeServers()
  fake.modernTtlMs = 0
  const gateway = gatewayFor({ ...integration, id: 'int-ttl', url: fake.modernMcpUrl })
  try {
    await withActingScope(HOST_SCOPE, () => gateway.tools('int-ttl'))
    await withActingScope(HOST_SCOPE, () => gateway.tools('int-ttl'))
    expect(fake.modernToolLists).toBe(2)
  } finally { await gateway.close(); await fake.close() }
})

test('legacy and modern server facts carry their server instructions', async () => {
  const legacy = gatewayFor(integration)
  const fake = await startFakeServers()
  const modern = gatewayFor({ ...integration, id: 'int-facts', url: fake.modernMcpUrl })
  try {
    expect((await withActingScope(HOST_SCOPE, () => legacy.facts(integration.id)))).toMatchObject({ era: 'legacy', instructions: 'Use the echo tool for text.' })
    expect((await withActingScope(HOST_SCOPE, () => modern.facts('int-facts')))).toMatchObject({ era: 'modern', instructions: 'Use modern echo for text.' })
  } finally { await legacy.close(); await modern.close(); await fake.close() }
})

test('a modern list change makes the gateway read tools again', async () => {
  const fake = await startFakeServers()
  const gateway = gatewayFor({ ...integration, id: 'int-modern-change', url: fake.modernMcpUrl })
  try {
    await withActingScope(HOST_SCOPE, () => gateway.tools('int-modern-change'))
    expect(fake.modernToolLists).toBe(1)
    const changed = new Promise<string>((resolve) => gateway.onToolsChanged(resolve))
    fake.modernToolChanged()
    expect(await changed).toBe('int-modern-change')
    await withActingScope(HOST_SCOPE, () => gateway.tools('int-modern-change'))
    expect(fake.modernToolLists).toBe(2)
  } finally { await gateway.close(); await fake.close() }
})

test('a broken modern response does not repeat a tool that can write', async () => {
  const fake = await startFakeServers()
  const gateway = gatewayFor({ ...integration, id: 'int-broken', url: fake.modernMcpUrl })
  try {
    const result = await withActingScope(HOST_SCOPE, () => gateway.call('int-broken', 'break_stream', {}, context()))
    expect(result.ok).toBe(false)
    expect(result.text).toContain('request may have run')
    expect(fake.brokenCalls).toBe(1)
  } finally { await gateway.close(); await fake.close() }
})

test('modern input_required uses the question card and resumes the paused call', async () => {
  const fake = await startFakeServers()
  const gateway = gatewayFor({ ...integration, id: 'int-modern', url: fake.modernMcpUrl })
  const events: NormalizedEvent[] = []
  const inputRequests = new InputRequests(fakeRuntime(events))
  try {
    const tools = await withActingScope(HOST_SCOPE, () => gateway.tools('int-modern'))
    expect(tools.map((tool) => tool.name)).toEqual(['echo', 'confirm', 'break_stream'])
    const call = withActingScope(HOST_SCOPE, () => gateway.call('int-modern', 'confirm', {}, {
      ...context(), emit: (event) => {
        events.push(event)
        if (event.type === 'question_request') inputRequests.questionIdToSession.set(event.questionId, 'session-1')
      },
    }))
    const asked = await waitFor(() => events.find((event) => event.type === 'question_request'))
    expect(asked.type === 'question_request' && asked.kind).toBe('mcp_form')
    if (asked.type !== 'question_request') throw new Error('no question')
    expect(await inputRequests.respondToQuestion('session-1', asked.questionId, { colour: 'blue' }, { principal: { kind: 'system' }, user: null })).toBe(true)
    expect(await call).toEqual({ ok: true, text: 'accept: blue' })
  } finally { await gateway.close(); await fake.close() }
})

test('the call timeout stays paused while the person answers', async () => {
  const fake = await startFakeServers()
  const timers = new Map<number, () => void>()
  let nextTimer = 0
  let now = 0
  const deadlines = new Map<number, number>()
  const clock = {
    setTimeout: (callback: () => void, delay: number) => { const id = ++nextTimer; timers.set(id, callback); deadlines.set(id, now + delay); return id as unknown as ReturnType<typeof setTimeout> },
    clearTimeout: (id: ReturnType<typeof setTimeout>) => { timers.delete(id as unknown as number); deadlines.delete(id as unknown as number) },
    now: () => now,
    advance: (milliseconds: number) => {
      now += milliseconds
      for (const [id, deadline] of [...deadlines]) if (deadline <= now) { deadlines.delete(id); timers.get(id)?.(); timers.delete(id) }
    },
  }
  const gateway = new IntegrationGateway({ get: () => ({ ...integration, id: 'int-clock', url: fake.modernMcpUrl }), list: () => [] }, clock as unknown as CallClock)
  const events: NormalizedEvent[] = []
  const inputRequests = new InputRequests(fakeRuntime(events))
  try {
    const call = withActingScope(HOST_SCOPE, () => gateway.call('int-clock', 'confirm', {}, {
      ...context(), emit: (event) => {
        events.push(event)
        if (event.type === 'question_request') inputRequests.questionIdToSession.set(event.questionId, 'session-1')
      },
    }))
    const asked = await waitFor(() => events.find((event) => event.type === 'question_request'))
    if (asked.type !== 'question_request') throw new Error('no question')
    // The person can take longer than the call limit without using a real wait.
    expect(timers.size).toBe(0)
    clock.advance(61_000)
    expect(await inputRequests.respondToQuestion('session-1', asked.questionId, { colour: 'blue' }, { principal: { kind: 'system' }, user: null })).toBe(true)
    expect(await call).toEqual({ ok: true, text: 'accept: blue' })
    expect(timers.size).toBe(0)
  } finally { await gateway.close(); await fake.close() }
})

describe('integration gateway with sign-in', () => {
  /** Every `Authorization` header the server saw, in order, the header of each `tools/list`, and the sessions it opened. */
  const seen: Array<string | undefined> = []
  const toolLists: Array<string | undefined> = []
  const opened: McpServer[] = []
  /** The headers the server takes now: a test removes one to make its token expire. */
  const accepted = new Set(['Bearer good'])
  let authServer: Server
  let oauthIntegration: Integration

  beforeAll(async () => {
    const transports = new Map<string, StreamableHTTPServerTransport>()
    authServer = createServer(async (req, res) => {
      seen.push(req.headers.authorization)
      if (!accepted.has(req.headers.authorization ?? '')) {
        res.writeHead(401, { 'www-authenticate': 'Bearer' }).end()
        return
      }
      const parsed = req.method === 'POST' ? await body(req) : undefined
      if (parsed && typeof parsed === 'object' && 'method' in parsed && parsed.method === 'tools/list') toolLists.push(req.headers.authorization)
      const sessionId = req.headers['mcp-session-id']
      let transport = typeof sessionId === 'string' ? transports.get(sessionId) : undefined
      if (!transport) {
        const created: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
          sessionIdGenerator: randomUUID,
          onsessioninitialized: (id) => { transports.set(id, created) },
        })
        const server = addQueryTool(makeServer())
        opened.push(server)
        await server.connect(created)
        transport = created
      }
      await transport.handleRequest(req, res, parsed)
    })
    await new Promise<void>((resolve) => authServer.listen(0, '127.0.0.1', resolve))
    const { port } = authServer.address() as AddressInfo
    oauthIntegration = {
      ...integration,
      id: 'int-oauth',
      slug: 'secure',
      name: 'Secure',
      url: `http://127.0.0.1:${port}/mcp`,
      auth: { kind: 'oauth', discover: `http://127.0.0.1:${port}/.well-known/oauth-protected-resource`, registration: 'dynamic' },
    }
  })

  afterAll(async () => {
    await Promise.all(opened.map((server) => server.close()))
    authServer.closeAllConnections()
    await new Promise<void>((resolve) => authServer.close(() => resolve()))
  })

  /** A credentials fake: one header per person, and every `markNeedsSignIn` it received. */
  function credentialsFor(headers: Map<string, string>) {
    const refused: Array<{ integrationId: string, personKey: string }> = []
    const asked: string[] = []
    return {
      refused,
      asked,
      authorizationFor: async (_integrationId: string, personKey: string) => {
        asked.push(personKey)
        return headers.get(personKey) ?? null
      },
      markNeedsSignIn: (integrationId: string, personKey: string) => { refused.push({ integrationId, personKey }) },
    }
  }

  function signedInGateway(headers: Map<string, string>, record: Integration = oauthIntegration) {
    const gateway = gatewayFor(record)
    const credentials = credentialsFor(headers)
    gateway.useCredentials(credentials)
    const raised: IntegrationConnectNeeded[] = []
    gateway.onConnectNeeded((request) => raised.push(request))
    return { gateway, credentials, raised }
  }

  test('a person with a connection calls the tool, and their header reaches the server', async () => {
    const { gateway, raised } = signedInGateway(new Map([['local:owner', 'Bearer good']]))
    seen.length = 0
    const result = await withActingScope(OWNER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'hi' }, context()))
    expect(result).toEqual({ ok: true, text: 'echo: hi' })
    // WHY: the token is sent to the integration's own server on every request (§4.1 rule 4).
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((header) => header === 'Bearer good')).toBe(true)
    expect(raised).toEqual([])
    await gateway.close()
  })

  test('a person with no connection gets CONNECTION_REQUIRED and the connect card', async () => {
    const { gateway, raised } = signedInGateway(new Map())
    seen.length = 0
    const result = await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'hi' }, context()))
    expect(result.ok).toBe(false)
    expect(result.text).toBe('CONNECTION_REQUIRED: Sign in to Secure in Settings → MCP, then try again.')
    // WHY: no call is made without a connection (§4.1 rule 2), and the waiting conversation shows the card.
    expect(seen).toEqual([])
    expect(raised).toEqual([{ integrationId: oauthIntegration.id, integrationName: 'Secure', sessionId: 'session-1' }])
    await gateway.close()
  })

  test('a token the server refuses moves the connection to needs-sign-in', async () => {
    const { gateway, credentials, raised } = signedInGateway(new Map([['member-1', 'Bearer bad']]))
    const result = await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'hi' }, context()))
    expect(result.text).toStartWith('CONNECTION_REQUIRED:')
    expect(credentials.refused).toEqual([{ integrationId: oauthIntegration.id, personKey: 'member-1' }])
    expect(raised.map((request) => request.sessionId)).toEqual(['session-1'])
    // WHY: the next call asks for the header again instead of reusing the refused one.
    await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'again' }, context()))
    expect(credentials.asked).toEqual(['member-1', 'member-1'])
    await gateway.close()
  })

  test('a token that expires while its session is open is read again before the person is asked to sign in', async () => {
    // WHY: a session keeps the header it opened with; an expired one must not end a connection the refresh can renew.
    const headers = new Map([['member-1', 'Bearer old']])
    const { gateway, credentials, raised } = signedInGateway(headers)
    accepted.add('Bearer old')
    try {
      expect(await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'first' }, context()))).toEqual({ ok: true, text: 'echo: first' })
      accepted.delete('Bearer old')
      accepted.add('Bearer new')
      headers.set('member-1', 'Bearer new')
      const renewed = await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'second' }, context()))
      expect(renewed).toEqual({ ok: true, text: 'echo: second' })
      expect(credentials.asked).toEqual(['member-1', 'member-1'])
      expect(credentials.refused).toEqual([])
      expect(raised).toEqual([])

      // A header the server still refuses after it was read again needs the person.
      accepted.delete('Bearer new')
      const refused = await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'third' }, context()))
      expect(refused.text).toStartWith('CONNECTION_REQUIRED:')
      expect(credentials.refused).toEqual([{ integrationId: oauthIntegration.id, personKey: 'member-1' }])
    } finally {
      accepted.delete('Bearer old')
      accepted.delete('Bearer new')
      await gateway.close()
    }
  })

  test('a tool that refuses a revoked token in its result reads the header again, past the copy, and retries once', async () => {
    // WHY: a sign-in made again revokes the old token. PlanetScale takes the old one when
    // the session opens and refuses it only inside each call, so the host kept sending
    // the dead copy while the row said Connected.
    const account = new Map([['member-1', 'Bearer old']])
    const copies = new Map<string, string>()
    const forgotten: string[] = []
    const gateway = gatewayFor(oauthIntegration)
    gateway.useCredentials({
      authorizationFor: async (_id: string, personKey: string) => {
        if (!copies.has(personKey)) copies.set(personKey, account.get(personKey) ?? '')
        return copies.get(personKey) ?? null
      },
      markNeedsSignIn: () => undefined,
      forgetCached: (_id: string, personKey: string) => { forgotten.push(personKey); copies.delete(personKey) },
    })
    accepted.add('Bearer old')
    accepted.add('Bearer new')
    try {
      expect(await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'warm' }, context()))).toEqual({ ok: true, text: 'echo: warm' })
      account.set('member-1', 'Bearer new')
      toolAccepted.add('Bearer new')
      expect(await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'query', {}, context()))).toEqual({ ok: true, text: 'rows' })
      expect(forgotten).toEqual(['member-1'])

      // A token still refused after it was read again is the server's answer: once only, and the person is not asked to sign in.
      account.set('member-1', 'Bearer old')
      copies.delete('member-1')
      toolAccepted.delete('Bearer new')
      const refused = await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'query', {}, context()))
      expect(refused.ok).toBe(false)
      expect(refused.text).toContain('(status: 401)')
      expect(forgotten).toEqual(['member-1', 'member-1'])
    } finally {
      accepted.delete('Bearer old')
      accepted.delete('Bearer new')
      toolAccepted.delete('Bearer new')
      await gateway.close()
    }
  })

  test('an app read reads an expired header again, then moves the connection to needs-sign-in', async () => {
    // WHY: MCP App documents, resource reads, and attachments use the person's connection
    // as a call does. A header that expired while its session was open must not fail them
    // while the refresh can renew it, and a refused one must not leave the row Connected.
    const headers = new Map([['member-1', 'Bearer old']])
    const { gateway, credentials } = signedInGateway(headers)
    const read = () => withActingScope(MEMBER_SCOPE, () => gateway.readResource(oauthIntegration.id, 'ui://echo', null))
    accepted.add('Bearer old')
    try {
      expect((await read()).contents).toEqual([{ uri: 'ui://echo', mimeType: 'text/html;profile=mcp-app', text: '<button>Echo</button>' }])
      accepted.delete('Bearer old')
      accepted.add('Bearer new')
      headers.set('member-1', 'Bearer new')
      expect((await read()).contents).toHaveLength(1)
      expect(credentials.asked).toEqual(['member-1', 'member-1'])
      expect(credentials.refused).toEqual([])

      accepted.delete('Bearer new')
      expect(await read().catch((error: unknown) => error)).toBeInstanceOf(ConnectionRequiredError)
      expect(credentials.refused).toEqual([{ integrationId: oauthIntegration.id, personKey: 'member-1' }])
    } finally {
      accepted.delete('Bearer old')
      accepted.delete('Bearer new')
      await gateway.close()
    }
  })

  test('tools/list_changed on the session of a second account drops the person\'s tool list', async () => {
    // WHY: the tools are the server's, and the person's first account lists them. A change
    // heard on the session of another account must make the next read list them again.
    const headers = new Map([['default', 'Bearer good'], ['work', 'Bearer work']])
    const account = (accountId: string, label: string): IntegrationConnection => ({
      integrationId: oauthIntegration.id, accountId, status: 'connected', source: 'host', label, info: null, error: null, updatedAt: '2026-11-20T00:00:00Z',
    })
    const gateway = gatewayFor(oauthIntegration)
    gateway.useCredentials({
      authorizationFor: async (_id: string, _personKey: string, accountId = 'default') => headers.get(accountId) ?? null,
      markNeedsSignIn: () => undefined,
      accountsFor: () => [account('default', 'Personal'), account('work', 'Work')],
    })
    accepted.add('Bearer work')
    try {
      await withActingScope(MEMBER_SCOPE, () => gateway.tools(oauthIntegration.id))
      expect(await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'hi', solus_account: 'Work' }, context()))).toEqual({ ok: true, text: 'echo: hi' })
      toolLists.length = 0
      const changed = new Promise<string>((resolve) => gateway.onToolsChanged(resolve))
      opened.at(-1)!.registerTool('added', { description: 'New.' }, async () => ({ content: [{ type: 'text', text: 'new' }] }))
      expect(await changed).toBe(oauthIntegration.id)
      await withActingScope(MEMBER_SCOPE, () => gateway.tools(oauthIntegration.id))
      expect(toolLists).toEqual(['Bearer good'])
    } finally {
      accepted.delete('Bearer work')
      await gateway.close()
    }
  })

  test('two people get two sessions, each with their own header', async () => {
    const { gateway, credentials } = signedInGateway(new Map([['local:owner', 'Bearer good'], ['member-1', 'Bearer bad']]))
    const sessionsBefore = opened.length
    const owner = await withActingScope(OWNER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'owner' }, context()))
    const member = await withActingScope(MEMBER_SCOPE, () => gateway.call(oauthIntegration.id, 'echo', { text: 'member' }, context()))
    // WHY: the member's refused token never borrows the owner's session (§4.1 rule 1).
    expect(owner).toEqual({ ok: true, text: 'echo: owner' })
    expect(member.text).toStartWith('CONNECTION_REQUIRED:')
    expect(credentials.refused.map((entry) => entry.personKey)).toEqual(['member-1'])
    expect(opened.length - sessionsBefore).toBe(2)
    await gateway.close()
  })

  test('a person with no connection still sees the tools another person listed', async () => {
    const { gateway } = signedInGateway(new Map([['local:owner', 'Bearer good']]))
    await withActingScope(OWNER_SCOPE, () => gateway.tools(oauthIntegration.id))
    const tools = await withActingScope(MEMBER_SCOPE, () => gateway.tools(oauthIntegration.id))
    expect(tools.map((tool) => tool.name)).toEqual(['echo', 'delete_all', 'confirm', 'query'])
    await gateway.close()
  })

  test('a run lists a member\'s own server with their sign-in, on a host with no owner connection', async () => {
    // WHY: a managed host has no owner. A member's personal server refuses an anonymous
    // list, so its tools must be listed for the run's person when the run starts —
    // not at boot as the host — or a run after a restart gets none of them.
    const personal: Integration = { ...oauthIntegration, id: 'int-personal', ownerKey: 'member-1' }
    const { gateway } = signedInGateway(new Map([['member-1', 'Bearer good']]), personal)
    const memberActor = {
      principal: { kind: 'org-member' as const, userId: 'member-1', organizationId: 'org-1', organizationRole: 'member' as const, teamIds: [], hostKind: 'cloud' as const, displayName: 'Member', deviceId: 'member-device', deviceLabel: 'Browser', expiresAt: Date.now() + 300_000 },
      user: { id: { kind: 'account' as const, accountId: 'member-1' }, displayName: 'Member' },
    }
    setIntegrationGateway(gateway)
    try {
      const names = (await integrationToolbox(memberActor)).tools.map((tool) => tool.name).filter((name) => name.startsWith('secure__')).sort()
      expect(names).toEqual(['secure__confirm', 'secure__delete_all', 'secure__echo', 'secure__query'])
      // The host's own work has no person: the server refuses it, and nothing is cached as the member's.
      seen.length = 0
      const fresh = signedInGateway(new Map([['member-1', 'Bearer good']]), personal).gateway
      setIntegrationGateway(fresh)
      const hostWork = await integrationToolbox(HOST_ACTOR)
      expect({ tools: hostWork.tools, instructions: hostWork.instructions, skipped: hostWork.cliSkip.servers }).toEqual({ tools: [], instructions: [], skipped: [] })
      expect(seen.every((header) => header === undefined)).toBe(true)
      await fresh.close()
    } finally {
      setIntegrationGateway(null)
      await gateway.close()
    }
  })
})

async function waitFor<T>(read: () => T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value = read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out')
}

/** The parts of the runtime an answer touches: the live session that holds the request. */
function fakeRuntime(events: NormalizedEvent[]): SessionRuntime {
  const session = {
    sessionId: 'session-1',
    backendId: 'claude-code',
    get pendingInputEvents() { return events.filter((event) => event.type === 'question_request') },
    set pendingInputEvents(_next: NormalizedEvent[]) {},
    hasPendingInput: true,
  }
  const runtime = {
    dispatch: { admission: null },
    activeSessions: new Map([['session-1', session]]),
    backends: new Map([['claude-code', { permissions: { respondToQuestion: () => false } }]]),
    reportToActiveRun: () => {},
    sessionEmitter: { resolveQuestion: () => {} },
    publish: () => {},
    statuses: { refresh: () => {}, endTurn: () => {}, pendingInputStatus: () => 'running' },
  }
  // SAFETY: the test fake holds every runtime member `respondToQuestion` reads.
  return runtime as unknown as SessionRuntime
}
