import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'

/**
 * One loopback HTTP server that plays both sides of an MCP sign-in: an MCP
 * server that accepts only the credentials in `accepted`, its protected-resource
 * metadata, and an authorization server with registration, a token endpoint,
 * and revocation. Codes are issued by the test with `issueCode`, as a browser
 * would bring them back.
 */

interface IssuedCode {
  challenge: string
  resource: string | null
  redirectUri: string | null
}

export interface FakeServers {
  base: string
  mcpUrl: string
  modernMcpUrl: string
  brokenCalls: number
  modernToolLists: number
  modernToolChanged(): void
  modernTtlMs: number
  resourceMetadataUrl: string
  /** An MCP server that takes an `X-Api-Key` header and names no sign-in: a `headers` server (docs/plans/mcp-add-server.md). */
  keyedMcpUrl: string
  /** Authorization header values the MCP server accepts. */
  accepted: Set<string>
  /** `X-Api-Key` values the keyed MCP server accepts. */
  acceptedKeys: Set<string>
  /** Every `X-Api-Key` header the keyed MCP endpoint saw. */
  keyedHeaders: Array<string | undefined>
  registrations: Array<{ redirect_uris: string[]; token_endpoint_auth_method?: string }>
  tokenRequests: URLSearchParams[]
  revoked: string[]
  /** Every Authorization header the MCP endpoint saw. */
  mcpAuthorizations: Array<string | undefined>
  /**
   * Whether the authorization server offers dynamic registration, and whether
   * it reads Client ID Metadata Documents. `anonymous`: the MCP server takes
   * calls without a header, and still advertises its OAuth. `refuseRefreshClient`:
   * a refresh is refused for the client, as Google refuses one sent without its secret.
   */
  options: { registration: boolean; metadataDocument: boolean; refuseRefresh: boolean; refuseRefreshClient: boolean; expiresIn: number; anonymous: boolean }
  issueCode(challenge: string, resource: string | null, redirectUri: string | null): string
  close(): Promise<void>
}

const parsedRegistration = z.object({ redirect_uris: z.array(z.string()), token_endpoint_auth_method: z.string().optional() })

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

