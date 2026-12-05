import type { WebContents } from 'electron'
import type { BrowserLoadState, BrowserSurfaceReport } from '@solus/contracts/browser-types'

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
      if (!isMainFrame) return
      this.failed(description)
      this.publish()
    })
    contents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
      if (!isMainFrame || isInPlace) return
      this.loadState = 'loading'
      this.publish()
    })
    contents.on('did-navigate-in-page', () => { this.publish() })
    contents.on('page-title-updated', () => { this.publish() })
  }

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
