import { describe, expect, test } from 'bun:test'
import type { BrowserSurfaceReport } from '@solus/contracts/browser-types'
import {
  browserGuest,
  shouldUseNativeBrowser,
  type BrowserGuestElement,
} from '../../packages/workspace-ui/src/components/browser/lib/browser-guest'

/**
 * The native guest hands the server its `webContents` id exactly once, and the
 * whole surface — emulation, driving, annotation — hangs off that one handover.
 *
 * Electron fires `did-attach` before `dom-ready` on a freshly mounted guest,
 * and `getWebContentsId` throws until `dom-ready`. The old code read the id in
 * the `did-attach` handler, so on a fresh page the read threw, the id never
 * reached the host, and the page rendered but could not be annotated — which is
 * exactly what "I click a tool and nothing happens" was.
 */

interface FakeLoadEvent {
  errorDescription?: string
  isMainFrame?: boolean
  validatedURL?: string
}

interface FakeGuest extends BrowserGuestElement {
  fire(event: string, detail?: FakeLoadEvent): void
  listenerCount(event: string): number
}

/** A `<webview>` stand-in whose `getWebContentsId` throws until `domReady` is
 *  set — the one behaviour the attach race turns on. */
function fakeGuest(webContentsId: number): FakeGuest {
  const listeners = new Map<string, Set<(event: FakeLoadEvent) => void>>()
  const attributes = new Map<string, string>()
  let domReady = false
  const node = {
    src: '',
    partition: '',
    getWebContentsId(): number {
      if (!domReady) throw new Error('The WebView must be attached to the DOM and the dom-ready event emitted')
      return webContentsId
    },
    getURL: () => 'about:blank',
    getTitle: () => '',
    hasAttribute: (name: string) => attributes.has(name),
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    addEventListener(event: string, handler: (event: FakeLoadEvent) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event)?.add(handler)
    },
    removeEventListener(event: string, handler: (event: FakeLoadEvent) => void) {
      listeners.get(event)?.delete(handler)
    },
    fire(event: string, detail = {}) {
      // `dom-ready` is the moment the id becomes readable — model that here so a
      // handler firing on it sees a working accessor.
      if (event === 'dom-ready') domReady = true
      for (const handler of listeners.get(event) ?? []) handler(detail)
    },
    listenerCount: (event: string) => listeners.get(event)?.size ?? 0,
  }
  // SAFETY: This fixture implements every guest member the action reads. The
  // remaining HTMLElement surface is deliberately absent because the test
  // verifies Electron event ordering, not browser layout behavior.
  return node as FakeGuest
}

describe('browserGuest attach handover', () => {
  test('does not attach — and does not throw — when did-attach beats dom-ready', () => {
    const node = fakeGuest(7)
    const attached: number[] = []
    browserGuest(node, {
      attach: (id) => attached.push(id),
      detach: () => {},
      report: () => {},
      crashed: () => {},
    })

    // The fresh-guest ordering: did-attach first, before the id is readable.
    expect(() => node.fire('did-attach')).not.toThrow()
    expect(attached).toEqual([])
  })

  test('attaches once dom-ready makes the id readable, and never twice', () => {
    const node = fakeGuest(7)
    const attached: number[] = []
    browserGuest(node, {
      attach: (id) => attached.push(id),
      detach: () => {},
      report: () => {},
      crashed: () => {},
    })

    node.fire('did-attach') // throws internally, swallowed; no attach yet
    node.fire('dom-ready') // id readable now → the one handover
    node.fire('dom-ready') // the real page's later navigations must not re-attach

    expect(attached).toEqual([7])
  })

  test('attaches from did-attach alone when the id is already readable', () => {
    const node = fakeGuest(7)
    const attached: number[] = []
    browserGuest(node, {
      attach: (id) => attached.push(id),
      detach: () => {},
      report: () => {},
      crashed: () => {},
    })

    // A warm guest: dom-ready has already happened, so did-attach can read the id.
    node.fire('dom-ready')
    expect(attached).toEqual([7])
    node.fire('did-attach')
    expect(attached).toEqual([7])
  })

  test('unbinds both attach events on destroy', () => {
    const node = fakeGuest(7)
    const instance = browserGuest(node, {
      attach: () => {},
      detach: () => {},
      report: () => {},
      crashed: () => {},
    })
    expect(node.listenerCount('did-attach')).toBe(1)
    expect(node.listenerCount('dom-ready')).toBe(1)
    instance.destroy()
    expect(node.listenerCount('did-attach')).toBe(0)
    expect(node.listenerCount('dom-ready')).toBe(0)
  })
})

