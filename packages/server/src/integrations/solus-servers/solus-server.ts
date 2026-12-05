import { z } from 'zod'
import { ToolSchema } from '@modelcontextprotocol/core'

import { Server } from '@modelcontextprotocol/server'
import { type CallToolRequest, type CallToolResult, type Tool } from '@modelcontextprotocol/server'
import type { CatalogCategoryId } from '@solus/contracts/integration-types'
import type { OAuthSignInOptions } from '@solus/contracts/integrations/oauth-protocol'
import type { FirstPartyClientId } from '@solus/contracts/first-party-clients'


export interface SolusToolContext {
  fetch(url: string, init?: SolusFetchInit): Promise<Response>
  signal: AbortSignal
}

export interface SolusFetchInit {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: string
  contentType?: string
}

const vendorAnswerSchema = z.json()
export type VendorAnswer = z.infer<typeof vendorAnswerSchema>

type ToolArguments = CallToolRequest['params']['arguments']

interface SolusToolSpec<Input extends z.ZodObject> {
  name: string
  title?: string
  description: string
  input: Input
  readOnly: boolean
  destructive: boolean
  run(input: z.output<Input>, context: SolusToolContext): Promise<VendorAnswer>
}

export interface SolusServerTool {
  name: string
  title?: string
  description: string
  inputSchema: z.ZodObject
  readOnly: boolean
  destructive: boolean
  call(input: ToolArguments, context: SolusToolContext): Promise<VendorAnswer>
}

export function solusTool<Input extends z.ZodObject>(spec: SolusToolSpec<Input>): SolusServerTool {
  const { input, run, ...listed } = spec
  return {
    ...listed,
    inputSchema: input,
    async call(raw, context) {
      const parsed = input.safeParse(raw)
      if (!parsed.success) throw new Error(`Invalid input: ${z.prettifyError(parsed.error)}`)
      return run(parsed.data, context)
    },
  }
}

export interface SolusServerDefinition {
  id: string
  name: string
  description: string
  domain: string
  icon: string
  categories: CatalogCategoryId[]
  hosts: string[]
  auth: {
    discover: string
    sign: OAuthSignInOptions
    sendsResource: boolean
    firstParty?: FirstPartyClientId
  }
  identify(context: SolusToolContext): Promise<string | null>
  tools: SolusServerTool[]
}

const RESULT_MAX_CHARS = 60_000
const RESPONSE_MAX_BYTES = 5 * 1024 * 1024

export class SolusServerAuthError extends Error {
  constructor(readonly status: number) {
    super(`The service refused the sign-in (HTTP ${status}). Sign in again.`)
    this.name = 'SolusServerAuthError'
  }
}

function hostAllowed(hostname: string, hosts: readonly string[]): boolean {
  return hosts.some((host) => host.startsWith('*.') ? hostname.endsWith(host.slice(1)) : hostname === host)
}

export interface SolusSessionDeps {
  authorization(): Promise<string | null>
  onRefused(error: SolusServerAuthError): void
  fetch?: typeof fetch
}

export function boundFetch(definition: Pick<SolusServerDefinition, 'hosts'>, deps: SolusSessionDeps, signal: AbortSignal): SolusToolContext['fetch'] {
  return async (target, init = {}) => {
    if (!URL.canParse(target)) throw new Error(`Not a URL: ${target}`)
    const url = new URL(target)
    if (url.protocol !== 'https:' || !hostAllowed(url.hostname, definition.hosts)) {
      throw new Error(`This server may not reach ${url.host}.`)
    }
    const authorization = await deps.authorization()
    if (!authorization) throw new SolusServerAuthError(401)
    const response = await (deps.fetch ?? fetch)(url, {
      method: init.method ?? 'GET',
      body: init.body,
      headers: requestHeaders(authorization, init),
      redirect: 'error',
      signal,
    })
    if (response.status === 401) {
      await response.body?.cancel().catch(() => undefined)
      const error = new SolusServerAuthError(response.status)
      deps.onRefused(error)
      throw error
    }
    if (Number(response.headers.get('content-length') ?? 0) > RESPONSE_MAX_BYTES) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error('The service answered with more than Solus reads in one call.')
    }
    return response
  }
}

function requestHeaders(authorization: string, init: SolusFetchInit): Headers {
  const headers = new Headers({ accept: 'application/json', authorization })
  if (init.body !== undefined) headers.set('content-type', init.contentType ?? 'application/json')
  return headers
}


export function listedTool(tool: Omit<SolusServerTool, 'call'>): Tool {
  const schema = z.toJSONSchema(tool.inputSchema, { target: 'draft-7', io: 'input' })
  const listed = {
    name: tool.name,
    description: tool.description,
    inputSchema: { ...schema, type: 'object' as const },
    annotations: { readOnlyHint: tool.readOnly, destructiveHint: tool.destructive },
  }
  return ToolSchema.parse(tool.title ? { ...listed, title: tool.title } : listed)
}

export function resultText(value: VendorAnswer): string {
  const text = JSON.stringify(value, null, 1)
  return text.length > RESULT_MAX_CHARS ? `${text.slice(0, RESULT_MAX_CHARS)}\n… (cut at ${RESULT_MAX_CHARS} characters; ask for less)` : text
}

export function solusMcpServer(definition: SolusServerDefinition, deps: SolusSessionDeps): Server {
  const server = new Server({ name: `solus-${definition.id}`, version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler('tools/list', () => ({ tools: definition.tools.map(listedTool) }))
  server.setRequestHandler('tools/call', async (request, extra): Promise<CallToolResult> => {
    const tool = definition.tools.find((candidate) => candidate.name === request.params.name)
    if (!tool) return { isError: true, content: [{ type: 'text', text: `${definition.name} has no tool named ${request.params.name}.` }] }
    try {
      const value = await tool.call(request.params.arguments, { fetch: boundFetch(definition, deps, extra.mcpReq.signal), signal: extra.mcpReq.signal })
      return { content: [{ type: 'text', text: resultText(value) }] }
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
    }
  })
  return server
}

const vendorErrorSchema = z.object({ error: z.object({ message: z.string() }) })


function vendorAnswerOf(text: string): ReturnType<typeof vendorAnswerSchema.safeParse> {
  try {
    return vendorAnswerSchema.safeParse(text ? JSON.parse(text) : null)
  } catch {
    return vendorAnswerSchema.safeParse(undefined)
  }
}

export async function vendorJson(response: Response): Promise<VendorAnswer> {
  const text = await response.text()
  if (text.length > RESPONSE_MAX_BYTES) throw new Error('The service answered with more than Solus reads in one call.')
  const parsed = vendorAnswerOf(text)
  if (!response.ok) {
    const message = vendorErrorSchema.safeParse(parsed.data)
    throw new Error(message.success ? message.data.error.message : `The service answered HTTP ${response.status}.`)
  }
  if (!parsed.success) throw new Error('The service answered with something other than JSON.')
  return parsed.data
}

export async function vendorText(response: Response): Promise<string> {
  if (!response.ok) {
    await vendorJson(response)
    throw new Error(`The service answered HTTP ${response.status}.`)
  }
  const text = await response.text()
  return text.length > RESULT_MAX_CHARS ? `${text.slice(0, RESULT_MAX_CHARS)}\n… (cut at ${RESULT_MAX_CHARS} characters)` : text
}
