import { describe, expect, mock, test } from 'bun:test'
import { COPIED_FILES_MAX_TOTAL_BYTES, type CopiedProjectFile, type IgnoredProjectFile } from '@solus/contracts/types'
import type { CodebaseMember } from '@solus/contracts/codebases'
import type { CodebaseHostMembers } from '@solus/workspace-ui/contexts/codebases/codebases.store.svelte'
import { singleHostServerConnections } from './helpers/server-connections-mock'

mock.module('@solus/client-core/server-connections', () => ({ serverConnections: singleHostServerConnections() }))
const { copiedProjectFiles, dispatchCodebase, fitCopiedFiles } = await import('@solus/workspace-ui/components/servers/run-on')
const { copiedFilesRepositories, includeChanges, initialSelection } = await import('@solus/workspace-ui/components/servers/lib/copied-files')
const { copiedFilesAnchor } = await import('@solus/workspace-ui/components/codebases/lib/codebase-view')
const { dispatchTo, folderLocation } = await import('@solus/workspace-ui/contexts/workspace/run-location')

const file = (path: string, included = false, byteLength = 10): IgnoredProjectFile => ({ path, byteLength, included })

describe('what the copied files list starts with', () => {
  test('a project with a .worktreeinclude shows exactly what it names', () => {
    // WHY: the boxes are the file. Suggesting more here would make a Save
    // change the file without the person asking.
    const files = [file('.env', false), file('dev.log', true)]
    expect([...initialSelection(files, true)]).toEqual(['dev.log'])
  })

  test('a project without one suggests its env files, and none too large to copy', () => {
    // WHY: env files are what a fresh clone almost always lacks to run.
    const files = [file('.env'), file('apps/site/.dev.vars'), file('.envrc'), file('.env.big', false, 2 * 1024 * 1024), file('dev.log')]
    expect([...initialSelection(files, false)].sort()).toEqual(['.envrc', '.env', 'apps/site/.dev.vars'].sort())
  })

  test('Save writes only the boxes that differ from the file', () => {
    const files = [file('.env', true), file('.env.local', false), file('dev.log', false)]
    expect(includeChanges(files, new Set(['.env.local']))).toEqual([
      { path: '.env', included: false },
      { path: '.env.local', included: true },
    ])
  })
})

describe('the files a Run on send carries', () => {
  const home = { serverId: 'laptop', path: '/Users/dev/solus' }
  const sent: CopiedProjectFile[] = [{ path: '.env', contentBase64: 'QT0x' }]

  test('they are read from the project home, not from the host the run goes to', async () => {
    // WHY: the clone does not exist yet; the files live in the checkout it copies.
    const asked: string[] = []
    const run = { location: dispatchTo(folderLocation(home), 'studio', 'github.com/solus-sh/solus') }
    const files = await copiedProjectFiles(run, (serverId) => ({
      readWorktreeIncludedFiles: async (cwd: string) => {
        asked.push(`${serverId}:${cwd}`)
        return sent
      },
    }))
    expect(asked).toEqual(['laptop:/Users/dev/solus'])
    expect(files).toEqual(sent)
  })

  test('a home host that cannot answer sends no files rather than stopping the send', async () => {
    // WHY: copied files help the run; they must never be the reason it does not start.
    const run = { location: dispatchTo(folderLocation(home), 'studio', 'github.com/solus-sh/solus') }
    const files = await copiedProjectFiles(run, () => ({
      readWorktreeIncludedFiles: async () => { throw new Error('offline') },
    }))
    expect(files).toEqual([])
  })
})

