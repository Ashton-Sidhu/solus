import { z } from 'zod'
import type { AgentTool } from '../tools/agent-tool'
import type { RunToolAccess } from '../tools/agent-tool-endpoint'

export const SOLUS_MCP_SERVER = 'solus'
export const SOLUS_DIRECT_MCP_SERVER = 'solus-direct'
const SOLUS_MCP_SERVERS: ReadonlySet<string> = new Set([SOLUS_MCP_SERVER, SOLUS_DIRECT_MCP_SERVER])

export function isSolusMcpServer(name: string | undefined): boolean {
  return !!name && SOLUS_MCP_SERVERS.has(name)
}

const SOLUS_TOOL_TIMEOUT_SEC = 65 * 60

export function codexSolusServers(access: RunToolAccess, tools: AgentTool[], toolsDigest = '') {
  const url = toolsDigest ? `${access.url}${access.url.includes('?') ? '&' : '?'}tools=${toolsDigest}` : access.url
  const server = { url, http_headers: { Authorization: access.authorization }, tool_timeout_sec: SOLUS_TOOL_TIMEOUT_SEC, default_tools_approval_mode: 'approve' }
  const direct = tools.filter((tool) => tool.alwaysLoad).map((tool) => tool.name)
  if (direct.length === 0) return { [`mcp_servers.${SOLUS_MCP_SERVER}`]: server }
  return {
    [`mcp_servers.${SOLUS_MCP_SERVER}`]: { ...server, disabled_tools: direct },
    [`mcp_servers.${SOLUS_DIRECT_MCP_SERVER}`]: { ...server, enabled_tools: direct, omit_tools_from: ['deferred'] },
  }
}

const startedSolusCallSchema = z.object({
  item: z.object({
    type: z.literal('mcpToolCall'),
    id: z.string(),
    server: z.string().refine(isSolusMcpServer),
    tool: z.string(),
    arguments: z.json().optional(),
  }),
})

interface StartedCall {
  itemId: string
  tool: string
  argumentsJson: string
}

const ITEM_WAIT_MS = 2000

export class SolusCallItems {
  private started: StartedCall[] = []
  private waiters: Array<() => void> = []

  noteStarted(notification: z.input<typeof startedSolusCallSchema>): void {
    const started = startedSolusCallSchema.safeParse(notification)
    if (!started.success) return
    const { id, tool, arguments: args } = started.data.item
    this.started.push({ itemId: id, tool, argumentsJson: JSON.stringify(args ?? {}) })
    for (const wake of this.waiters.splice(0)) wake()
  }

  async claim(tool: string, argumentsJson: string): Promise<string | undefined> {
    const deadline = Date.now() + ITEM_WAIT_MS
    for (;;) {
      const itemId = this.take(tool, argumentsJson)
      if (itemId || Date.now() >= deadline) return itemId
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, deadline - Date.now())
        this.waiters.push(() => { clearTimeout(timer); resolve() })
      })
    }
  }

  private take(tool: string, argumentsJson: string): string | undefined {
    const index = this.started.findIndex((call) => call.tool === tool && call.argumentsJson === argumentsJson)
    const chosen = index >= 0 ? index : this.started.findIndex((call) => call.tool === tool)
    if (chosen < 0) return undefined
    return this.started.splice(chosen, 1)[0]!.itemId
  }
}
