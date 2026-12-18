import { randomUUID } from 'node:crypto'
import type { Integration } from '@solus/contracts/integration-types'
import type { RunMcpServer } from '@solus/contracts/service-runs'
import { currentPersonKey } from '../../connection-credentials/acting-scope'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { createLogger } from '../../logger'
import { IntegrationGateway } from '../../integrations/gateway'
import { upstreamToolToAgentTool } from '../../integrations/integration-tools'
import { publicFetch } from '../../integrations/public-fetch'
import type { AgentTool } from '../agents/tools/agent-tool'
import { RunFailure } from './run-failure'

const log = createLogger('ServiceRuns', 'run-mcp-servers.ts')

const LIST_TIMEOUT_MS = 30_000

function integrationOf({ name, url }: RunMcpServer): Integration {
  const at = new Date().toISOString()
  return {
    id: randomUUID(), organizationId: LOCAL_ORGANIZATION_ID, ownerKey: 'service', kind: 'mcp', slug: name, name, url, auth: { kind: 'none' }, disabledTools: [], createdAt: at, updatedAt: at,
  }
}

export class RunMcpServers {
  private readonly integrations: readonly Integration[]
  private readonly gateway: IntegrationGateway
  private isClosed = false

  constructor(servers: readonly RunMcpServer[]) {
    const fetches = new Map<string, ReturnType<typeof publicFetch>>()
    this.integrations = servers.map((server) => {
      const integration = integrationOf(server)
      fetches.set(integration.id, publicFetch(server.bearerToken ?? null))
      return integration
    })
    this.gateway = new IntegrationGateway(
      { get: (id) => this.integrations.find((integration) => integration.id === id) ?? null, list: () => [...this.integrations] },
      undefined,
      { fetchFor: (integration) => fetches.get(integration.id) },
    )
  }

  async tools(): Promise<AgentTool[]> {
    const listed = await Promise.all(this.integrations.map(async (integration) => {
      const upstreams = await this.toolsOf(integration)
      return upstreams.map((upstream) => upstreamToolToAgentTool(integration, upstream, {
        call: (...call) => this.isClosed ? Promise.resolve({ ok: false, text: 'The run that gave this tool has ended.' }) : this.gateway.call(...call),
      }))
    }))
    return listed.flat()
  }

  async close(): Promise<void> {
    this.isClosed = true
    await this.gateway.close()
  }

  private async toolsOf(integration: Integration) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`it did not answer in ${LIST_TIMEOUT_MS / 1_000} seconds`)), LIST_TIMEOUT_MS)
    })
    try {
      return await Promise.race([this.gateway.toolsFor(integration.id, currentPersonKey()), late])
    } catch (error) {
      log.warn('service_run_mcp_tools_failed', { server: integration.name, error: error instanceof Error ? error.message : String(error) })
      throw new RunFailure('tools_not_available', `The MCP server ${integration.name} gave no tools.`)
    } finally {
      clearTimeout(timer)
    }
  }
}
