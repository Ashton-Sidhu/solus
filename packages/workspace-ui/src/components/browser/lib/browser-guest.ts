import { hostCatalog } from '@solus/client-core/host-catalog'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { BROWSER_BLANK_URL } from '@solus/contracts/browser-types'
import type { BrowserLoadState, BrowserPage, BrowserSurfaceReport } from '@solus/contracts/browser-types'


export interface BrowserGuestElement extends HTMLElement {
  src: string
  partition: string
  getWebContentsId(): number
  getURL(): string
  getTitle(): string
  canGoBack?(): boolean
  canGoForward?(): boolean
}

export function supportsNativeBrowser(): boolean {
  if (!globalThis.document || hostCatalog.find(LOCAL_SERVER_ID)?.isAttachedLocalServer) return false
  return 'getWebContentsId' in document.createElement('webview')
}

export function shouldUseNativeBrowser(
  canHostNatively: boolean,
  pageServerId: string,
  localServerId: string | null,
  page: Pick<BrowserPage, 'target' | 'ownerKey' | 'openerPageId'>,
  devicePersonKey: string | undefined,
): boolean {
  return canHostNatively && pageServerId === localServerId && page.target.kind === 'url' && !page.openerPageId
    && (devicePersonKey === undefined || page.ownerKey === devicePersonKey)
}

export interface BrowserGuestHandlers {
  attach(webContentsId: number): void
  detach(): void
  committed(): void
  report(report: BrowserSurfaceReport): void
  crashed(): void
}

export function browserGuest(node: BrowserGuestElement, handlers: BrowserGuestHandlers) {
  let current = handlers
  let loadState: BrowserLoadState = 'loading'
  let failure: string | undefined
  let titleFrame: number | null = null

  const report = (failedUrl?: string): boolean => {
    if (titleFrame !== null) cancelAnimationFrame(titleFrame)
    titleFrame = null
    const url = failedUrl || safe(() => node.getURL(), '')
    if (!url || url === BROWSER_BLANK_URL) return false
    const payload: BrowserSurfaceReport = {
      url,
      title: safe(() => node.getTitle(), ''),
      loadState,
      canGoBack: safe(() => node.canGoBack?.() ?? false, false),
      canGoForward: safe(() => node.canGoForward?.() ?? false, false),
    }
    if (failure) payload.failure = failure
    current.report(payload)
    return true
  }

  let attached = false
  const onAttach = (): void => {
    if (attached) return
    const id = safe(() => node.getWebContentsId(), null)
    if (id === null) return
    attached = true
    current.attach(id)
  }
  const onStartNavigation = (event: Event): void => {
    if ('isMainFrame' in event && event.isMainFrame === false) return
    if ('isInPlace' in event && event.isInPlace === true) return
    loadState = 'loading'
    failure = undefined
    report()
  }
  const onStopLoading = (): void => {
    if (loadState !== 'loading') return
    loadState = 'ready'
    failure = undefined
    report()
  }
  const onCommit = (): void => {
    if (report()) current.committed()
  }
  const onNavigateInPage = (): void => {
    report()
  }
  const onTitle = (): void => {
    titleFrame ??= requestAnimationFrame(() => {
      titleFrame = null
      report()
    })
  }
  const onFail = (event: Event): void => {
    const detail = event as Event & { errorDescription?: string; isMainFrame?: boolean; validatedURL?: string }
    if (detail.isMainFrame === false) return
    loadState = 'failed'
    failure = detail.errorDescription || 'The dev server did not answer.'
    report(detail.validatedURL)
  }

  const onCrash = (): void => current.crashed()

  node.addEventListener('did-attach', onAttach)
  node.addEventListener('dom-ready', onAttach)
  node.addEventListener('crashed', onCrash)
  node.addEventListener('render-process-gone', onCrash)
  node.addEventListener('did-start-navigation', onStartNavigation)
  node.addEventListener('did-finish-load', onStopLoading)
  node.addEventListener('did-stop-loading', onStopLoading)
  node.addEventListener('did-navigate', onCommit)
  node.addEventListener('did-navigate-in-page', onNavigateInPage)
  node.addEventListener('page-title-updated', onTitle)
  node.addEventListener('did-fail-load', onFail)

  return {
    update(next: BrowserGuestHandlers) {
      current = next
    },
    destroy() {
      node.removeEventListener('did-attach', onAttach)
      node.removeEventListener('dom-ready', onAttach)
      node.removeEventListener('crashed', onCrash)
      node.removeEventListener('render-process-gone', onCrash)
      node.removeEventListener('did-start-navigation', onStartNavigation)
      node.removeEventListener('did-finish-load', onStopLoading)
      node.removeEventListener('did-stop-loading', onStopLoading)
      node.removeEventListener('did-navigate', onCommit)
      node.removeEventListener('did-navigate-in-page', onNavigateInPage)
      node.removeEventListener('page-title-updated', onTitle)
      node.removeEventListener('did-fail-load', onFail)
      if (titleFrame !== null) cancelAnimationFrame(titleFrame)
      current.detach()
    },
  }
}

function safe<T>(read: () => T, fallback: T): T {
  try {
    return read()
  } catch {
    return fallback
  }
}
