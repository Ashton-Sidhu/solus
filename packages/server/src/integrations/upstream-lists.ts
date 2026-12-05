import { z } from 'zod'
import type { Client } from '@modelcontextprotocol/client'
import { MAX_MCP_PROMPTS_PER_SERVER } from '@solus/contracts/integrations/prompts'
import { CALL_TIMEOUT_MS } from './call-progress'
import type { ServerFacts, UpstreamPrompt, UpstreamTool } from './upstream-session'


const TTL = z.number().optional().catch(undefined)

function expiryWith(expiresAt: number | null, ttlMs: unknown, now: number): number | null {
  const ttl = TTL.parse(ttlMs)
  if (ttl === undefined) return expiresAt
  const pageExpiry = now + Math.max(0, ttl)
  return expiresAt === null ? pageExpiry : Math.min(expiresAt, pageExpiry)
}

export async function listUpstreamTools(client: Client, now: number): Promise<{ tools: UpstreamTool[]; expiresAt: number | null }> {
  const tools: UpstreamTool[] = []
  let expiresAt: number | null = null
  let cursor: string | undefined
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined)
    expiresAt = expiryWith(expiresAt, page.ttlMs, now)
    for (const tool of page.tools) {
      tools.push({ name: tool.name, title: tool.title, description: tool.description, inputSchema: tool.inputSchema, outputSchema: tool.outputSchema, annotations: tool.annotations, _meta: tool._meta })
    }
    cursor = page.nextCursor
  } while (cursor)
  return { tools, expiresAt }
}

export async function listUpstreamPrompts(client: Client, now: number): Promise<{ prompts: UpstreamPrompt[]; expiresAt: number | null }> {
  const prompts: UpstreamPrompt[] = []
  let expiresAt: number | null = null
  let cursor: string | undefined
  do {
    const page = await client.listPrompts(cursor ? { cursor } : undefined, { cacheMode: 'refresh', timeout: CALL_TIMEOUT_MS })
    expiresAt = expiryWith(expiresAt, page.ttlMs, now)
    for (const prompt of page.prompts) prompts.push({ name: prompt.name, title: prompt.title, description: prompt.description, arguments: prompt.arguments })
    cursor = prompts.length < MAX_MCP_PROMPTS_PER_SERVER ? page.nextCursor : undefined
  } while (cursor)
  prompts.splice(MAX_MCP_PROMPTS_PER_SERVER)
  return { prompts, expiresAt }
}

export function serverCapabilitiesOf(client: Client): ServerFacts['capabilities'] {
  const capabilities = client.getServerCapabilities()
  return {
    prompts: !!capabilities?.prompts,
    resources: !!capabilities?.resources,
    resourceSubscribe: !!capabilities?.resources?.subscribe,
    tasks: !!capabilities?.extensions?.['io.modelcontextprotocol/tasks'],
  }
}
