import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { checkoutGit, checkoutPlace, folderLocation, homeHost, projectHome, runDirectoryName, runHost, workingPlace } from '@solus/workspace-ui/contexts/workspace/run-location'

const transpiler = new Bun.Transpiler({ loader: 'ts' })
const source = readFileSync(new URL('../../packages/workspace-ui/src/contexts/workspace/startup-transcript.ts', import.meta.url), 'utf8')
const executable = transpiler.transformSync(source.replace(/^import .*\n/gm, '')).replaceAll('export ', '')

function fixture(options: { fork?: boolean; goneHost?: boolean } = {}) {
  const requests: Array<{ host: string; sessionId: string; projectPath: string; deferToolInputs: boolean }> = []
  const marks: string[] = []
  const frames = new Map<number, FrameRequestCallback>()
  const timeouts = new Map<number, () => void>()
  let nextFrame = 0
  const tab = {
    tabId: 'active', sessionId: 'stable-session', serverInstallationId: 'installation',
    agentSessionId: 'thread', provider: 'codex',
    location: folderLocation(
      { serverId: 'old-registry-id', path: '/repo' },
      { git: { repoRoot: '/repo', branch: 'feature', targetBranch: 'main', worktreePath: '/checkout' } },
    ),
    pendingFork: options.fork ? {} : undefined,
  }
  const create = new Function('sessionHistoryReader', 'INITIAL_HISTORY_TURNS',
    'serverConnections', 'hostCatalog', 'loadPersistedTabs',
    'window', 'screen', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'document',
    'afterPaint', 'setTimeout', 'clearTimeout', 'checkoutPlace', 'runHost', 'workingPlace', 'runDirectoryName',
    `${executable}\nreturn startupTranscript;`)
  const api = create(
    { prefetch: (host: string, _serverId: string, request: { sessionId: string; projectPath: string; deferToolInputs: boolean }) => {
      requests.push({ host, ...request }); return Promise.resolve({ messages: [], before: null })
    } }, 200,
    { apiFor: (host: string) => host, presenceOf: () => options.goneHost ? 'gone' : 'present' },
    { hosts: () => [{ installationId: 'installation', id: 'repaired-host' }] },
    () => ({ activeTabId: 'active', tabs: [tab, { ...tab, tabId: 'inactive', agentSessionId: 'other' }] }),
    { innerWidth: 1200, matchMedia: () => ({ matches: false }) },
    { width: 1200, height: 800 },
    { mark(name: string) { marks.push(name) }, getEntriesByName(name: string) { return marks.filter((mark) => mark === name) } },
    (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame },
    (frame: number) => frames.delete(frame), { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    () => Promise.resolve(),
    (callback: () => void) => { timeouts.set(++nextFrame, callback); return nextFrame },
    (timer: number) => timeouts.delete(timer),
    checkoutPlace, runHost, workingPlace, runDirectoryName,
  )
  return { api, requests, marks, expire() { for (const callback of timeouts.values()) callback() }, paint() {
    const pending = [...frames.values()]; frames.clear()
    for (const callback of pending) callback(0)
  } }
}

test('background PR reads wait for the restored transcript paint signal', async () => {
  const { api, paint } = fixture()
  await api.prefetch()
  let released = false
  const background = api.afterPaint().then(() => { released = true })
  await Promise.resolve()
  expect(released).toBe(false)
  api.markApplied('active')
  api.observePaint('active')
  paint()
  expect(released).toBe(false)
  paint()
  await background
  expect(released).toBe(true)
})

test('an empty or hidden restored transcript cannot block background reads forever', async () => {
  const { api, expire } = fixture()
  await api.prefetch()
  const background = api.afterPaint()
  await Promise.resolve()
  expire()
  await background
})

test('startup selects only the active thread and resolves its repaired host and checkout', () => {
  const { api, requests } = fixture()
  api.prefetch()
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ host: 'repaired-host', sessionId: 'stable-session', projectPath: '/checkout' })
})

test('forks and tabs on a gone host are not prefetched', () => {
  for (const options of [{ fork: true }, { goneHost: true }]) {
    const skipped = fixture(options)
    expect(() => skipped.api.prefetch()).not.toThrow()
    expect(skipped.requests).toHaveLength(0)
  }
})

test('paint timing requires the restored conversation and cancels when it becomes hidden', () => {
  const { api, marks, paint } = fixture()
  api.prefetch()
  expect(api.observePaint('active')).toBeUndefined()
  api.markApplied('active')
  expect(api.observePaint('inactive')).toBeUndefined()
  const cancel = api.observePaint('active')
  paint()
  cancel()
  paint()
  expect(marks).not.toContain('solus.boot.transcript.painted')
  api.observePaint('active')
  paint()
  expect(marks).not.toContain('solus.boot.transcript.painted')
  paint()
  expect(marks).toContain('solus.boot.transcript.painted')
})