describe('browserGuest load reports', () => {
  function setup() {
    const node = fakeGuest(7)
    const reports: BrowserSurfaceReport[] = []
    browserGuest(node, {
      attach: () => {},
      detach: () => {},
      report: (report) => reports.push(report),
      crashed: () => {},
    })
    return { node, reports }
  }

  test('keeps the picker loading until the document completes', () => {
    const { node, reports } = setup()
    node.getURL = () => 'http://localhost:5173/'
    node.fire('did-start-loading')
    node.fire('did-navigate')
    node.fire('page-title-updated')
    expect(reports.every((report) => report.loadState === 'loading')).toBe(true)

    node.fire('did-stop-loading')
    expect(reports.at(-1)?.loadState).toBe('ready')
  })

  test('a subframe load after the page is ready does not leave it loading', () => {
    // WHY: Electron fires did-start-loading for any frame but did-finish-load only
    // for the main frame. A page that loaded an iframe after its own load showed a
    // spinning reload glyph and a running load bar forever.
    const { node, reports } = setup()
    node.getURL = () => 'https://app.solus.sh/'
    node.fire('did-start-loading')
    node.fire('did-stop-loading')
    node.fire('did-start-loading')
    expect(reports.at(-1)?.loadState).toBe('loading')
    node.fire('did-stop-loading')
    expect(reports.at(-1)?.loadState).toBe('ready')
  })

  test('keeps a failed load visible until a new load succeeds', () => {
    const { node, reports } = setup()
    node.getURL = () => 'http://localhost:5173/'
    node.fire('did-start-loading')
    node.fire('did-fail-load', { isMainFrame: true, errorDescription: 'ERR_CONNECTION_REFUSED' })
    node.fire('did-stop-loading')
    node.fire('page-title-updated')
    node.fire('did-navigate-in-page')
    expect(reports.at(-1)?.loadState).toBe('failed')
    expect(reports.at(-1)?.failure).toBe('ERR_CONNECTION_REFUSED')

    node.fire('did-start-loading')
    node.fire('did-stop-loading')
    expect(reports.at(-1)?.loadState).toBe('ready')
    expect(reports.at(-1)?.failure).toBeUndefined()
  })

  test('does not treat an unreadable or blank startup document as a loaded page', () => {
    const { node, reports } = setup()
    node.fire('did-stop-loading')
    node.getURL = () => ''
    node.fire('did-stop-loading')
    node.getURL = () => { throw new Error('Not attached') }
    node.fire('page-title-updated')
    expect(reports).toEqual([])
  })

  test('a subframe failure does not fail the page', () => {
    const { node, reports } = setup()
    node.getURL = () => 'http://localhost:5173/'
    node.fire('did-stop-loading')
    node.fire('did-fail-load', { isMainFrame: false, errorDescription: 'ERR_CONNECTION_REFUSED' })
    expect(reports.at(-1)?.loadState).toBe('ready')
  })

  test('reports an initial failure even when the guest is still blank', () => {
    const { node, reports } = setup()
    node.fire('did-fail-load', {
      isMainFrame: true,
      errorDescription: 'ERR_CONNECTION_REFUSED',
      validatedURL: 'http://localhost:5173/',
    })
    expect(reports.at(-1)?.url).toBe('http://localhost:5173/')
    expect(reports.at(-1)?.loadState).toBe('failed')
  })
})

describe('native browser ownership', () => {
  test('uses a webview only for a URL page owned by the local server', () => {
    // WHY: a desktop can display a remote page, but that remote server cannot
    // adopt this process's webContents id. It must receive streamed frames.
    const url = { target: { kind: 'url' as const, url: 'http://localhost:5173/' }, ownerKey: 'local:me' }
    const device = { target: { kind: 'device' as const, platform: 'ios' as const, deviceId: 'd' }, ownerKey: 'local:me' }
    expect(shouldUseNativeBrowser(true, 'local', 'local', url, 'local:me')).toBe(true)
    expect(shouldUseNativeBrowser(true, 'remote', 'local', url, 'local:me')).toBe(false)
    expect(shouldUseNativeBrowser(true, 'local', 'local', device, 'local:me')).toBe(false)
    expect(shouldUseNativeBrowser(false, 'local', 'local', url, 'local:me')).toBe(false)
  })

  test('streams a popup page, because only its own guest has window.opener', () => {
    // WHY: a <webview> would be a new guest. The sign-in library in the opener
    // would wait for a message that the popup can no longer send.
    const popup = { target: { kind: 'url' as const, url: 'https://accounts.example.com/' }, ownerKey: 'local:me', openerPageId: 'browser_opener' }
    expect(shouldUseNativeBrowser(true, 'local', 'local', popup, 'local:me')).toBe(false)
  })

  test("streams a page in another person's jar, so only its owner hosts it", () => {
    // WHY: a native guest takes this desktop's input straight into the page. A
    // page signed in as bob must not be driven by the desktop's person; they
    // watch its frames (member-isolation.md §6).
    const bobs = { target: { kind: 'url' as const, url: 'http://localhost:5173/' }, ownerKey: 'acct_bob' }
    const hosts = { target: { kind: 'url' as const, url: 'http://localhost:5173/' }, ownerKey: null }
    expect(shouldUseNativeBrowser(true, 'local', 'local', bobs, 'local:me')).toBe(false)
    expect(shouldUseNativeBrowser(true, 'local', 'local', hosts, 'local:me')).toBe(false)
    // Until the host says who this client is, the page stays native; the host
    // refuses the surface if it is not theirs.
    expect(shouldUseNativeBrowser(true, 'local', 'local', bobs, undefined)).toBe(true)
  })
})
