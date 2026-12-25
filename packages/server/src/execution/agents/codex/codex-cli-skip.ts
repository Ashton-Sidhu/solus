import { z } from 'zod'
import { sameServerAddress, type AppliedCliSkip, type CliSkip, type McpServerAddress, type RunCliSkip } from '../../../integrations/cli-skips'
import { codexMcpServerSchema } from '../../../integrations/found/codex-servers'
import { createLogger } from '../../../logger'
import { resolveHomePath } from '../../../platform/paths'
import type { CodexAppServerClient } from './codex-agent'
import type { ConfigReadResponse } from './generated/v2/ConfigReadResponse'

const log = createLogger('CodexCliSkip', 'codex-cli-skip.ts')

const codexAddressSchema = codexMcpServerSchema.pick({ command: true, args: true, url: true, enabled: true })
const codexMcpServersSchema = z.record(z.string(), codexAddressSchema)

export interface CodexCliSkip {
  config: Record<string, false>
  applied: AppliedCliSkip[]
}

export function codexSkipConfig(read: Pick<ConfigReadResponse, 'config' | 'origins'>, servers: readonly CliSkip[]): CodexCliSkip {
  const config: Record<string, false> = {}
  const applied: AppliedCliSkip[] = []
  const configured = codexMcpServersSchema.safeParse(read.config.mcp_servers)
  if (!configured.success) return { config, applied }
  for (const [name, entry] of Object.entries(configured.data)) {
    if (entry.enabled === false) continue
    const address = addressOf(entry)
    const server = address && servers.find((skip) => sameServerAddress(skip.address, address))
    if (!server) continue
    config[`mcp_servers.${name}.enabled`] = false
    const layer = (read.origins[`mcp_servers.${name}.command`] ?? read.origins[`mcp_servers.${name}.url`])?.name.type
    const skip: AppliedCliSkip = { integrationId: server.integrationId, serverName: name }
    if (layer === 'user' || layer === 'project') skip.scope = layer
    applied.push(skip)
  }
  return { config, applied }
}

async function withoutOwnServers(client: Pick<CodexAppServerClient, 'request'>, cwd: string): Promise<Record<string, false>> {
  const config: CodexCliSkip['config'] = {}
  config['features.apps'] = false
  config['features.plugins'] = false
  const read = await client.request('config/read', { cwd: resolveHomePath(cwd) })
  for (const name of Object.keys(codexMcpServersSchema.parse(read.config.mcp_servers ?? {}))) config[`mcp_servers.${name}.enabled`] = false
  return config
}

export async function readCodexSkipConfig(client: Pick<CodexAppServerClient, 'request'>, cwd: string, run: { bare?: unknown; cliSkip?: RunCliSkip }): Promise<Record<string, false>> {
  const { cliSkip } = run
  if (run.bare || !cliSkip) return {}
  if (cliSkip.all) return withoutOwnServers(client, cwd)
  if (!cliSkip.servers.length) {
    cliSkip.report('codex', [])
    return {}
  }
  try {
    const { config, applied } = codexSkipConfig(await client.request('config/read', { cwd: resolveHomePath(cwd) }), cliSkip.servers)
    cliSkip.report('codex', applied)
    return config
  } catch (error) {
    log.warn('codex_cli_skip_read_failed', { error: error instanceof Error ? error.message : String(error) })
    return {}
  }
}

function addressOf(entry: z.infer<typeof codexAddressSchema>): McpServerAddress | null {
  if (entry.url) return { kind: 'url', url: entry.url }
  if (entry.command) return { kind: 'command', command: entry.command, args: entry.args ?? [] }
  return null
}