test('secondary work yields a paint opportunity and still runs when frames are suspended', async () => {
  const afterPaintSource = transpiler.transformSync(readFileSync(new URL('../../packages/workspace-ui/src/lib/after-paint.ts', import.meta.url), 'utf8')).replaceAll('export ', '')
  for (const suspended of [false, true]) {
    const frames = new Map<number, FrameRequestCallback>()
    let nextFrame = 0
    let timeout: (() => void) | undefined
    const run = new Function('globalThis', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout',
      `${afterPaintSource}\nreturn afterPaint();`)
    let completed = false
    const pending = run({ requestAnimationFrame: true },
      (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame },
      (frame: number) => frames.delete(frame),
      (callback: () => void) => { timeout = callback; return 1 },
      () => { timeout = undefined },
    ).then(() => { completed = true })
    await Promise.resolve()
    expect(completed).toBe(false)
    if (suspended) timeout!()
    else {
      for (let index = 0; index < 2; index++) {
        const callbacks = [...frames.values()]; frames.clear()
        for (const callback of callbacks) callback(0)
      }
    }
    await pending
    expect(completed).toBe(true)
    expect(frames.size).toBe(0)
    expect(timeout).toBeUndefined()
  }
})

/** Run the real `hydrateTab` of a restored tab against fake host answers. */
function restoreTab(options: {
  page: { runningTurnStartedAt?: number }
  watch: Promise<{ runningTurnStartedAt?: number }>
  events: string[]
  paintPending: Promise<void>
  selected: () => unknown
}) {
  const bootstrap = readFileSync(new URL('../../packages/workspace-ui/src/contexts/workspace/session-bootstrap.ts', import.meta.url), 'utf8')
  const hydration = transpiler.transformSync(bootstrap.slice(bootstrap.indexOf('async function hydrateTab(')))
  const { events } = options
  const location = folderLocation({ serverId: 'local', path: '/repo' })
  const session = { id: 'stable', agentSessionId: 'thread', run: { provider: 'codex', location }, messages: [{ content: 'already visible' }], loadingHistory: false }
  const context = {
    tabs: { tab: { sessionId: 'stable' } }, sessions: { byId: { stable: session } },
    settings: { activeAgent: 'codex' }, apiFor: () => ({
      describeSession: async () => null,
      watchSession: () => { events.push('watch'); return options.watch.then((watched) => ({ sessionId: 'stable', runtime: null, ...watched })) },
    }),
    ctxFor: () => ({}), sessionFor: options.selected,
    eventReducer: {
      rebuildAgentConversations() {}, dropHeldEvents() {},
      holdEvents() { events.push('hold') }, releaseEvents() { events.push('release') },
    },
    lifecycle: { recomputeChangedFiles() {}, reconcileQueuedPrompts() {} },
    planStore: { hydrateAnnotations() {} }, cloudTranscripts: { release() {} }, adoptSessionId() {}, refreshThreadGoal() {}, applyWatchReply() {},
    environment: { refreshEnvironment: async () => { events.push('git'); return new Promise(() => {}) } },
    issuesStore: { ensureSessionBinding: async () => { events.push('task'); return new Promise(() => {}) } },
  }
  const execute = new Function('serverConnections', 'afterPaint', 'sessionHistoryReader', 'canReusePaintedPage',
    'loadRestoredSessionTranscript', 'seedCachedSessionTranscript',
    'replaceHydratedMessages', 'startupTranscript', 'INITIAL_HISTORY_TURNS', 'isSessionBusyStatus',
    'runHost', 'checkoutPlace', 'checkoutGit', 'projectHome', 'runDirectoryName', 'homeHost', 'fitTranscriptToWatch',
    `${hydration}\nreturn hydrateTab;`)
  const hydrate = execute({ presenceOf: () => 'present' }, () => options.paintPending, {
      hasPrefetched: () => true,
      open: async () => ({ messages: [], ...options.page }),
      consumeOrLoad: async () => ({ messages: [], ...options.page }),
    }, () => false,
    async () => ({ messages: [{ content: 'ready' }], planIds: [] }),
    () => ({ page: null }),
    (target: { messages: Array<{ content: string }> }, messages: Array<{ content: string }>) => { target.messages.push(...messages); events.push('history') },
    { markApplied() {} }, 200, () => false, runHost, checkoutPlace, checkoutGit, projectHome, runDirectoryName, homeHost, async () => {})
  return { session, done: hydrate(context, { tabId: 'tab', agentSessionId: 'thread', provider: 'codex', location }) as Promise<boolean> }
}

