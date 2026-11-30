import { Blocks as McpIcon } from '@lucide/svelte'
import { isOnInScope, mcpServersInScope } from '@solus/client-core/mcp-scope'
import { isChat } from '@solus/contracts/chat'
import type { IntegrationPlace } from '@solus/contracts/integration-types'
import type { RunConfig } from '@solus/contracts/types'
import type { Command } from '../../command-palette/lib/commands'
import { mcpStore } from '../../../contexts/mcp'
import { codebaseOf, projectRoot, runHost } from '../../../contexts/workspace/run-location'
import { switchInScope } from './mcp-place-actions'

/**
 * Palette entries that turn an MCP server on or off in the place of the active
 * session only (docs/plans/project-mcp-servers.md): its codebase when it has
 * one (decision 9), else its project. Shared by desktop and web. A chat has no
 * place. The palette is built at once, so the first build asks the host for
 * the place and a later one lists its servers.
 */
export function mcpPlaceCommands(shell: { activeSession: { run: Pick<RunConfig, 'location'> } | null | undefined; fallbackServerId: string }): Command[] {
  const run = shell.activeSession?.run
  if (!run) return []
  const codebaseId = codebaseOf(run)
  const path = projectRoot(run)
  if (!codebaseId && (!path || isChat(path))) return []
  const place: IntegrationPlace = codebaseId ? { codebaseId } : { projectPath: path! }
  const serverId = runHost(run) ?? shell.fallbackServerId
  const scope = mcpStore.places.scopeOf(serverId, place)
  if (!scope) {
    void mcpStore.places.ensure(serverId, place)
    return []
  }
  const servers = mcpServersInScope(mcpStore.integrations.states.get(serverId)?.integrations ?? [], scope)
  if (servers.length === 0) return []
  const here = scope.kind === 'codebase' ? 'this codebase' : 'this project'
  return [{
    id: 'mcp-place-switch',
    label: `Turn an MCP server on or off in ${scope.name}…`,
    group: 'General',
    icon: McpIcon,
    keywords: ['mcp', 'server', scope.kind, 'enable', 'disable', 'turn on', 'turn off', 'tools'],
    searchChildren: true,
    children: servers.map((integration) => {
      const isOn = isOnInScope(integration, scope)
      return {
        id: `mcp-place-switch:${serverId}:${integration.id}`,
        label: `Turn ${isOn ? 'off' : 'on'} ${integration.name} in ${here}`,
        detail: scope.name,
        group: 'MCP servers',
        icon: McpIcon,
        keywords: ['mcp', integration.name, integration.slug, scope.name],
        run: () => { void switchInScope(serverId, integration, scope, !isOn) },
      }
    }),
  }]
}
