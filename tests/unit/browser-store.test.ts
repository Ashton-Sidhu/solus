import { afterAll, beforeAll, beforeEach, describe, expect, jest, mock, test } from 'bun:test'
import { defaultViewport, type BrowserFrameCaps, type BrowserPage, type BrowserSnapshotRef } from '@solus/contracts/browser-types'
import { singleHostServerConnections } from './helpers/server-connections-mock'

const connections = singleHostServerConnections()
mock.module('@solus/client-core/server-connections', () => ({ serverConnections: connections }))

const previousStateDescriptor = Object.getOwnPropertyDescriptor(globalThis, '$state')
let BrowserStore: typeof import('@solus/workspace-ui/contexts/browser/browser.store.svelte')['BrowserStore']

beforeAll(async () => {
  Object.defineProperty(globalThis, '$state', {
    configurable: true,
    writable: true,
    value: Object.assign(<T>(value: T) => value, { snapshot: <T>(value: T) => value }),
  })
  ;({ BrowserStore } = await import('@solus/workspace-ui/contexts/browser/browser.store.svelte'))
})

beforeEach(() => connections.reset())

afterAll(() => {
  if (previousStateDescriptor) Object.defineProperty(globalThis, '$state', previousStateDescriptor)
  else Reflect.deleteProperty(globalThis, '$state')
})

function page(browserPageId: string, createdAt: number): BrowserPage {
  return {
    browserPageId,
    target: { kind: 'url', url: `http://localhost:${createdAt}/` },
    url: `http://localhost:${createdAt}/`,
    title: browserPageId,
    viewport: defaultViewport(),
    appearance: 'system',
    hostKind: 'headless',
    loadState: 'ready',
    canGoBack: false,
    canGoForward: false,
    devToolsOpen: false,
    annotationTool: null,
    label: browserPageId,
    createdAt,
  }
}

describe('BrowserStore page reconciliation', () => {
  test('shows a popup opened from the page on screen, then returns to its opener', async () => {
    const opener = page('opener', 2)
    const popup = { ...page('popup', 3), openerPageId: 'opener' }
    let listed = [page('first', 1), opener]
    connections.registerPrimary('host-a', { browserListPages: async () => listed })
    const store = new BrowserStore()
    await store.loadPages('host-a')
    store.activeKey = store.keyOf('host-a', 'opener')

    listed = [page('first', 1), opener, popup]
    await store.loadPages('host-a')
    // WHY: a sign-in waits in the popup. A person who does not see it thinks
    // the sign-in button did nothing.
    expect(store.activeKey).toBe(store.keyOf('host-a', 'popup'))

    listed = [page('first', 1), opener]
    await store.loadPages('host-a')
    // WHY: the popup closed itself when the sign-in finished; the result is in
    // the opener, not in whichever page happens to sort first.
    expect(store.activeKey).toBe(store.keyOf('host-a', 'opener'))
  })

  test('removes pages the host no longer lists and repairs the active page', async () => {
    let listed = [page('one', 1), page('gone', 2)]
    connections.registerPrimary('host-a', {
      browserListPages: async () => listed,
    })
    const store = new BrowserStore()
    await store.loadPages('host-a')
    store.activeKey = store.keyOf('host-a', 'gone')

    listed = [page('one', 1)]
    await store.loadPages('host-a')

    // WHY: a restart or another client can close a page while this client is
    // disconnected. An omitted page is deletion, not an unchanged cache entry.
    expect(store.pages.has(store.keyOf('host-a', 'gone'))).toBe(false)
    expect(store.activeKey).toBe(store.keyOf('host-a', 'one'))
  })

  test('does not let an older list response restore stale host state', async () => {
    let finishOld = (_pages: BrowserPage[]): void => {}
    const old = new Promise<BrowserPage[]>((resolve) => { finishOld = resolve })
    let calls = 0
    connections.registerPrimary('host-a', {
      browserListPages: async () => ++calls === 1 ? old : [page('new', 2)],
    })
    const store = new BrowserStore()

    const first = store.loadPages('host-a')
    await store.loadPages('host-a')
    finishOld([page('old', 1)])
    await first

    expect([...store.pages.keys()]).toEqual([store.keyOf('host-a', 'new')])
  })

  test('reloads host state when the connection returns', async () => {
    let listed = [page('before-restart', 1)]
    connections.registerPrimary('host-a', {
      browserListPages: async () => listed,
    })
    const store = new BrowserStore()
    const unsubscribe = store.subscribe()
    await store.loadPages('host-a')

    listed = [page('after-restart', 2)]
    connections.emitReadiness('host-a', 'ready')
    await Promise.resolve()
    await Promise.resolve()

    // WHY: events missed while disconnected cannot repair the cache. The list
    // on reconnect is the host's current truth.
    expect([...store.pages.keys()]).toEqual([store.keyOf('host-a', 'after-restart')])
    unsubscribe()
  })
})

