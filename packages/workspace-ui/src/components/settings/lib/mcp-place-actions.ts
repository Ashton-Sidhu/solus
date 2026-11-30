import type { Integration, IntegrationPlace } from '@solus/contracts/integration-types'
import { isForAllProjects, mcpPlaceOf, type McpCheckChange, type McpScope } from '@solus/client-core/mcp-scope'
import { mcpStore } from '../../../contexts/mcp'
import { toasts } from '../../../lib/toasts'

/**
 * The switch and the move of an MCP server (docs/plans/project-mcp-servers.md),
 * as Settings, the project panel, and the palette all do them: one request, and
 * the result in the same words on each surface.
 */

/** Turns the server on or off in one project or codebase only. */
export async function switchInPlace(serverId: string, integration: Integration, place: { place: IntegrationPlace; name: string }, enabled: boolean): Promise<Integration | null> {
  const switched = await mcpStore.integrations.update(serverId, { id: integration.id, inPlace: { place: place.place, enabled } })
  if (switched) toasts.success(`${integration.name} is ${enabled ? 'on' : 'off'} in ${place.name}`)
  else toastWriteError(serverId)
  return switched
}

/** The switch in the place of a scope. */
export function switchInScope(serverId: string, integration: Integration, scope: McpScope, enabled: boolean): Promise<Integration | null> {
  return switchInPlace(serverId, integration, { place: mcpPlaceOf(scope), name: scope.name }, enabled)
}

/** Makes the server available in one project or codebase only (decisions 7 and 13). */
export async function moveToPlace(serverId: string, integration: Integration, target: { place: IntegrationPlace; name: string }): Promise<Integration | null> {
  const moved = await mcpStore.integrations.update(serverId, { id: integration.id, availableIn: target.place })
  if (moved) toasts.success(`${integration.name} runs in ${target.name} only`)
  else toastWriteError(serverId)
  return moved
}

/**
 * Makes one check of the picker. For `places`, the switches go first and the
 * move to all projects last, so the server never joins a place that was not
 * checked, and one toast says the result.
 */
export async function applyCheckChange(serverId: string, integration: Integration, change: McpCheckChange): Promise<void> {
  if (change.kind === 'switch') return void await switchInPlace(serverId, integration, change.target, change.enabled)
  if (change.kind === 'move') return void await moveToPlace(serverId, integration, change.target)
  const writes = [
    ...change.turnOff.map((target) => ({ inPlace: { place: target.place, enabled: false } })),
    ...change.turnOn.map((target) => ({ inPlace: { place: target.place, enabled: true } })),
    ...(isForAllProjects(integration) ? [] : [{ availableIn: 'all_projects' as const }]),
  ]
  for (const write of writes) {
    if (!await mcpStore.integrations.update(serverId, { id: integration.id, ...write })) return toastWriteError(serverId)
  }
  toasts.success(change.turnOff.length ? `${integration.name} runs in the checked places` : `${integration.name} runs in all projects`)
}

function toastWriteError(serverId: string): void {
  const error = mcpStore.integrations.states.get(serverId)?.writeError
  if (!error) return
  toasts.error(error)
  mcpStore.integrations.clearWriteError(serverId)
}
