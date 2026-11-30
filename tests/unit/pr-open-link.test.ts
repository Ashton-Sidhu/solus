import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { IpcContext } from '@solus/contracts/types'
import type { PrReviewTarget } from '@solus/contracts/providers'

/**
 * A pull request link opens its review at once. The click must not wait on
 * the code host: the pane appears first and fills when the review target
 * lands. What the client already knows decides the rest — a link to a
 * repository this project does not read goes to the browser without asking
 * the host, and a pull request the host refuses closes and opens its page.
 */

mock.module('@solus/workspace-ui/lib/analytics', () => ({ track: () => {} }))
mock.module('svelte-sonner', () => ({ toast: Object.assign(() => '', { success: () => '', error: () => '', dismiss: () => {} }) }))

const previousState = (globalThis as unknown as { $state?: unknown }).$state
const previousWindow = (globalThis as unknown as { window?: unknown }).window
const openedExternally: string[] = []
let PrReviewActions: typeof import('@solus/workspace-ui/contexts/workspace/pr-review-actions')['PrReviewActions']

beforeAll(async () => {
  ;(globalThis as unknown as { $state: unknown }).$state = Object.assign(
    <T>(value: T) => value,
    { snapshot: <T>(value: T) => value, raw: <T>(value: T) => value },
  )
  ;({ PrReviewActions } = await import('@solus/workspace-ui/contexts/workspace/pr-review-actions'))
  // `localApi` reads the bridge at call time, so it is stubbed only after the
  // import: modules loaded above probe a real window when it exists.
  ;(globalThis as unknown as { window: unknown }).window = {
    solus: { openExternal: (url: string) => { openedExternally.push(url) } },
  }
})

afterAll(() => {
  if (previousState === undefined) delete (globalThis as unknown as { $state?: unknown }).$state
  else (globalThis as unknown as { $state: unknown }).$state = previousState
  if (previousWindow === undefined) delete (globalThis as unknown as { window?: unknown }).window
  else (globalThis as unknown as { window: unknown }).window = previousWindow
})

beforeEach(() => {
  openedExternally.length = 0
})

const LINK = 'https://github.com/owner/repo/pull/7'
const OTHER_LINK = 'https://github.com/elsewhere/tool/pull/3'

const OTHER_CHECKOUT = { session: { projectPath: '/code/tool', workingDirectory: '/code/tool' } } as IpcContext

function harness(opts: { projectRepository?: string | null; reading?: Array<{ checkoutContext?: IpcContext; hostContext: IpcContext }> } = {}) {
  const events: string[] = []
  const opened: Array<string | undefined> = []
  let answer!: { resolve: (target: PrReviewTarget) => void; reject: (error: Error) => void }
  const ctx = { session: { projectPath: '/code/repo', workingDirectory: '/code/repo' } } as IpcContext
  const project = {
    repositoryKey: opts.projectRepository === undefined ? 'github.com/owner/repo' : opts.projectRepository,
    prFor: () => undefined,
    get: () => ({ prefetchActivity: () => events.push('prefetch') }),
  }
  const workspace = {
    ctx,
    serverIdForContext: () => 'local',
    apiForContext: () => ({}),
    ctxForDirectory: () => ctx,
    pullRequests: {
      view: { tab: 'activity' },
      projects: { at: () => project, get: () => project, projectsReading: () => opts.reading ?? [] },
    },
    router: {
      navigate: (ref: { params: { number: number; cwd?: string } }) => {
        opened.push(ref.params.cwd)
        events.push(`navigate:${ref.params.number}`)
      },
      resolve: () => {
        events.push('resolve')
        return new Promise<PrReviewTarget>((resolve, reject) => { answer = { resolve, reject } })
      },
      dropResolved: () => events.push('drop'),
      closeSurfacesWhere: () => events.push('close'),
    },
  }
  const actions = new PrReviewActions(workspace as never)
  return { actions, events, opened, ctx, answer: () => answer }
}

