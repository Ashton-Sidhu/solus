import { beforeAll, expect, mock, test } from 'bun:test'
import type { Session, WatchSessionResult } from '@solus/contracts/types'
import { folderLocation } from '@solus/workspace-ui/contexts/workspace/run-location'

mock.module('@solus/workspace-ui/lib/analytics', () => ({
  identifyInstallation: () => {},
  initAnalytics: () => {},
  registerSuperProps: () => {},
  setAnalyticsEnabled: () => {},
  track: () => {},
}))

let applyWatchReply: (this: unknown, session: Session, watched: WatchSessionResult) => void

beforeAll(async () => {
  // The workspace module reads the Svelte runes when it loads.
  ;(globalThis as unknown as { $derived: unknown }).$derived = Object.assign(<T>(value: T) => value, { by: <T>(read: () => T) => read() })
  ;(globalThis as unknown as { $effect: unknown }).$effect = Object.assign(() => {}, { pre: () => {}, root: () => () => {} })
  ;(globalThis as unknown as { $state: unknown }).$state = Object.assign(<T>(value: T) => value, { raw: <T>(value: T) => value, snapshot: <T>(value: T) => value })
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: class { volume = 1 } })
  Object.defineProperty(globalThis, 'CustomEvent', { configurable: true, value: class { constructor(_name: string, _options?: unknown) {} } })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, removeItem: () => {}, setItem: () => {} } })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      addEventListener: () => {},
      documentElement: { classList: { contains: () => false, toggle: () => {} } },
      hasFocus: () => true,
      removeEventListener: () => {},
      visibilityState: 'visible',
    },
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: () => {},
      dispatchEvent: () => true,
      matchMedia: () => ({ addEventListener: () => {}, matches: false, removeEventListener: () => {} }),
      removeEventListener: () => {},
    },
  })
  const { WorkspaceContext } = await import('@solus/workspace-ui/contexts/workspace/workspace.context.svelte')
  applyWatchReply = WorkspaceContext.prototype.applyWatchReply as unknown as typeof applyWatchReply
})

test('a watch reply gives the session its questions, folders, and codebase', () => {
  // WHY: this is the one way a client learns a session's folders and codebase when it
  // opens it (bootstrap, open, and running-turn fit). Events only carry later changes.
  const session = {
    id: 'session-1',
    questionQueue: [],
    sessionFolders: [],
    run: { location: folderLocation({ serverId: 'local', path: '/code/web' }) },
  } as unknown as Session
  const codebases: string[] = []
  const workspace = {
    eventReducer: { applySessionCodebase: (_session: Session, codebaseId: string) => codebases.push(codebaseId) },
  }
  const folder = { path: '/code/api', name: 'api', state: 'git' as const, repositoryPath: '/code/api', source: 'codebase' as const, granted: true }
  const question = { questionId: 'q-1' } as NonNullable<WatchSessionResult['pendingQuestions']>[number]
  applyWatchReply.call(workspace, session, { pendingQuestions: [question], sessionFolders: [folder], codebase: { codebaseId: 'cb-1', name: 'Solus' } })
  applyWatchReply.call(workspace, session, { pendingQuestions: [question] })
  expect(session.sessionFolders).toEqual([folder])
  expect(session.questionQueue).toEqual([question])
  expect(codebases).toEqual(['cb-1'])
})