describe('BrowserStore streamed frame cache', () => {
  test('keeps the last frame after the visible subscription stops', () => {
    let subscribeCalls = 0
    let unsubscribeCalls = 0
    connections.registerPrimary('host-a', {
      browserSubscribeFrames: async () => { subscribeCalls += 1 },
      browserUnsubscribeFrames: async () => { unsubscribeCalls += 1 },
    })
    const store = new BrowserStore()
    const key = store.keyOf('host-a', 'page-one')
    const data = new Uint8Array([1, 2, 3]).buffer
    const watch = store.subscribeFrames(key, () => {}, () => {}, null)

    connections.framesFor('host-a').receive(
      { browserPageId: 'page-one', seq: 7 },
      data,
    )
    watch.stop()

    // WHY: switching away must stop network work, but switching back should
    // still have a useful picture before the next remote frame arrives.
    expect(store.cachedFrame(key)).toEqual({
      header: { browserPageId: 'page-one', seq: 7 },
      data,
    })
    expect(subscribeCalls).toBe(1)
    expect(unsubscribeCalls).toBe(1)
  })

  test('shares one remote frame watch between mounted surfaces', async () => {
    let subscribeCalls = 0
    let unsubscribeCalls = 0
    connections.registerPrimary('host-a', {
      browserSubscribeFrames: async () => { subscribeCalls += 1 },
      browserUnsubscribeFrames: async () => { unsubscribeCalls += 1 },
    })
    const store = new BrowserStore()
    const key = store.keyOf('host-a', 'page-one')

    const editor = store.subscribeFrames(key, () => {}, () => {}, null)
    const pill = store.subscribeFrames(key, () => {}, () => {}, null)
    await Promise.resolve()

    // WHY: the client-side frame channel already fans one frame out to both
    // canvases. Two remote references make reconnect restoration ambiguous and
    // can leave the host streaming after both surfaces are gone.
    expect(subscribeCalls).toBe(1)
    editor.stop()
    expect(unsubscribeCalls).toBe(0)
    pill.stop()
    await Promise.resolve()
    expect(unsubscribeCalls).toBe(1)
  })

  test('restores a visible frame watch when a mobile connection returns', async () => {
    const calls: string[] = []
    connections.registerPrimary('host-a', {
      browserListPages: async () => [],
      browserSubscribeFrames: async () => { calls.push('subscribe') },
      browserUnsubscribeFrames: async () => { calls.push('unsubscribe') },
    })
    const store = new BrowserStore()
    const stopStore = store.subscribe()
    const frames = store.subscribeFrames(
      store.keyOf('host-a', 'page-one'),
      () => {},
      () => {},
      null,
    )
    await Promise.resolve()

    connections.emitReadiness('host-a', 'ready')
    await Promise.resolve()
    await Promise.resolve()

    // WHY: a phone can sleep past the host's client-expiry window without
    // unmounting this surface. A fresh subscribe is the only exit from the
    // skeleton after the socket returns; resetting first also handles a short
    // disconnect whose old watch still exists.
    expect(calls).toEqual(['subscribe', 'unsubscribe', 'subscribe'])

    frames.stop()
    stopStore()
  })

  test('tells the host the largest pane, and only when it grows', () => {
    // WHY: every caps change the host acts on restarts the stream. A drag back
    // and forth, or a second smaller surface, must not restart it; a pane that
    // grows must, or the larger pane shows a stretched picture.
    jest.useFakeTimers()
    try {
      const subscribed: Array<BrowserFrameCaps | undefined> = []
      const sent: BrowserFrameCaps[] = []
      connections.registerPrimary('host-a', {
        browserSubscribeFrames: async (_id: string, caps?: BrowserFrameCaps) => { subscribed.push(caps) },
        browserUnsubscribeFrames: async () => {},
        browserSetFrameCaps: async (_id: string, caps: BrowserFrameCaps) => { sent.push(caps) },
      })
      const store = new BrowserStore()
      const key = store.keyOf('host-a', 'page-one')

      const editor = store.subscribeFrames(key, () => {}, () => {}, { maxWidth: 1600, maxHeight: 1000 })
      const pill = store.subscribeFrames(key, () => {}, () => {}, { maxWidth: 400, maxHeight: 300 })
      editor.setCaps({ maxWidth: 1200, maxHeight: 900 })
      jest.advanceTimersByTime(1000)
      expect(subscribed).toEqual([{ maxWidth: 1600, maxHeight: 1000 }])
      expect(sent).toEqual([])

      editor.setCaps({ maxWidth: 1800, maxHeight: 1000 })
      editor.setCaps({ maxWidth: 2000, maxHeight: 1100 })
      jest.advanceTimersByTime(1000)
      expect(sent).toEqual([{ maxWidth: 2000, maxHeight: 1100 }])

      editor.stop()
      pill.stop()
    } finally {
      jest.useRealTimers()
    }
  })
})


