import type { Via } from '@solus/contracts/analytics-events'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { requestInputFocus } from '../../lib/inputFocus'
import type { WorkspaceContext } from './workspace.context.svelte'

export function openChatDraft(
  workspace: Pick<WorkspaceContext, 'drafts' | 'router'>,
  via: Via = 'palette',
  seed: { serverId?: string; prompt?: string } = {},
): void {
  const draft = workspace.drafts.openSessionDraft(
    { freshTask: true, target: 'leading', via, serverId: seed.serverId },
    NEW_CHAT_DIRECTORY,
  )
  if (seed.prompt) draft.prompt.text = seed.prompt
  requestInputFocus()
}