// docs/plans/running-turn-open.md: the watch of a restored tab travels beside its
// history page. Its events are held, so none applies before the page does.
test('restored history paints before any live event and before secondary metadata, with a stale-tab guard', async () => {
  for (const replaceTab of [false, true]) {
    let paint!: () => void
    const paintPending = new Promise<void>((resolve) => { paint = resolve })
    const events: string[] = []
    let selected: unknown
    const { session, done } = restoreTab({ page: {}, watch: Promise.resolve({}), events, paintPending, selected: () => selected })
    selected = session
    await done
    expect(session.loadingHistory).toBe(false)
    expect(events).toEqual(['hold', 'watch', 'history', 'release'])
    if (replaceTab) selected = { ...session, id: 'replacement' }
    paint()
    await Promise.resolve()
    expect(events).toEqual(replaceTab ? ['hold', 'watch', 'history', 'release'] : ['hold', 'watch', 'history', 'release', 'git', 'task'])
  }
})

test('a restored page that leaves out a running turn paints only with the replay of that turn', async () => {
  let answerWatch!: () => void
  const watch = new Promise<{ runningTurnStartedAt?: number }>((resolve) => { answerWatch = () => resolve({ runningTurnStartedAt: 1_000 }) })
  const events: string[] = []
  let selected: unknown
  const { session, done } = restoreTab({ page: { runningTurnStartedAt: 1_000 }, watch, events, paintPending: new Promise(() => {}), selected: () => selected })
  selected = session
  for (let i = 0; i < 10; i++) await Promise.resolve()
  // The page is in hand, but the turn it left out is not: nothing paints yet.
  expect(events).toEqual(['hold', 'watch'])
  answerWatch()
  await done
  // The held replay applies right after the page, in the same step.
  expect(events.slice(0, 4)).toEqual(['hold', 'watch', 'history', 'release'])
})

function loadMaterializeStartupTranscript(dependencies: {
  page: unknown; cached?: unknown; transcript: unknown; marks: string[]; requested?: unknown[]
}) {
  const source = readFileSync(new URL('../../packages/workspace-ui/src/contexts/workspace/startup-session.ts', import.meta.url), 'utf8')
  const compiled = transpiler.transformSync(source.replace(/^import .*\n/gm, '')).replaceAll('export ', '')
  return new Function('sessionHistoryReader', 'sessionHistoryCache', 'INITIAL_HISTORY_TURNS',
    'materializeSessionTranscript', 'startupTranscript', 'checkoutGit', 'checkoutPlace', 'runHost', 'runDirectoryName',
    `${compiled}\nreturn materializeStartupTranscript;`)(
      { peekPrefetched: (_api: unknown, request: unknown) => { dependencies.requested?.push(request); return dependencies.page } },
      { getSync: () => dependencies.cached ?? null },
      200, () => dependencies.transcript, { markApplied: (tabId: string) => dependencies.marks.push(tabId) },
      checkoutGit, checkoutPlace, runHost, runDirectoryName,
    )
}

test.each([false, true])('first render keeps the loading state unless startup history is ready (%s)', (isReady) => {
  const page = { messages: [], before: 'older' }
  const messages = [{ role: 'user', content: 'restored transcript' }]
  const location = folderLocation({ serverId: 'local', path: '/repo' })
  const session = { run: { location }, messages: [], loadingHistory: true, historyCursor: null }
  const marks: string[] = []
  const requested: unknown[] = []
  const materialize = loadMaterializeStartupTranscript({
    page: isReady ? page : undefined, transcript: { messages, before: 'older', truncated: true }, marks, requested,
  })
  const context = {
    activeTabId: 'active', sessionFor: () => session, apiFor: () => ({}), ctxFor: () => ({}),
    eventReducer: { rebuildAgentConversations() {} }, lifecycle: { recomputeChangedFiles() {}, reconcileQueuedPrompts() {} },
  }
  materialize(context, { tabs: [{ tabId: 'active', agentSessionId: 'thread', provider: 'codex', location }] })
  expect(requested).toEqual([{
    sessionId: 'thread', projectPath: '/repo', provider: 'codex',
    turnLimit: 200, deferArtifactHtml: true, replyLayout: true,
  }])
  expect(session.messages).toEqual(isReady ? messages : [])
  expect(session.loadingHistory).toBe(!isReady)
  expect(session.historyCursor).toBe(isReady ? 'older' : null)
  expect(marks).toEqual(isReady ? ['active'] : [])
})
