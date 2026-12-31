import { browserInputNotice, browserZoomOf, stepBrowserZoom } from '@solus/contracts/browser-types'
import { splitHostKey } from '@solus/client-core/host-key'
import { browserStore, type BrowserPageEntry } from '../../../contexts/browser/browser.store.svelte'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { useKeybinding } from '../../../lib/keybindings/use-keybinding.svelte'
import { toasts } from '../../../lib/toasts'

export type BrowserZoomChange = 'in' | 'out' | 'reset'

const TOAST_ID = 'browser-page-shortcut'

async function onUsablePage(key: string | null, action: string, run: (entry: BrowserPageEntry, key: string) => Promise<void>): Promise<void> {
  if (!key) {
    toasts.info('This session has no open browser page', { id: TOAST_ID })
    return
  }
  try {
    if (!browserStore.pages.has(key)) await browserStore.loadPages(splitHostKey(key).serverId)
    const entry = browserStore.pages.get(key)
    if (!entry) throw new Error('The page is closed.')
    const notice = browserStore.watchNotice(entry) ?? browserInputNotice(entry.page)
    if (notice) toasts.info(notice, { id: TOAST_ID })
    else await run(entry, key)
  } catch (error) {
    toasts.error(action, { description: error instanceof Error ? error.message : String(error) })
  }
}

export function zoomBrowserPage(key: string | null, change: BrowserZoomChange): Promise<void> {
  return onUsablePage(key, "Couldn't zoom the page", async ({ page }, pageKey) => {
    const zoom = change === 'reset' ? 1 : stepBrowserZoom(browserZoomOf(page), change === 'in' ? 1 : -1)
    await browserStore.setZoom(pageKey, zoom)
    toasts.info(`Browser zoom ${Math.round(zoom * 100)}%`, { id: TOAST_ID })
  })
}

function reloadBrowserPage(key: string | null): Promise<void> {
  return onUsablePage(key, "Couldn't reload the browser", async ({ page }, pageKey) => {
    await browserStore.navigate(pageKey, { kind: 'reload' })
    toasts.info(`Reloaded ${page.label}`, { id: TOAST_ID })
  })
}

export function installBrowserShortcuts(session: WorkspaceContext): void {
  useKeybinding('global.toggle-browser', () => session.toggleBrowser('keybinding'))
  useKeybinding('global.browser-address', () => session.focusBrowserAddress('keybinding'))
  useKeybinding('global.browser-reload', () => reloadBrowserPage(session.browserPageKey))
  useKeybinding('global.browser-zoom-in', () => zoomBrowserPage(session.browserPageKey, 'in'))
  useKeybinding('global.browser-zoom-out', () => zoomBrowserPage(session.browserPageKey, 'out'))
  useKeybinding('global.browser-zoom-reset', () => zoomBrowserPage(session.browserPageKey, 'reset'))
}
