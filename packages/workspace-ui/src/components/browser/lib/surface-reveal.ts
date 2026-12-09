import { splitHostKey } from '@solus/client-core/host-key'
import type { RouterStore } from '../../../contexts/workspace/routing/router.store.svelte'

interface BrowserShell {
  openBrowser(browserPageId?: string, serverId?: string, opts?: { automatic?: boolean }): void
  router: Pick<RouterStore, 'openSurfaceBesideSession' | 'focusedPaneId' | 'focusPane'>
}

export function revealBrowserSurface(shell: BrowserShell, key: string, sessionId: string | undefined): void {
  const focusedPaneId = shell.router.focusedPaneId
  const { serverId, path: browserPageId } = splitHostKey(key)
  if (!sessionId) {
    shell.openBrowser(browserPageId, serverId, { automatic: true })
  } else {
    shell.router.openSurfaceBesideSession(
      sessionId,
      { name: 'browser', params: { browserPageId, serverId } },
      { automatic: true },
    )
  }
  shell.router.focusPane(focusedPaneId)
}