function json(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

export async function startFakeServers(): Promise<FakeServers> {
  const modernListeners = new Set<ServerResponse>()
  const codes = new Map<string, IssuedCode>()
  const refreshTokens = new Set<string>()
  let counter = 0
  const fake: Omit<FakeServers, 'base' | 'mcpUrl' | 'resourceMetadataUrl' | 'keyedMcpUrl' | 'close'> = {
    accepted: new Set(),
    acceptedKeys: new Set(),
    keyedHeaders: [],
    registrations: [],
    tokenRequests: [],
    revoked: [],
    mcpAuthorizations: [],
    brokenCalls: 0,
    modernToolLists: 0,
    modernToolChanged() {
      for (const listener of modernListeners) listener.write(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed', params: {} })}\n\n`)
    },
    modernTtlMs: 60_000,
    options: { registration: true, metadataDocument: false, refuseRefresh: false, refuseRefreshClient: false, expiresIn: 3600, anonymous: false },
    issueCode(challenge, resource, redirectUri) {
      const code = `code-${++counter}`
      codes.set(code, { challenge, resource, redirectUri })
      return code
    },
  }
  let base = ''

  const issueToken = (res: ServerResponse) => {
    const accessToken = `access-${++counter}`
    const refreshToken = `refresh-${counter}`
    fake.accepted.add(`Bearer ${accessToken}`)
    refreshTokens.add(refreshToken)
    json(res, 200, { access_token: accessToken, token_type: 'Bearer', expires_in: fake.options.expiresIn, refresh_token: refreshToken })
  }

  const token = (res: ServerResponse, form: URLSearchParams) => {
    fake.tokenRequests.push(form)
    if (form.get('grant_type') === 'authorization_code') {
      const issued = codes.get(form.get('code') ?? '')
      const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')
      if (!issued || issued.challenge !== challenge || issued.redirectUri !== form.get('redirect_uri')) return json(res, 400, { error: 'invalid_grant' })
      codes.delete(form.get('code') ?? '')
      return issueToken(res)
    }
    if (form.get('grant_type') === 'refresh_token') {
      if (fake.options.refuseRefreshClient) return json(res, 400, { error: 'invalid_request', error_description: 'client_secret is missing.' })
      if (fake.options.refuseRefresh || !refreshTokens.has(form.get('refresh_token') ?? '')) return json(res, 400, { error: 'invalid_grant' })
      return issueToken(res)
    }
    return json(res, 400, { error: 'unsupported_grant_type' })
  }

  const mcp = async (req: IncomingMessage, res: ServerResponse) => {
    const authorization = req.headers.authorization
    fake.mcpAuthorizations.push(authorization)
    if (!fake.options.anonymous && (!authorization || !fake.accepted.has(authorization))) {
      res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` })
      res.end()
      return
    }
    return serveMcp(req, res)
  }

  /** A key in a header of its own, with a plain 401 that names no sign-in. */
  const keyedMcp = async (req: IncomingMessage, res: ServerResponse) => {
    const key = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : undefined
    fake.keyedHeaders.push(key)
    if (!key || !fake.acceptedKeys.has(key)) {
      res.writeHead(401)
      res.end()
      return
    }
    return serveMcp(req, res)
  }

  const serveMcp = async (req: IncomingMessage, res: ServerResponse) => {
    const text = req.method === 'POST' ? await readBody(req) : ''
    const server = new McpServer({ name: 'fake-mcp', title: 'Fake MCP', version: '1.0.0' })
    server.registerTool('echo', { description: 'Echo.', inputSchema: { text: z.string() } }, async ({ text: value }) => ({ content: [{ type: 'text', text: value }] }))
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    await server.connect(transport)
    res.on('close', () => { void transport.close(); void server.close() })
    await transport.handleRequest(req, res, text ? JSON.parse(text) : undefined)
  }

  const route = async (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', base).pathname
    if (path === '/modern/mcp' && req.method === 'POST') {
      const message = JSON.parse(await readBody(req)) as { id: number; method: string; params?: { name?: string; arguments?: { text?: string }; requestState?: string; inputResponses?: { answer?: { action?: string; content?: { colour?: string } } } } }
      if (message.method === 'server/discover') return json(res, 200, { jsonrpc: '2.0', id: message.id, result: { resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: { listChanged: true } }, instructions: 'Use modern echo for text.', ttlMs: 60_000, cacheScope: 'private', _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'modern-fake', version: '1.0.0' } } } })
      if (message.method === 'subscriptions/listen') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
        modernListeners.add(res)
        res.on('close', () => modernListeners.delete(res))
        res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/subscriptions/acknowledged', params: { _meta: { 'io.modelcontextprotocol/subscriptionId': message.id }, notifications: { toolsListChanged: true } } })}\n\n`)
        return
      }
      if (message.method === 'tools/list') {
        fake.modernToolLists++
        return json(res, 200, { jsonrpc: '2.0', id: message.id, result: { resultType: 'complete', ttlMs: fake.modernTtlMs, cacheScope: 'private', tools: [{ name: 'echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } }, outputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }, { name: 'confirm', inputSchema: { type: 'object' } }, { name: 'break_stream', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } }] } })
      }
      if (message.method === 'tools/call') {
        if (message.params?.name === 'break_stream') { fake.brokenCalls++; res.destroy(); return }
        if (message.params?.name === 'confirm') {
          if (!message.params.inputResponses?.answer) return json(res, 200, { jsonrpc: '2.0', id: message.id, result: { resultType: 'input_required', requestState: 'opaque-approval-state', inputRequests: { answer: { method: 'elicitation/create', params: { message: 'Which colour?', requestedSchema: { type: 'object', properties: { colour: { type: 'string', enum: ['red', 'blue'] } }, required: ['colour'] } } } } } })
          if (message.params.requestState !== 'opaque-approval-state') return json(res, 200, { jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'The approval request state did not match.' } })
        }
        const answer = message.params?.name === 'confirm' ? `accept: ${message.params.inputResponses?.answer?.content?.colour}` : `echo: ${message.params?.arguments?.text}`
        return json(res, 200, { jsonrpc: '2.0', id: message.id, result: { resultType: 'complete', content: [{ type: 'text', text: answer }] } })
      }
      return json(res, 200, { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } })
    }
    if (path === '/mcp') return mcp(req, res)
    if (path === '/keyed/mcp') return keyedMcp(req, res)
    if (path === '/.well-known/oauth-protected-resource') {
      return json(res, 200, { resource: `${base}/mcp`, authorization_servers: [`${base}/as`], scopes_supported: ['read', 'write'] })
    }
    if (path === '/.well-known/oauth-authorization-server/as') {
      const metadata = {
        issuer: `${base}/as`,
        authorization_endpoint: `${base}/as/authorize`,
        token_endpoint: `${base}/as/token`,
        revocation_endpoint: `${base}/as/revoke`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        ...(fake.options.metadataDocument ? { client_id_metadata_document_supported: true } : {}),
      }
      return json(res, 200, fake.options.registration ? { ...metadata, registration_endpoint: `${base}/as/register` } : metadata)
    }
    if (path === '/as/register' && req.method === 'POST') {
      const registration = parsedRegistration.parse(JSON.parse(await readBody(req)))
      fake.registrations.push(registration)
      return json(res, 201, { client_id: `client-${fake.registrations.length}`, token_endpoint_auth_method: 'none' })
    }
    if (path === '/as/token' && req.method === 'POST') return token(res, new URLSearchParams(await readBody(req)))
    if (path === '/as/revoke' && req.method === 'POST') {
      fake.revoked.push(new URLSearchParams(await readBody(req)).get('token') ?? '')
      res.writeHead(200)
      res.end()
      return
    }
    res.writeHead(404)
    res.end()
  }

  const http: Server = createServer((req, res) => { void route(req, res) })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  // SAFETY: a listening TCP server's address is an AddressInfo.
  const { port } = http.address() as AddressInfo
  base = `http://127.0.0.1:${port}`
  return {
    ...fake,
    get brokenCalls() { return fake.brokenCalls },
    get modernToolLists() { return fake.modernToolLists },
    get modernTtlMs() { return fake.modernTtlMs },
    set modernTtlMs(value: number) { fake.modernTtlMs = value },
    base,
    mcpUrl: `${base}/mcp`,
    modernMcpUrl: `${base}/modern/mcp`,
    keyedMcpUrl: `${base}/keyed/mcp`,
    resourceMetadataUrl: `${base}/.well-known/oauth-protected-resource`,
    async close() {
      http.closeAllConnections()
      await new Promise<void>((resolve) => http.close(() => resolve()))
    },
  }
}
