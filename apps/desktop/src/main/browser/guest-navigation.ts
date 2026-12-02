import type { WebContents } from 'electron'
import type { BrowserLoadState, BrowserSurfaceReport } from '@solus/contracts/browser-types'

/**
 * The navigation of a guest that no pane watches: a headless window, or a
 * popup window. A pane's `<webview>` reports its own navigation from the
 * renderer; these guests report it here, in the same shape.
 */
export class GuestNavigation {
  private failure: string | undefined

  constructor(
    private readonly contents: WebContents,
    private readonly report: (report: BrowserSurfaceReport) => void,
    private loadState: BrowserLoadState,
  ) {
    contents.on('did-finish-load', () => {
      this.loadState = 'ready'
      this.failure = undefined
      this.publish()
    })
    contents.on('did-fail-load', (_event, _code, description, _url, isMainFrame) => {
      // A sub-frame that failed is noise; only the page itself is the page state.
      if (!isMainFrame) return
      this.failed(description)
      this.publish()
    })
    contents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
      // A hash or history change stays in the same document, so no
      // `did-finish-load` follows it to end the loading state.
      if (!isMainFrame || isInPlace) return
      this.loadState = 'loading'
      this.publish()
    })
    contents.on('did-navigate-in-page', () => { this.publish() })
    contents.on('page-title-updated', () => { this.publish() })
  }

  /** A load that failed still commits an error page, and that failure is the
   *  state the page reports. */
  failed(message: string): void {
    this.loadState = 'failed'
    this.failure = message
  }

  publish(): void {
    if (this.contents.isDestroyed()) return
    const report: BrowserSurfaceReport = {
      url: this.contents.getURL(),
      title: this.contents.getTitle(),
      loadState: this.loadState,
      canGoBack: this.contents.navigationHistory.canGoBack(),
      canGoForward: this.contents.navigationHistory.canGoForward(),
    }
    if (this.failure) report.failure = this.failure
    this.report(report)
  }
}
