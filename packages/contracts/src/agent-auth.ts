
import { z } from 'zod'
import { seatProviderSchema, type Seat, type SeatProvider } from './seats'

export const agentAuthMcpTargetSchema = z.object({
  kind: z.literal('mcp'),
  provider: seatProviderSchema,
  server: z.string().trim().min(1).max(256),
  cwd: z.string().min(1).max(4096),
}).strict()
export type AgentAuthMcpTarget = z.infer<typeof agentAuthMcpTargetSchema>

export const mcpStartupIssueSchema = z.object({
  target: agentAuthMcpTargetSchema,
  status: z.enum(['failed', 'needs-auth', 'disabled']),
})
export type McpStartupIssue = z.infer<typeof mcpStartupIssueSchema>

export const agentAuthTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('claude-design') }).strict(),
  agentAuthMcpTargetSchema,
])
export type AgentAuthTarget = z.infer<typeof agentAuthTargetSchema>

export const agentAuthStartResultSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('waiting'),
    flowId: z.string().min(1),
    url: z.string().min(1),
    input: z.enum(['code', 'redirect-url']),
  }),
  z.object({ state: z.literal('external'), url: z.string().min(1), message: z.string() }),
  z.object({ state: z.literal('signed-in'), message: z.string() }),
])
export type AgentAuthStartResult = z.infer<typeof agentAuthStartResultSchema>

export const agentAuthSubmitRequestSchema = z.object({
  flowId: z.string().min(1),
  value: z.string().trim().min(1).max(8192),
}).strict()
export type AgentAuthSubmitRequest = z.infer<typeof agentAuthSubmitRequestSchema>

export const agentAuthFlowRequestSchema = z.object({ flowId: z.string().min(1) }).strict()
export type AgentAuthFlowRequest = z.infer<typeof agentAuthFlowRequestSchema>

export interface AgentAuthFinishedEvent {
  seat: Seat
  flowId: string
  ok: boolean
  message: string
}

export const AGENT_AUTH_COMMANDS = [
  { command: '/login', description: 'Sign in to this agent on the host', providers: ['claude-code', 'codex', 'antigravity'] },
  { command: '/design-login', description: 'Sign in to Claude Design on the host', providers: ['claude-code'] },
  { command: '/mcp login', description: 'Sign in to an MCP server', argumentHint: '<server>', providers: ['claude-code', 'codex'] },
  { command: '/mcp logout', description: 'Sign out of an MCP server', argumentHint: '<server>', providers: ['claude-code', 'codex'] },
] as const satisfies ReadonlyArray<{ command: string; description: string; argumentHint?: string; providers: readonly SeatProvider[] }>

export type AgentAuthCommand =
  | { kind: 'login'; provider: SeatProvider }
  | { kind: 'design-login' }
  | { kind: 'mcp-login' | 'mcp-logout'; provider: SeatProvider; server: string | null }

export function parseAgentAuthCommand(text: string, provider: string | null | undefined): AgentAuthCommand | null {
  const parsedProvider = seatProviderSchema.safeParse(provider)
  if (!parsedProvider.success) return null
  const seatProvider = parsedProvider.data
  const words = text.trim().split(/\s+/)
  switch (words[0]) {
    case '/login':
      return words.length === 1 ? { kind: 'login', provider: seatProvider } : null
    case '/design-login':
      return words.length === 1 && seatProvider === 'claude-code' ? { kind: 'design-login' } : null
    case '/mcp': {
      if (seatProvider === 'antigravity') return null
      if (words[1] !== 'login' && words[1] !== 'logout') return null
      if (words.length > 3) return null
      return { kind: words[1] === 'login' ? 'mcp-login' : 'mcp-logout', provider: seatProvider, server: words[2] ?? null }
    }
    default:
      return null
  }
}
