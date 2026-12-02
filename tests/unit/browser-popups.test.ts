import { afterEach, describe, expect, test } from 'bun:test'
import { initBrowserRegistry, type BrowserEventSink } from '@solus/server/browser/browser-registry'
import {
  setBrowserHeadlessHost,
  setBrowserWebviewHost,
  type BrowserEmulation,
  type BrowserGuestEvents,
  type BrowserPopupListener,
  type BrowserSurfaceDriver,
} from '@solus/server/browser/surface-driver'
import type { BrowserConsoleEntry, BrowserNetworkEntry, BrowserPage } from '@solus/contracts/browser-types'

/**
 * Sign-in popups (docs/plans/browser-popups.md).
 *
 * A popup keeps the guest Chromium made for it, because only that guest has
 * `window.opener`: a sign-in library waits for the popup's message there.
 */

class FakeDriver implements BrowserSurfaceDriver {
  constructor(readonly kind: 'webview' | 'headless' = 'webview') {}
  disposed = false
  emulations: BrowserEmulation[] = []
  events: BrowserGuestEvents | null = null
  async applyEmulation(emulation: BrowserEmulation): Promise<void> { this.emulations.push(emulation) }
  async navigate(): Promise<void> {}
  async captureScreenshot(): Promise<string> { return 'data:image/png;base64,AAAA' }
  async startScreencast(): Promise<void> {}
  async stopScreencast(): Promise<void> {}
  async evaluate(): Promise<string> { return 'null' }
  async clickAt(): Promise<void> {}
  async dispatchMouse(): Promise<void> {}
  async setFileInputFiles(): Promise<void> {}
  async answerDialog(): Promise<null> { return null }
  dialogs() { return { open: null, last: null } }
  watchGuest(events: BrowserGuestEvents): void { this.events = events }
  async answerFileChooser(): Promise<boolean> { return false }
  async insertText(): Promise<void> {}
  async pressKey(): Promise<void> {}
  async scrollAt(): Promise<void> {}
  async openDevTools(): Promise<void> {}
  consoleEntries(): BrowserConsoleEntry[] { return [] }
  networkEntries(): BrowserNetworkEntry[] { return [] }
  async dispose(): Promise<void> { this.disposed = true }
}

function harness() {
  const published: BrowserPage[] = []
  const closed: string[] = []
  const sink: BrowserEventSink = {
    pageChanged: (page) => published.push(structuredClone(page)),
    pageClosed: (browserPageId) => closed.push(browserPageId),
    surfaceRequested: () => {},
  }
  const drivers = [new FakeDriver(), new FakeDriver()]
  let attached = 0
  setBrowserWebviewHost({ attach: async () => drivers[attached++]! })
  return { registry: initBrowserRegistry(sink), opener: drivers[0]!, nextGuest: drivers[1]!, published, closed }
}

/** Open a popup from the opener's guest, the way a driver reports one. */
function openPopup(opener: FakeDriver): { driver: FakeDriver; listener: () => BrowserPopupListener } {
  const driver = new FakeDriver('headless')
  let listener: BrowserPopupListener | null = null
  opener.events!.popup({ driver, follow: (given) => { listener = given } })
  return { driver, listener: () => listener! }
}

const TARGET = { kind: 'url', url: 'http://localhost:5173/', projectRoot: '/work/app' } as const

afterEach(() => {
  setBrowserWebviewHost(null)
  setBrowserHeadlessHost(null)
})

describe('popup pages', () => {
  test('a popup becomes a page that keeps its own guest and its opener jar', async () => {
    // WHY: a sign-in library answers through `window.opener`. Only the guest
    // Chromium made for the popup has it, and only the opener's jar holds the
    // session the sign-in writes to.
    const { registry, opener, published } = harness()
    const page = registry.open({ target: TARGET, profileId: 'work' }, 'local:owner')
    await registry.attachSurface(page.browserPageId, 1)

    const popup = openPopup(opener)
    const popupPage = registry.list().find((candidate) => candidate.openerPageId === page.browserPageId)

    expect(popupPage).toBeDefined()
    expect(popupPage!.hostKind).toBe('headless')
    expect(popupPage!.ownerKey).toBe('local:owner')
    expect(registry.partitionOf(popupPage!)).toBe(registry.partitionOf(page))
    expect(published.some((candidate) => candidate.browserPageId === popupPage!.browserPageId)).toBe(true)
    // The popup's own guest renders it: no headless guest is opened for it.
    await registry.navigate(popupPage!.browserPageId, { kind: 'reload' })
    expect(popup.driver.disposed).toBe(false)
  })

  test('the popup reports its own address, and its window.close() closes the page', async () => {
    // WHY: a popup that closed itself and stayed in the page strip would leave
    // every client showing a dead page instead of returning to the opener.
    const { registry, opener, closed } = harness()
    const page = registry.open({ target: TARGET }, 'local:owner')
    await registry.attachSurface(page.browserPageId, 1)
    const popup = openPopup(opener)
    const popupPage = registry.list().find((candidate) => candidate.openerPageId)!

    popup.listener().report({ url: 'https://accounts.example.com/sign-in', title: 'Sign in', loadState: 'ready', canGoBack: false, canGoForward: false })
    expect(registry.get(popupPage.browserPageId)?.url).toBe('https://accounts.example.com/sign-in')

    popup.listener().closed()
    await Bun.sleep(0)
    expect(closed).toContain(popupPage.browserPageId)
    expect(popup.driver.disposed).toBe(true)
    expect(registry.get(page.browserPageId)).not.toBeNull()
  })

  test('closing the opener closes its popups', async () => {
    // WHY: a sign-in popup with no opener has nothing to send its answer to.
    const { registry, opener, closed } = harness()
    const page = registry.open({ target: TARGET }, 'local:owner')
    await registry.attachSurface(page.browserPageId, 1)
    const popup = openPopup(opener)
    const popupPage = registry.list().find((candidate) => candidate.openerPageId)!

    await registry.close(page.browserPageId)
    await Bun.sleep(0)

    expect(closed).toEqual([page.browserPageId, popupPage.browserPageId])
    expect(popup.driver.disposed).toBe(true)
  })
})