describe('the codebase a Run on send carries', () => {
  const home = { serverId: 'laptop', path: '/Users/dev/solus' }
  const run = { location: dispatchTo(folderLocation(home), 'studio', 'github.com/solus-sh/solus') }
  const member = (name: string, overrides: Partial<CodebaseMember> = {}): CodebaseMember => ({
    path: `/Users/dev/${name}`, name, state: 'git', repositoryKey: `github.com/solus-sh/${name}`,
    rootPath: `/Users/dev/${name}`, discovered: false, hasCommit: true, submodule: false, ...overrides,
  })

  test('copies each other member with a remote, and names the ones that stay', async () => {
    // WHY: the person configures nothing: the codebase goes with the work, and
    // the card can say which folders could not come.
    const members = [
      member('solus'),
      member('solus-cloud'),
      member('notes', { state: 'plain', repositoryKey: null }),
      member('scratch', { repositoryKey: null }),
      member('vendored', { submodule: true }),
      member('gone', { state: 'missing' }),
    ]
    const read: string[] = []
    const result = await dispatchCodebase(run, 'codebase-1', [], (serverId) => ({
      codebaseMembers: async () => { read.push(serverId); return members },
      readWorktreeIncludedFiles: async (cwd: string) => cwd.endsWith('solus-cloud') ? [{ path: '.dev.vars', contentBase64: 'QT0x' }] : [],
    }))
    expect(read).toEqual(['laptop'])
    expect(result.members).toEqual([
      { name: 'solus-cloud', repository: { cloneUrl: 'https://github.com/solus-sh/solus-cloud.git', files: [{ path: '.dev.vars', contentBase64: 'QT0x' }] } },
      { name: 'notes', repository: null },
      { name: 'scratch', repository: null },
    ])
  })

  test('a run with no codebase, or a home host that cannot answer, copies only its repository', async () => {
    // WHY: the codebase helps the run; reading it must never stop the send.
    const offline = () => ({
      codebaseMembers: async () => { throw new Error('offline') },
      readWorktreeIncludedFiles: async () => [],
    })
    expect((await dispatchCodebase(run, null, [], offline)).members).toEqual([])
    expect((await dispatchCodebase(run, 'codebase-1', [], offline)).members).toEqual([])
  })

  test('all repositories share one limit, and the working repository keeps its files first', () => {
    // WHY: one send carries every file in its prompt; the host refuses a larger one.
    const half = 'A'.repeat(Math.ceil(COPIED_FILES_MAX_TOTAL_BYTES / 3) * 2)
    const working = [{ path: '.env', contentBase64: half }]
    const other = [{ path: 'big', contentBase64: half + 'AAAA' }, { path: 'small', contentBase64: 'QT0x' }]
    expect(fitCopiedFiles([working, other])).toEqual([working, [{ path: 'small', contentBase64: 'QT0x' }]])
  })
})

describe('the repositories the copied files dialog edits', () => {
  const member = (name: string, overrides: Partial<CodebaseMember> = {}): CodebaseMember => ({
    path: `/Users/dev/${name}`, name, state: 'git', repositoryKey: `github.com/solus-sh/${name}`,
    rootPath: `/Users/dev/${name}`, discovered: false, hasCommit: true, submodule: false, ...overrides,
  })
  const host = (members: CodebaseMember[], presence: CodebaseHostMembers['presence'] = 'ready'): CodebaseHostMembers => ({
    installationId: 'laptop-installation', serverId: 'laptop', label: 'Laptop', presence, state: 'ready', isStale: false, error: null,
    roots: members.map((one) => ({ root: { installationId: 'laptop-installation', path: one.path, name: one.name }, member: one, found: [], suggestions: [] })),
  })

  test('the project comes first, then each other repository that Run on copies', () => {
    // WHY: the dialog must edit exactly what Run on carries: the same members, no more.
    const hosts = [host([member('notes', { state: 'plain', repositoryKey: null }), member('solus-cloud'), member('solus')])]
    expect(copiedFilesRepositories(hosts, 'laptop', '/Users/dev/solus')).toEqual([
      { name: 'solus', cwd: '/Users/dev/solus' },
      { name: 'solus-cloud', cwd: '/Users/dev/solus-cloud' },
    ])
  })

  test('a project with no codebase has one section', () => {
    expect(copiedFilesRepositories([], 'laptop', '/Users/dev/solus')).toEqual([{ name: 'solus', cwd: '/Users/dev/solus' }])
  })

  test('Settings opens it from a host only when that host can answer and has a repository to copy', () => {
    expect(copiedFilesAnchor(host([member('notes', { state: 'plain', repositoryKey: null }), member('api')]))).toBe('/Users/dev/api')
    expect(copiedFilesAnchor(host([member('api')], 'away'))).toBeNull()
    expect(copiedFilesAnchor(host([member('notes', { state: 'plain', repositoryKey: null })]))).toBeNull()
  })
})
