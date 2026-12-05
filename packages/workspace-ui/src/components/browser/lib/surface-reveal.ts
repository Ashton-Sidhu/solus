import { splitHostKey } from '@solus/client-core/host-key'
import type { RouterStore } from '../../../contexts/workspace/routing/router.store.svelte'
import { browserStore } from '../../../contexts/browser/browser.store.svelte'

interface BrowserShell {
  openBrowser(browserPageId?: string, serverId?: string, opts?: { automatic?: boolean }): void
  router: Pick<RouterStore, 'openSurfaceBesideSession' | 'focusedPaneId' | 'focusPane'>
}

export function revealBrowserSurface(shell: BrowserShell, key: string, sessionId: string | undefined): void {
  const focusedPaneId = shell.router.focusedPaneId
  if (!sessionId) {
    browserStore.activeKey = key
    shell.openBrowser(undefined, undefined, { automatic: true })
  } else {
    const { serverId, path: browserPageId } = splitHostKey(key)
    shell.router.openSurfaceBesideSession(
      sessionId,
      { name: 'browser', params: { browserPageId, serverId } },
      { automatic: true },
    )
  }
  shell.router.focusPane(focusedPaneId)
}