describe('opening a pull request link', () => {
  test('the pane opens before the code host answers', async () => {
    const { actions, events, answer } = harness()
    const open = actions.openPullRequest({ number: 7, url: LINK })

    expect(events).toEqual(['navigate:7', 'prefetch', 'resolve'])
    answer().resolve({ number: 7 } as PrReviewTarget)
    await open
    expect(openedExternally).toEqual([])
  })

  test('opening the Diff tab does not start an Activity read', async () => {
    const { actions, events, answer } = harness()
    const open = actions.openPullRequest({ number: 7, url: LINK }, { tab: 'diff' })
    expect(events).toEqual(['navigate:7', 'resolve'])
    answer().resolve({ number: 7 } as PrReviewTarget)
    await open
  })

  test('the project that reads the link\'s repository opens it', async () => {
    const { actions, opened, answer } = harness()
    const open = actions.openPullRequest({ number: 7, url: LINK })
    answer().resolve({ number: 7 } as PrReviewTarget)
    await open
    expect(opened).toEqual(['/code/repo'])
  })

  // WHY: the focused tab is often another project. The link still names its
  // pull request exactly, so Solus opens it rather than sending it away.
  test('a link to a repository this project does not read opens in Solus by its repository', async () => {
    const { actions, events, opened, answer } = harness()
    const open = actions.openPullRequest({ number: 3, url: OTHER_LINK })
    answer().resolve({ number: 3 } as PrReviewTarget)
    await open

    expect(events).toEqual(['navigate:3', 'prefetch', 'resolve'])
    expect(opened).toEqual(['github.com/elsewhere/tool'])
    expect(openedExternally).toEqual([])
  })

  // WHY: a checkout gives the review its source actions, so a project that
  // reads the repository is a better home than the repository alone.
  test('a link opens in a project on that host that reads its repository', async () => {
    const { actions, opened, answer } = harness({
      reading: [{ hostContext: OTHER_CHECKOUT, checkoutContext: OTHER_CHECKOUT }],
    })
    const open = actions.openPullRequest({ number: 3, url: OTHER_LINK })
    answer().resolve({ number: 3 } as PrReviewTarget)
    await open
    expect(opened).toEqual(['/code/tool'])
  })

  test('a project the caller names, before it knows its repository, is the host\'s to check', async () => {
    const { actions, events, opened, ctx, answer } = harness({ projectRepository: null })
    const open = actions.openPullRequest({ number: 3, url: OTHER_LINK }, { ctx })
    expect(opened).toEqual(['/code/repo'])

    expect(events[0]).toBe('navigate:3')
    answer().reject(new Error('This link belongs to elsewhere/tool, not owner/repo'))
    await open
    expect(events).toContain('close')
    expect(openedExternally).toEqual([OTHER_LINK])
  })

  test('a pull request the host refuses closes its pane and opens its page', async () => {
    const { actions, events, answer } = harness()
    const open = actions.openPullRequest({ number: 7, url: LINK })
    answer().reject(new Error('Resource not accessible by integration'))
    await open

    expect(events).toEqual(['navigate:7', 'prefetch', 'resolve', 'drop', 'close'])
    expect(openedExternally).toEqual([LINK])
  })
})

describe('opening a pull request of a project that is not focused', () => {
  // WHY: the session sidebar and the Git section open a pull request in the
  // session's own project, while the focused tab can be another project. A
  // pull request with the same number there is a different pull request: it
  // must not give its repository or its page to this one.
  test('reads what it already knows from the project it opens in, not the focused one', async () => {
    const events: string[] = []
    let answer!: (target: PrReviewTarget) => void
    const focusedCtx = { session: { projectPath: '/code/focused', workingDirectory: '/code/focused' } } as IpcContext
    const sessionCtx = { session: { projectPath: '/code/repo', workingDirectory: '/code/repo' } } as IpcContext
    const focusedProject = {
      repositoryKey: 'github.com/elsewhere/tool',
      prFor: () => ({ number: 3, url: OTHER_LINK, baseRepo: { host: 'github.com', owner: 'elsewhere', repo: 'tool' } }),
      get: () => ({ prefetchActivity: () => {} }),
    }
    const sessionProject = {
      repositoryKey: 'github.com/owner/repo',
      prFor: () => undefined,
      get: () => ({ prefetchActivity: () => {} }),
    }
    const projectAt = (_serverId: string, scope: string) => (scope === '/code/focused' ? focusedProject : sessionProject)
    const workspace = {
      ctx: focusedCtx,
      serverIdForContext: () => 'local',
      apiForContext: () => ({}),
      ctxForDirectory: () => sessionCtx,
      pullRequests: { view: { tab: 'activity' }, projects: { at: projectAt, get: projectAt } },
      router: {
        navigate: (ref: { params: { number: number } }) => events.push(`navigate:${ref.params.number}`),
        resolve: () => new Promise<PrReviewTarget>((resolve) => { answer = resolve }),
        dropResolved: () => {},
        closeSurfacesWhere: () => {},
      },
    }
    const actions = new PrReviewActions(workspace as never)
    const open = actions.openPullRequest({ number: 3 }, { ctx: sessionCtx })

    expect(openedExternally).toEqual([])
    expect(events).toEqual(['navigate:3'])
    answer({ number: 3 } as PrReviewTarget)
    await open
  })
})

describe('resting the pointer on a pull request link', () => {
  test('reads the review target without opening a pane or reading Activity', () => {
    const { actions, events } = harness()
    actions.warmPullRequest({ number: 7, url: LINK })

    expect(events).toEqual(['resolve'])
  })

  test('reads a link of another repository by that repository', () => {
    const { actions, events } = harness()
    actions.warmPullRequest({ number: 3, url: OTHER_LINK })

    expect(events).toEqual(['resolve'])
  })
})
