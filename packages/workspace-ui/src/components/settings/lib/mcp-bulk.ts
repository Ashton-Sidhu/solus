import type { McpStartupIssue } from '@solus/contracts/agent-auth'
import type { CatalogEntry, Integration } from '@solus/contracts/integration-types'
import { commandLineText } from '@solus/contracts/integrations/command-server'
import { isOnInScope, mcpPlaceOf, type McpScope } from '@solus/client-core/mcp-scope'
import { hosts } from '../../../contexts'
import { mcpStore } from '../../../contexts/mcp'
import { startupServers } from '../../../contexts/mcp/startup.svelte'
import { isAtlassianRovoAddress } from '../atlassian-cli/lib/cli-setup-steps'
import { IntegrationLabels } from './integration-labels'
import type { McpCatalog } from './mcp-catalog.svelte'

export const bulkActions = ['Enable', 'Disable', 'Start', 'Stop', 'Remove', 'Add'] as const
export type BulkAction = typeof bulkActions[number]

export interface BulkRow {
  id: string
  name: string
  detail: string
  version?: string
  actions: Partial<Record<BulkAction, () => Promise<void>>>
}

export function startupRows(serverId: string, issues: McpStartupIssue[]): BulkRow[] {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const { target } of issues) {
    const key = `${target.provider}/${target.server}`
    if (seen.has(key)) duplicates.add(key)
    seen.add(key)
  }
  return issues.map(issue => ({
    id: JSON.stringify(issue.target),
    name: issue.target.server,
    detail: (issue.target.provider === 'codex' ? 'Codex' : 'Claude Code') +
      (duplicates.has(`${issue.target.provider}/${issue.target.server}`) ? ` · ${issue.target.cwd}` : ''),
    actions: { [issue.status === 'disabled' ? 'Enable' : 'Disable']: () => startupServers.toggle(serverId, issue) },
  }))
}

export function catalogRows(catalog: McpCatalog, installed: ReadonlyMap<string, Integration>, hasCli: boolean, scope: McpScope | null): BulkRow[] {
  return catalog.entries.filter(entry => !installed.has(entry.url) && !(hasCli && isAtlassianRovoAddress(entry.url)))
    .map(entry => ({
      id: entry.id, name: entry.name, detail: entry.url,
      actions: { Add: () => install(catalog, entry, scope) },
    }))
}

async function install(catalog: McpCatalog, entry: CatalogEntry, scope: McpScope | null) {
  if (await catalog.install(entry.name, entry.url, undefined, scope ? mcpPlaceOf(scope) : undefined)) return
  const result = catalog.installs.get(entry.url)
  throw new Error(result?.kind === 'failed' ? result.message : 'This server is already being added.')
}

export async function setAllTools(serverId: string, integration: Integration, enabled: boolean) {
  const store = mcpStore.integrations
  const id = integration.id
  let disabledTools: string[] = []
  if (!enabled) {
    if (!store.states.get(serverId)?.tools.has(id)) await store.loadTools(serverId, id)
    const state = store.states.get(serverId)
    const tools = state?.tools.get(id)
    if (!tools?.length) throw new Error(state?.toolErrors.get(id) || 'No tools are available. Connect or start this server first.')
    disabledTools = tools.map(tool => tool.name)
  }
  return store.update(serverId, { id, disabledTools })
}

async function write(serverId: string, operation: Promise<unknown>) {
  if (await operation) return
  const error = mcpStore.integrations.states.get(serverId)?.writeError
  mcpStore.integrations.clearWriteError(serverId)
  throw new Error(error || 'Could not save the change. Try again.')
}

export function installedRowsForBatch(serverId: string, integrations: Integration[], scope: McpScope | null): BulkRow[] {
  const state = mcpStore.integrations.states.get(serverId)
  const me = hosts.get(serverId)?.me
  if (!state || !me) return []
  const admin = me.may('host.admin')
  return integrations.map(integration => {
    const { id, name, launch, url, role, updatedAt } = integration
    const actions: BulkRow['actions'] = {}
    const connection = state.connections.get(id)
    const status = state.processes.statusOf(integration, connection, admin)
    for (const { kind, isEnabled } of status?.actions ?? []) {
      if (!isEnabled || (kind !== 'start' && kind !== 'start-again' && kind !== 'stop')) continue
      actions[kind === 'stop' ? 'Stop' : 'Start'] = async () => {
        if (!await state.processes.run(id, kind)) throw new Error(state.processes.errorOf(id) || 'Could not change the process.')
      }
    }
    if (me.may('edit', { kind: 'integration', id, role })) {
      actions.Remove = () => write(serverId, mcpStore.integrations.remove(serverId, id))
      if (scope) {
        const enabled = !isOnInScope(integration, scope)
        actions[enabled ? 'Enable' : 'Disable'] = () => write(serverId, mcpStore.integrations.update(serverId, {
          id, inPlace: { place: mcpPlaceOf(scope), enabled },
        }))
      } else {
        if (integration.disabledTools.length) actions.Enable = () => write(serverId, setAllTools(serverId, integration, true))
        const tools = state.tools.get(id)
        const disabledTools = new Set(integration.disabledTools)
        const allOff = tools?.length && tools.every(tool => disabledTools.has(tool.name))
        if (!allOff && !state.processes.isNotRunning(integration) && new IntegrationLabels(integration).canListTools(connection)) {
          actions.Disable = () => write(serverId, setAllTools(serverId, integration, false))
        }
      }
    }
    return { id, name, detail: launch ? commandLineText(launch) : url, version: updatedAt, actions }
  })
}