describe('opening a saved browser capture', () => {
  const snapshot: BrowserSnapshotRef = {
    browserPageId: 'captured', assetId: 'a'.repeat(64) + '.png',
    url: 'https://www.google.com/', title: 'Google', viewport: 'Desktop — 1280×800',
    appearance: 'light', elementCount: 5, consoleErrors: 0, capturedAt: 1,
  }

  test('reuses a page still present on the capture host', async () => {
    connections.registerPrimary('host-a', {
      browserListPages: async () => [page('captured', 1)],
      browserOpen: async () => { throw new Error('must not create a duplicate') },
    })
    const store = new BrowserStore()
    expect(await store.openSnapshot('host-a', snapshot)).toBe('captured')
    expect(store.activeKey).toBe(store.keyOf('host-a', 'captured'))
  })

  test('reopens the saved address after the original page was closed', async () => {
    connections.registerPrimary('host-a', {
      browserListPages: async () => [],
      browserOpen: async (request) => {
        expect(request.target).toEqual({ kind: 'url', url: snapshot.url })
        expect(request.appearance).toBe('light')
        return page('replacement', 2)
      },
    })
    const store = new BrowserStore()
    store.pages.set(store.keyOf('host-a', 'captured'), { serverId: 'host-a', page: page('captured', 1) })
    expect(await store.openSnapshot('host-a', snapshot)).toBe('replacement')
    expect(store.pages.has(store.keyOf('host-a', 'captured'))).toBe(false)
  })

  test('keeps a host error visible to the caller instead of returning a dead id', async () => {
    connections.registerPrimary('host-a', {
      browserListPages: async () => { throw new Error('Host disconnected') },
    })
    await expect(new BrowserStore().openSnapshot('host-a', snapshot)).rejects.toThrow('Host disconnected')
  })
})

