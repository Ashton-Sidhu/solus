import type { IntegrationCliSkip } from '@solus/contracts/integration-types'

/**
 * The words for the CLI copies of one MCP server that the person's runs left
 * out (docs/plans/mcp-first-class.md §8.5), the same on desktop, web, and
 * mobile. One line for each copy. Claude Code does not say which copy it had,
 * so its line names the address; Codex names the copy and its config file.
 */
export function cliSkipLines(skips: readonly IntegrationCliSkip[]): string[] {
  return skips.map((skip) => {
    if (skip.provider === 'claude-code') return 'Claude Code also has this server in its own settings.'
    const name = skip.serverName ? `“${skip.serverName}”` : 'this server'
    if (skip.scope === 'user') return `Codex also has ${name} in ~/.codex/config.toml.`
    if (skip.scope === 'project') return `Codex also has ${name} in the project’s .codex/config.toml.`
    return `Codex also has ${name} in its own settings.`
  })
}

/** Under the lines: where the skip applies, and how to give the copy back. */
export const CLI_SKIP_NOTE = 'Runs that Solus starts skip that copy, so the agent does not get each tool twice. Your terminal still loads it. To use that copy in Solus runs, remove this server here.'
