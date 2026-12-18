import type { SessionSidebarStore } from '../../../contexts/workspace/session-sidebar.store.svelte'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { sessionListStore } from '../../../contexts/workspace/session-list.store.svelte'
import { requestInputFocus } from '../../../lib/inputFocus'
import { toasts } from '../../../lib/toasts'
import type { SidebarSession } from './sidebar-rows'

export type SidebarRowCommandId = 'markUnread' | 'stop' | 'openBeside' | 'fork'

export async function runSidebarRowCommand(workspace: WorkspaceContext, sidebar: SessionSidebarStore, row: SidebarSession, id: SidebarRowCommandId): Promise<void> {
  const tabId = row.tabIds[0] ?? null
  switch (id) {
    case 'markUnread': {
      const sessionId = (tabId ? workspace.sessionFor(tabId)?.id : null) ?? row.sessionId
      const serverId = (tabId ? workspace.serverIdFor(tabId) : null) ?? row.serverId
      if (!sessionId || !serverId) return
      try {
        await sessionListStore.reportReadAction(serverId, sessionId, { kind: 'unread' })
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
      if (tabId) {
        sidebar.acknowledgeRow(row)
        workspace.openTabAsSurface(tabId)
      }
      return
    case 'fork':
      if (tabId) await workspace.opening.forkTab(tabId)
      return
  }
}
