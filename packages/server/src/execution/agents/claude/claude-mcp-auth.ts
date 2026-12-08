import type { McpServerStatus, Query } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { resolveHomePath } from '../../../platform/paths'
import { solusPluginsDir } from '../plugins'
import { claudeLaunch, resolveClaudeExecutable, type ClaudeSeat } from './claude-agent'

interface McpAuthControls {
  mcpAuthenticate(serverName: string): Promise<unknown>
  mcpSubmitOAuthCallbackUrl(serverName: string, callbackUrl: string): Promise<unknown>
  mcpClearAuth(serverName: string): Promise<unknown>
}

function hasMcpAuthControls(candidate: Query): candidate is Query & McpAuthControls {
  return 'mcpAuthenticate' in candidate && typeof candidate.mcpAuthenticate === 'function'
    && 'mcpSubmitOAuthCallbackUrl' in candidate && typeof candidate.mcpSubmitOAuthCallbackUrl === 'function'
    && 'mcpClearAuth' in candidate && typeof candidate.mcpClearAuth === 'function'
}

const mcpAuthenticateResponseSchema = z.object({
  authUrl: z.string().optional(),
  requiresUserAction: z.boolean(),
  callbackExpected: z.boolean(),
})
export type McpAuthenticateResponse = z.infer<typeof mcpAuthenticateResponseSchema>

export interface ClaudeMcpAuthSession {
  status(server: string): Promise<McpServerStatus | null>
  authenticate(server: string): Promise<McpAuthenticateResponse>
  submitCallbackUrl(server: string, callbackUrl: string): Promise<void>
  clearAuth(server: string): Promise<void>
  close(): Promise<void>
}

export async function openTurnlessClaude(opts: { cwd: string; seat?: ClaudeSeat }): Promise<{ session: Query; close(): Promise<void> }> {
  const abortController = new AbortController()
  async function* emptyInput(): AsyncGenerator<never> {
    await new Promise<void>((resolve) =>
      abortController.signal.addEventListener('abort', () => resolve(), { once: true }))
    yield* []
  }
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const session = query({
    prompt: emptyInput(),
    options: {
      cwd: resolveHomePath(opts.cwd),
      abortController,
      settingSources: ['user', 'project'],
      pathToClaudeCodeExecutable: await resolveClaudeExecutable(),
      plugins: [{ type: 'local', path: solusPluginsDir() }],
      extraArgs: { 'no-session-persistence': null },
      ...claudeLaunch(opts.seat),
    },
  })
  const drain = (async () => { try { for await (const _ of session) {  } } catch {  } })()
  return {
    session,
    close: async () => {
      abortController.abort()
      await drain
    },
  }
}

export async function openClaudeMcpAuthSession(opts: { cwd: string; seat: ClaudeSeat }): Promise<ClaudeMcpAuthSession> {
  const { session, close } = await openTurnlessClaude(opts)
  if (!hasMcpAuthControls(session)) {
    await close()
    throw new Error('This Claude Code version cannot sign in to MCP servers from Solus. Update Claude Code and try again.')
  }
  return {
    async status(server) {
      return (await session.mcpServerStatus()).find((each) => each.name === server) ?? null
    },
    async authenticate(server) {
      return mcpAuthenticateResponseSchema.parse(await session.mcpAuthenticate(server))
    },
    async submitCallbackUrl(server, callbackUrl) {
      await session.mcpSubmitOAuthCallbackUrl(server, callbackUrl)
    },
    async clearAuth(server) {
      await session.mcpClearAuth(server)
    },
    close,
  }
}
