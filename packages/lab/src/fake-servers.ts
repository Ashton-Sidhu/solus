import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'

export interface FakeServers {
  mcpUrl: string
  accepted: Set<string>
  mcpAuthorizations: Array<string | undefined>
  close(): Promise<void>
}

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
  let base = ''
  const accepted = new Set<string>()
  const mcpAuthorizations: Array<string | undefined> = []

  const mcp = async (req: IncomingMessage, res: ServerResponse) => {
    const authorization = req.headers.authorization
    mcpAuthorizations.push(authorization)
    if (!authorization || !accepted.has(authorization)) {
      res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` })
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
    if (path === '/mcp') return mcp(req, res)
    if (path === '/.well-known/oauth-protected-resource') {
      return json(res, 200, { resource: `${base}/mcp`, authorization_servers: [`${base}/as`], scopes_supported: ['read', 'write'] })
    }
    if (path === '/.well-known/oauth-authorization-server/as') {
      return json(res, 200, {
        issuer: `${base}/as`,
        authorization_endpoint: `${base}/as/authorize`,
        token_endpoint: `${base}/as/token`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        registration_endpoint: `${base}/as/register`,
      })
    }
    res.writeHead(404)
    res.end()
  }

  const http: Server = createServer((req, res) => { void route(req, res) })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const { port } = http.address() as AddressInfo
  base = `http://127.0.0.1:${port}`
  return {
    accepted,
    mcpAuthorizations,
    mcpUrl: `${base}/mcp`,
    async close() {
      http.closeAllConnections()
      await new Promise<void>((resolve) => http.close(() => resolve()))
    },
  }
}
