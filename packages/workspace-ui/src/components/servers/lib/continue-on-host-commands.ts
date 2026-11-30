import { Server as HostIcon } from '@lucide/svelte'
import type { Command } from '../../command-palette/lib/commands'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { CONTINUE_ON_HOST_LABEL } from './continue-on-host'

type CommandWorkspace = Pick<WorkspaceContext, 'focusedSourceId' | 'activeTabId' | 'continuations'>

/**
 * The palette entry of "Continue on another host" for the session in focus
 * (docs/plans/continue-on-another-host.md decision 1), shared by desktop and
 * web. An entry that cannot run now names why under its label.
 */
export function continueOnHostCommands(workspace: CommandWorkspace): Command[] {
  const tabId = workspace.focusedSourceId ?? workspace.activeTabId
  if (!tabId || !workspace.continuations.offers(tabId)) return []
  const command: Command = {
    id: 'continue-on-host',
    label: CONTINUE_ON_HOST_LABEL,
    group: 'General',
    icon: HostIcon,
    keywords: ['host', 'machine', 'continue', 'run on', 'computer', 'session', 'transfer'],
    run: () => workspace.continuations.openDialog(tabId),
  }
  const reason = workspace.continuations.blockedReason(tabId)
  if (reason) command.detail = reason
  return [command]
}
