import { describe, expect, test } from 'bun:test'
import type { ProjectEntry, Session } from '@solus/contracts/types'
import {
  autocompleteSessionChangedFiles,
  resolveAutocompleteScope,
  projectReferenceScope,
  otherProjects,
} from '@solus/workspace-ui/components/editor/autocomplete-scope'
import { dispatchTo, folderLocation, newChatLocation } from '@solus/workspace-ui/contexts/workspace/run-location'

function workspace(sessions: Record<string, Partial<Session>>) {
  return {
    activeTabId: 'local-tab',
    sessionFor: (tabId: string) => sessions[tabId] as Session | undefined,
  }
}

describe('autocomplete scope', () => {
  test("a tab-bound composer searches the agent's worktree checkout", () => {
    // WHY: the project root and worktree can contain different files; references
    // must describe the filesystem the agent will actually read.
    const scope = resolveAutocompleteScope(
      workspace({
        'remote-tab': {
          run: {
            location: folderLocation({ serverId: 'remote-server', path: '/projects/solus' }, {
              git: {
                repoRoot: '/projects/solus',
                branch: 'feature',
                targetBranch: 'main',
                worktreePath: '/projects/solus/.git/solus/worktrees/feature',
              },
            }),
          } as Session['run'],
        },
      }),
      '/projects/solus',
      'remote-tab',
      'remote-server',
    )

    expect(scope).toEqual({
      tabId: 'remote-tab',
      serverId: 'remote-server',
      workingDirectory: '/projects/solus/.git/solus/worktrees/feature',
    })
  })

  test('a non-active owner tab remains the RPC routing target', () => {
    // WHY: tabs may belong to different hosts even when their absolute project
    // paths are identical, so active-tab routing can query the wrong machine.
    const scope = resolveAutocompleteScope(
      workspace({
        'remote-tab': {
          run: { location: folderLocation({ serverId: 'remote-server', path: '/projects/solus' }) } as Session['run'],
        },
      }),
      '/projects/solus',
      'remote-tab',
    )

    expect(scope.tabId).toBe('remote-tab')
    expect(scope.serverId).toBe('remote-server')
    expect(scope.workingDirectory).toBe('/projects/solus')
  })

  test('a detached editor keeps its explicit directory on the active host', () => {
    // WHY: task and automation editors are project-scoped rather than bound to
    // a chat worktree; an unrelated active session must not replace their cwd.
    const scope = resolveAutocompleteScope(
      workspace({
        'local-tab': {
          run: {
            location: folderLocation({ serverId: 'local', path: '/projects/other' }, {
              git: {
                repoRoot: '/projects/other',
                branch: 'other',
                targetBranch: 'main',
                worktreePath: '/projects/other/.git/solus/worktrees/other',
              },
            }),
          } as Session['run'],
        },
      }),
      '/projects/tasks',
      undefined,
    )

    expect(scope).toEqual({
      tabId: 'local-tab',
      serverId: undefined,
      workingDirectory: '/projects/tasks',
    })
  })

  test('a remote draft routes file search to its selected host before it has a tab', () => {
    // WHY: selecting a remote host happens before dispatch. The remote
    // worktree path does not exist on the client or on the active tab's host.
    const scope = resolveAutocompleteScope(
      workspace({}),
      '/remote/solus/.git/solus/worktrees/feature',
      undefined,
      'remote-server',
    )

    expect(scope).toEqual({
      tabId: 'local-tab',
      serverId: 'remote-server',
      workingDirectory: '/remote/solus/.git/solus/worktrees/feature',
    })
  })

  test('a new-session draft does not inherit changed files from the active session', () => {
    // WHY: the active tab can route autocomplete to its host, but the draft has
    // no session content yet and must not show "Open in this session" for it.
    const currentSession = {
      sessionChangedFiles: ['src/current-session.ts'],
    } as Session
    const currentWorkspace = workspace({ 'local-tab': currentSession })
    const scope = resolveAutocompleteScope(
      currentWorkspace,
      '/projects/new-draft',
      undefined,
    )

    expect(scope).toEqual({
      tabId: 'local-tab',
      serverId: undefined,
      workingDirectory: '/projects/new-draft',
    })
    expect(
      autocompleteSessionChangedFiles({ 'current-session': currentSession }, undefined),
    ).toEqual([])
  })

  test('changed-file suggestions are owned by a session id, not a tab id', () => {
    // WHY: several tabs can show one session, and closing a tab must not change
    // the session content that autocomplete offers.
    const currentSession = {
      sessionChangedFiles: ['src/session-owned.ts'],
    } as Session

    expect(
      autocompleteSessionChangedFiles({ 'session-1': currentSession }, 'session-1'),
    ).toEqual(['src/session-owned.ts'])
    expect(
      autocompleteSessionChangedFiles({ 'session-1': currentSession }, 'tab-1'),
    ).toEqual([])
  })
})

test('a draft that copies a checkout looks for project references on its run host', () => {
  const location = folderLocation({ serverId: 'source', path: '/code/app' })
  expect(projectReferenceScope({ location })).toEqual({
    serverId: 'source',
    excludedPaths: ['/code/app'],
  })
  const clone = dispatchTo(location, 'runner', 'github.com/acme/app')
  expect(projectReferenceScope({ location: clone })).toEqual({
    serverId: 'runner',
    excludedPaths: [],
  })
})

test('projectless drafts use their run host and omit placeholders and the current folder', () => {
  expect(projectReferenceScope({ location: newChatLocation('remote') })).toEqual({
    serverId: 'remote',
    excludedPaths: [],
  })

  const project = (path: string): ProjectEntry => ({
    path, key: path, folderName: path, addedAt: '', lastUsedAt: '', repositoryKey: null,
  })
  expect(otherProjects([
    project('C:/code/current'),
    project('C:/code/other project'),
    project('/data/solus-chats/scratch'),
    project('~'),
  ], ['c:/code/CURRENT/']).map(({ path }) => path)).toEqual(['C:/code/other project'])
})
