import type { z } from 'zod'
import type { AcpAgent, AcpAgentLaunch } from './acp-agent'
import { AcpRequestError, type AcpRequestLimits } from './acp-connection'
import { ACP_PROTOCOL_VERSION, initializeResultSchema, type AcpInitializeResult } from './acp-protocol'
import type { LiveSession } from './acp-session-state'
import { AcpTerminalState } from './acp-terminal-state'

type JsonValue = z.core.util.JSONType

export async function initializeAgent(agent: AcpAgent, live: LiveSession, launch: AcpAgentLaunch, limits: AcpRequestLimits = {}): Promise<{ raw: JsonValue | undefined; parsed: AcpInitializeResult }> {
  const info = { name: 'solus', title: 'Solus', version: '1.0.0' }
  const legacy = {
    clientCapabilities: { fs: { readTextFile: true, writeTextFile: false }, terminal: false, elicitation: { form: {} } },
    clientInfo: info,
  }
  const raw = await live.connection.request('initialize', {
    protocolVersion: ACP_PROTOCOL_VERSION, info, capabilities: { elicitation: { form: {} } }, ...legacy,
  }, limits).catch(error => {
    if (!(error instanceof AcpRequestError) || error.code !== -32602) throw error
    return live.connection.request('initialize', { protocolVersion: 1, ...legacy }, limits)
  })
  const parsed = initializeResultSchema.parse(raw)
  if (parsed.protocolVersion === 2) {
    if (!parsed.info || !parsed.capabilities?.session) throw new Error('The ACP agent did not advertise v2 sessions.')
    parsed.agentInfo = parsed.info
    parsed.agentCapabilities = { sessionCapabilities: { resume: {} }, mcpCapabilities: { http: !!parsed.capabilities.session.mcp?.http } }
    live.terminals = new AcpTerminalState()
  }
  const refusal = agent.refusesRuntime?.(parsed)
  if (refusal) throw new Error(refusal)
  live.steersWithPrompt = agent.steersWithPrompt(parsed)
  live.promptCapabilities = parsed.agentCapabilities?.promptCapabilities
  if (launch.authMethod && parsed.authMethods?.some((method) => method.id === launch.authMethod)) {
    await live.connection.request(live.terminals ? 'auth/login' : 'authenticate', { methodId: launch.authMethod }, limits)
  }
  return { raw, parsed }
}
