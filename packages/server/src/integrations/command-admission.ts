import { permissionsAllow } from '@solus/contracts/permissions'
import type { Integration } from '@solus/contracts/integration-types'
import { permissionsFor } from '../admission/access-policy'
import type { Principal } from '../admission/principal'


export type CommandStarter = Principal | null

export const HOST_REFERENCE_REFUSAL = 'Only an administrator of this host can use its environment variables for an MCP server.'

export const COMMAND_CHANGE_REFUSAL = 'Only an administrator of this host can add or change a command.'

export function mayRunCommands(principal: Principal): boolean {
  return permissionsAllow(permissionsFor(principal), 'host.admin')
}

export function commandStartRefusal(integration: Pick<Integration, 'name' | 'ownerKey'>, personKey: string | null, starter: CommandStarter): string | null {
  if (personKey === null) return `${integration.name} is a command, and the host's own work starts no command.`
  if (personKey !== integration.ownerKey) return `${integration.name} runs only for the person who added it.`
  if (!starter) return `${integration.name} is a command, and this request acts for no person who can start it.`
  if (!mayRunCommands(starter)) return `${integration.name} is a command. Only an administrator of this host can start a command.`
  return null
}