describe('BrowserStore recordings', () => {
  const finished = {
    browserPageId: 'page-one', assetId: `${'b'.repeat(64)}.mp4`, hostPath: '/host/recording.mp4',
    url: 'http://localhost:1/', title: 'page-one', viewport: 'Desktop — 1280×800',
    durationMs: 300_000, sizeBytes: 1_000, stoppedBy: 'duration-limit' as const, capturedAt: 1,
  }
  const recordingPage = (startedBy: 'user' | 'agent' = 'user'): BrowserPage => ({
    ...page('page-one', 1),
    recording: { startedAt: 1, startedBy },
  })

  function recordingHost() {
    const stops: string[] = []
    connections.registerPrimary('host-a', {
      browserRecordingStart: async () => ({ startedAt: 1, startedBy: 'user' }),
      browserRecordingStop: async ({ browserPageId }: { browserPageId: string }) => {
        stops.push(browserPageId)
        return { recording: finished }
      },
    })
    const store = new BrowserStore()
    const saved: string[] = []
    store.onRecordingSaved = (_serverId, result) => saved.push(result.recording.assetId)
    const unsubscribe = store.subscribe()
    return { store, stops, saved, unsubscribe }
  }

  test('collects a recording this client started when a limit ends it', async () => {
    const { store, stops, saved, unsubscribe } = recordingHost()
    await store.startRecording('host-a', 'page-one')
    connections.emit('host-a', 'browser.pageChanged', { page: recordingPage() })
    connections.emit('host-a', 'browser.pageChanged', { page: page('page-one', 1) })
    connections.emit('host-a', 'browser.pageChanged', { page: page('page-one', 1) })
    await Promise.resolve()
    await Promise.resolve()

    // WHY: the host keeps a limit-ended recording until one stop asks for it.
    // The user who pressed Record must still get it, and only once.
    expect(stops).toEqual(['page-one'])
    expect(saved).toEqual([finished.assetId])
    unsubscribe()
  })

  test('a stop the user asked for does not start a second stop', async () => {
    const { store, stops, saved, unsubscribe } = recordingHost()
    await store.startRecording('host-a', 'page-one')
    connections.emit('host-a', 'browser.pageChanged', { page: recordingPage() })
    const stopping = store.stopRecording('host-a', 'page-one')
    // The host clears `recording` before it answers the stop.
    connections.emit('host-a', 'browser.pageChanged', { page: page('page-one', 1) })
    await stopping

    expect(stops).toEqual(['page-one'])
    expect(saved).toEqual([finished.assetId])
    expect(store.recordingRequest(store.keyOf('host-a', 'page-one'))).toBeNull()
    unsubscribe()
  })

  test('leaves a recording another client or an agent started to its owner', async () => {
    const { stops, unsubscribe } = recordingHost()
    connections.emit('host-a', 'browser.pageChanged', { page: recordingPage('agent') })
    connections.emit('host-a', 'browser.pageChanged', { page: page('page-one', 1) })
    await Promise.resolve()

    // WHY: a second client asking for the file would take it from the one
    // that started the recording.
    expect(stops).toEqual([])
    unsubscribe()
  })

  test('collects the recording when its page closes', async () => {
    const { store, stops, saved, unsubscribe } = recordingHost()
    await store.startRecording('host-a', 'page-one')
    connections.emit('host-a', 'browser.pageChanged', { page: recordingPage() })
    connections.emit('host-a', 'browser.pageClosed', { browserPageId: 'page-one' })
    await Promise.resolve()
    await Promise.resolve()

    expect(stops).toEqual(['page-one'])
    expect(saved).toEqual([finished.assetId])
    unsubscribe()
  })

  test('keeps a failed start visible on the page', async () => {
    connections.registerPrimary('host-a', {
      browserRecordingStart: async () => { throw new Error('Install the browser runtime') },
    })
    const store = new BrowserStore()
    await expect(store.startRecording('host-a', 'page-one')).rejects.toThrow('Install the browser runtime')
    expect(store.recordingErrors.get(store.keyOf('host-a', 'page-one'))).toBe('Install the browser runtime')
    expect(store.recordingRequest(store.keyOf('host-a', 'page-one'))).toBeNull()
  })
})
