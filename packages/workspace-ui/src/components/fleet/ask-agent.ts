import { hosts } from '../../contexts/hosts/hosts.svelte'
import { openChatDraft } from '../../contexts/workspace/new-chat'
import type { WorkspaceContext } from '../../contexts/workspace/workspace.context.svelte'
import type { FleetMachine } from './lib/fleet-model'
import { hostAgentPrompt, hostToAskOn, type HostAsk } from './lib/host-agent'

export function askAgentAboutHosts(
  workspace: Pick<WorkspaceContext, 'drafts' | 'router'>,
  machines: readonly FleetMachine[],
  ask: HostAsk,
): void {
  if (machines.length === 0) return
  openChatDraft(workspace, 'click', { serverId: hostToAskOn(machines, hosts.device?.id), prompt: hostAgentPrompt(machines, ask) })
}
