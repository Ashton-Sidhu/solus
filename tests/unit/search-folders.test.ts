import { describe, expect, test } from 'bun:test'
import type { SessionFolder } from '@solus/contracts/codebases'
import type { CodebaseHostMembers } from '@solus/workspace-ui/contexts/codebases/codebases.store.svelte'
import { folderOfPath, otherSearchFolders, searchFolders } from '@solus/workspace-ui/lib/search-folders'

function folder(path: string, granted = true): SessionFolder {
  return { path, name: path.split('/').pop()!, state: 'git', repositoryPath: path, source: granted ? 'codebase' : 'observed', granted }
}

function hostMembers(serverId: string, roots: { path: string; found?: string[] }[]): CodebaseHostMembers {
  return {
    installationId: `install-${serverId}`,
    serverId,
    label: serverId,
    presence: 'ready',
    state: 'ready',
    isStale: false,
    error: null,
    roots: roots.map(({ path, found = [] }) => ({
      root: { installationId: `install-${serverId}`, path },
      member: null,
      found: found.map((each) => ({ path: each, name: each, state: 'git', repositoryKey: null, rootPath: path, discovered: true, hasCommit: true, submodule: false })),
      suggestions: [],
    })),
  } as CodebaseHostMembers
}

describe('the folders that a session search reads', () => {
  test('a started session searches the folders its host granted, never one Solus only observed', () => {
    // WHY: the host resolves the session's folders at each turn (worktrees in a
    // task folder included). An observed folder was not granted to the agent,
    // so a mention there would name a file the agent may not touch.
    const folders = [folder('/work/api'), folder('/tmp/scratch', false)]
    expect(otherSearchFolders(folders, true, [hostMembers('a', [{ path: '/code/web' }])], 'a')).toEqual(['/work/api'])
  })

  test('a draft searches its codebase on the run host only, with the repositories found in a container', () => {
    // WHY: a draft has no session folders yet. Each host indexes only its own
    // disk, so a root on another host must not be sent to the run host.
    const codebase = [
      hostMembers('a', [{ path: '/code/web' }, { path: '/code/libs', found: ['/code/libs/ui'] }]),
      hostMembers('b', [{ path: '/srv/api' }]),
    ]
    expect(otherSearchFolders([], false, codebase, 'a')).toEqual(['/code/web', '/code/libs', '/code/libs/ui'])
    expect(otherSearchFolders([], false, codebase, 'b')).toEqual(['/srv/api'])
    expect(otherSearchFolders([], false, codebase, undefined)).toEqual([])
  })

  test('the working directory is first and no folder is searched twice', () => {
    // WHY: the host boosts the matches of the first root. It must be the working directory.
    expect(searchFolders('/code/web', ['/code/api', '/code/web', '/code/api'])).toEqual(['/code/web', '/code/api'])
    expect(searchFolders(undefined, ['/code/api'])).toEqual([])
  })

  test('a result opens in the first folder that holds it, the working directory first', () => {
    // WHY: the Files pane shows one folder. A file of another folder must open
    // there, and a working directory inside a container root keeps its own pane.
    const folders = ['/code/libs/ui', '/code/web', '/code/libs']
    expect(folderOfPath(folders, '/code/libs/ui/button.ts')).toBe('/code/libs/ui')
    expect(folderOfPath(folders, '/code/libs/core/a.ts')).toBe('/code/libs')
    expect(folderOfPath(folders, '/elsewhere/a.ts')).toBeUndefined()
  })
})
