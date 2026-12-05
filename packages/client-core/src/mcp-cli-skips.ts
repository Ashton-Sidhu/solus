import type { IntegrationCliSkip } from '@solus/contracts/integration-types'

export function cliSkipLines(skips: readonly IntegrationCliSkip[]): string[] {
  return skips.map((skip) => {
    if (skip.provider === 'claude-code') return 'Claude Code also has this server in its own settings.'
    const name = skip.serverName ? `“${skip.serverName}”` : 'this server'
    if (skip.scope === 'user') return `Codex also has ${name} in ~/.codex/config.toml.`
    if (skip.scope === 'project') return `Codex also has ${name} in the project’s .codex/config.toml.`
    return `Codex also has ${name} in its own settings.`
  })
}

export const CLI_SKIP_NOTE = 'Runs that Solus starts skip that copy, so the agent does not get each tool twice. Your terminal still loads it. To use that copy in Solus runs, remove this server here.'
