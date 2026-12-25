import type { RunOutputJsonSchema } from '@solus/contracts/run-output-schema'
import type { RunInput } from '@solus/contracts/service-runs'
import type { Actor } from '../../admission/actor'
import { createLogger } from '../../logger'
import type { AgentTool } from '../agents/tools/agent-tool'
import { RunMcpServers } from './run-mcp-servers'
import type { PromptOrigin } from './service-turns'

const log = createLogger('ServiceRuns', 'run-resources.ts')

export interface RunResourcesOfTurn {
  environment: Readonly<Record<string, string>>
  tools: readonly AgentTool[]
  outputSchema?: RunOutputJsonSchema
}

interface ResourceTurn extends PromptOrigin {
  exchangeIds?: readonly string[]
}

export type RunCredentials = Pick<RunInput, 'env' | 'mcpServers' | 'geminiApiKey'>

interface HeldResources {
  gemini?: { actor: Actor; apiKey: string }
  env: RunInput['env']
  servers: RunMcpServers | null
  tools: readonly AgentTool[]
  outputSchema: RunOutputJsonSchema | null
}

export class RunResources {
  private readonly held = new Map<string, HeldResources>()
  private readonly processRuns = new Map<string, string>()

  hold(runId: string, actor: Actor, { env, mcpServers, geminiApiKey }: RunCredentials, outputSchema: RunInput['outputSchema']): void {
    if (Object.keys(env).length === 0 && mcpServers.length === 0 && !outputSchema && !geminiApiKey) return
    this.held.set(runId, {
      env, servers: mcpServers.length > 0 ? new RunMcpServers(mcpServers) : null, tools: [], outputSchema,
      gemini: geminiApiKey ? { actor, apiKey: geminiApiKey } : undefined,
    })
  }

  geminiKeyFor(actor: Actor, exchangeIds: readonly string[]): string | undefined {
    for (const id of exchangeIds) {
      const gemini = this.held.get(id)?.gemini
      if (gemini?.actor === actor) return gemini.apiKey
    }
    return undefined
  }

  async open(runId: string, sessionId: string): Promise<void> {
    const held = this.held.get(runId)
    if (!held) return
    held.tools = await held.servers?.tools() ?? []
    log.info('service_run_resources_opened', { runId, sessionId, tools: held.tools.length })
  }

  release(runId: string): void {
    const held = this.held.get(runId)
    if (!held) return
    this.held.delete(runId)
    void held.servers?.close()
  }

  ofTurn(turn: ResourceTurn): RunResourcesOfTurn | null {
    const held = this.held.get(this.runOf(turn) ?? '')
    if (!held) return null
    const resources: RunResourcesOfTurn = {
      environment: held.env,
      tools: held.tools,
    }
    if (held.outputSchema) resources.outputSchema = held.outputSchema
    return resources
  }

  launched(turn: ResourceTurn): void {
    const runId = this.runOf(turn)
    if (runId) this.processRuns.set(turn.sessionId, runId)
    else this.processRuns.delete(turn.sessionId)
  }

  continuesRun(turn: ResourceTurn): boolean {
    const own = this.runOf(turn)
    return !!own && this.processRuns.get(turn.sessionId) === own
  }

  mayJoin(turn: ResourceTurn, isTurnActive: boolean): boolean {
    const own = this.runOf(turn)
    const active = this.processRuns.get(turn.sessionId)
    if (own && own === active) return true
    const current = active ? this.held.get(active) : undefined
    if (current?.gemini) {
      const incoming = own ? this.held.get(own) : undefined
      return isTurnActive && !current.servers && !incoming?.servers && incoming?.gemini?.apiKey === current.gemini.apiKey
    }
    return !own && (!active || (isTurnActive && turn.options.sender?.kind !== 'service'))
  }

  private runOf({ exchangeIds }: ResourceTurn): string | undefined {
    return exchangeIds?.find((exchangeId) => this.held.has(exchangeId))
  }
}
