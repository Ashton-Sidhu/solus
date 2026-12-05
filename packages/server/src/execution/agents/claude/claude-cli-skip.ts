import type { Settings } from '@anthropic-ai/claude-agent-sdk'
import { comparableServerUrl, type AppliedCliSkip, type CliSkip, type RunCliSkip } from '../../../integrations/cli-skips'

type DeniedMcpServer = NonNullable<Settings['deniedMcpServers']>[number]

export interface ClaudeCliSkip {
  denied: DeniedMcpServer[]
  applied: AppliedCliSkip[]
}

export interface ClaudeRunSkip {
  denied: DeniedMcpServer[]
  report: () => void
}

export function claudeRunSkip(run: { bare?: unknown; cliSkip?: RunCliSkip }): ClaudeRunSkip {
  if (run.bare || !run.cliSkip) return { denied: [], report: () => {} }
  const { cliSkip } = run
  const { denied, applied } = claudeDeniedMcpServers(cliSkip.servers)
  return { denied, report: () => cliSkip.report('claude-code', applied) }
}

export function claudeDeniedMcpServers(servers: readonly CliSkip[]): ClaudeCliSkip {
  const denied: DeniedMcpServer[] = []
  const applied: AppliedCliSkip[] = []
  for (const { integrationId, address } of servers) {
    if (address.kind === 'command') {
      denied.push({ serverCommand: [address.command, ...address.args] })
    } else {
      const url = comparableServerUrl(address.url)
      if (!url || url.includes('*')) continue
      denied.push({ serverUrl: url })
      if (!url.endsWith('/')) denied.push({ serverUrl: `${url}/` })
    }
    applied.push({ integrationId })
  }
  return { denied, applied }
}
