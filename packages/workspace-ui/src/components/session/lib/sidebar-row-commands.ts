import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { requestInputFocus } from '../../../lib/inputFocus'
import { toasts } from '../../../lib/toasts'
import type { SidebarSession } from './sidebar-rows'

/** The hover actions that run here, not through a handler the row already had. */
export type SidebarRowCommandId = 'markUnread' | 'stop' | 'openBeside' | 'fork'

/**
 * Runs one of the optional hover actions of a session row
 * (`sidebarRowActions`), the same command its context menu runs.
 */
export async function runSidebarRowCommand(workspace: WorkspaceContext, row: SidebarSession, id: SidebarRowCommandId): Promise<void> {
  const tabId = row.tabIds[0] ?? null
  switch (id) {
    case 'markUnread': {
      const sessionId = (tabId ? workspace.sessionFor(tabId)?.id : null) ?? row.sessionId
      const serverId = (tabId ? workspace.serverIdFor(tabId) : null) ?? row.serverId
      if (!sessionId || !serverId) return
      try {
        await workspace.metadata.markSessionUnread(serverId, sessionId)
      } catch (error) {
        toasts.error("Couldn't mark session unread", { description: error instanceof Error ? error.message : String(error) })
      }
      requestInputFocus()
      return
    }
    case 'stop':
      if (tabId) workspace.controls.interruptTabSession(tabId)
      requestInputFocus()
      return
    case 'openBeside':
      if (tabId) workspace.openTabAsSurface(tabId)
      return
    case 'fork':
      if (tabId) await workspace.opening.forkTab(tabId)
      return
  }
}
