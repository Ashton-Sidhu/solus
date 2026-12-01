import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PullRequest } from '@solus/contracts/providers'
import { encodePathAsFolder } from '@solus/contracts/types'
import type { AgentToolContext } from '@solus/server/execution/agents/tools/agent-tool'
import { withWorkspaceToolAuthority } from '@solus/server/admission/workspace-tool-authority'
import { sessionsOfPullRequest, linkSessionPullRequest } from '@solus/server/data/sessions/session-pull-requests'
import { upsertSessionRecord } from '@solus/server/data/sessions/session-records'
import { createWorkspaceOperations } from '@solus/server/data/workspace/service'
import { installWorkspaceToolOperations } from '@solus/server/data/workspace/tool-context'
import { getDatabase } from '@solus/server/db/database'
import { installPullRequestToolHost, pullRequestTools } from '@solus/server/execution/agents/tools/pull-request-tools'
import { actAsHostForTests } from '@solus/server/execution/seats/acting-identity'
import * as gitExec from '@solus/server/git/exec'
import { hostUserKey } from '@solus/server/host/host-user'
import { GitHubProvider } from '@solus/server/providers/github/provider'
import { ShareManager } from '@solus/server/sharing/share-manager'
import { TEST_HANDLER_CTX } from './helpers/handler-ctx'
import { runToolClient } from './helpers/run-tool-client'

const repo = { host: 'github.com', owner: 'acme', repo: 'app' }
const repository = 'github.com/acme/app'
const input = { title: 'Open the PR', body: '' }
const cleanups: Array<() => void | Promise<void>> = []
let nextNumber = 0

actAsHostForTests()

afterEach(async () => {
  mock.restore()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function fixture({
  existing = false, race = false, canLabel = true, labelError = false, restricted = false,
  provider = 'codex', sibling = false, fork = false, needsPush = false,
}: {
  existing?: boolean; race?: boolean; canLabel?: boolean; labelError?: boolean; restricted?: boolean
  provider?: AgentToolContext['provider']; sibling?: boolean; fork?: boolean; needsPush?: boolean
} = {}) {
  const number = ++nextNumber
  const sessionId = `create-labels-${number}`
  const url = `https://github.com/acme/app/pull/${number}`
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'solus-pr-create-')))
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
  const cwd = join(directory, 'session checkout')
  mkdirSync(cwd)
  const git = (...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' })
  git('init', '-b', 'feature')
  git('config', 'protocol.https.allow', 'never')
  git('remote', 'add', 'origin', fork ? 'https://github.com/fork/app.git' : 'https://github.com/acme/app.git')
  if (fork) git('remote', 'add', 'upstream', 'https://github.com/acme/app.git')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', 'commit', '--allow-empty', '-m', 'Start')
  git('update-ref', 'refs/remotes/origin/feature', 'HEAD')
  git('branch', '--set-upstream-to=origin/feature')
  git('branch', 'unchecked/nested')
  const siblingPath = join(directory, 'sibling checkout')
  const siblingGit = (...args: string[]) => execFileSync('git', args, { cwd: siblingPath, stdio: 'pipe' })
  if (sibling) {
    git('worktree', 'add', '-b', 'stack/layer', siblingPath)
    if (!needsPush) {
      siblingGit('update-ref', 'refs/remotes/origin/stack/layer', 'HEAD')
      siblingGit('branch', '--set-upstream-to=origin/stack/layer')
    }
  }

  const push = mock(async (_args: string[], _cwd: string) => '')
  const runGit = gitExec.runAsync
  spyOn(gitExec, 'runAsync').mockImplementation((bin, args, folder, options) =>
    bin === 'git' && args[0] === 'push' ? push(args, folder) : runGit(bin, args, folder, options))

  const pr: PullRequest = {
    number, url, title: input.title, headSha: 'head', baseSha: 'base', baseRepo: repo,
    headRepo: { owner: fork ? 'fork' : repo.owner, repo: repo.repo, isFork: fork }, author: 'dev', authorAvatarUrl: '',
    state: 'open', createdAt: '', updatedAt: '', draft: false, labels: [{ name: 'keep', color: 'fff' }],
    additions: 0, deletions: 0, body: input.body, baseRef: 'main', headRef: sibling ? 'stack/layer' : 'feature',
    changedFiles: null, mergeable: null, mergeStateStatus: null,
    capabilities: {
      diff: false, diffFileContents: false, inlineComments: false, threadReplies: false, threadResolution: false,
      reviewVerdicts: [], actions: [], mergeMethods: [], reviewerRequests: false, reviewerCandidates: false,
      labelManagement: true,
    },
    viewerPermissions: {
      actions: [], reviewVerdicts: [], comment: false, resolveThreads: false, requestReviewers: false, manageLabels: canLabel,
    },
  }
  let isOpen = existing
  const lookup = spyOn(GitHubProvider.prototype, 'getPullRequestsByHead').mockImplementation(async (_repo, [head]) =>
    new Map([[head.key, isOpen && head.branch === pr.headRef ? [pr] : []]]))
  const defaultBase = spyOn(GitHubProvider.prototype, 'defaultPullRequestBase').mockResolvedValue('main')
  const create = spyOn(GitHubProvider.prototype, 'createPullRequest').mockImplementation(async () => {
    isOpen = true
    if (race) throw new Error('A PR already exists for this branch.')
    return pr
  })
  const changeLabels = spyOn(GitHubProvider.prototype, 'changeLabels').mockImplementation(async () => {
    if (labelError) throw new Error('GitHub refused the labels.')
  })
  const refresh = mock(() => {})
  installPullRequestToolHost({
    resources: { standingFor: async (_principal, resource) => ({ role: resource.id === 'locked' ? 'viewer' : 'editor' }) },
    prSync: { apply: async () => {}, refresh }, isSessionBusy: () => false,
  })
  cleanups.push(installWorkspaceToolOperations(createWorkspaceOperations(new ShareManager({ db: getDatabase() })), 'test'))
  await upsertSessionRecord('local', {
    sessionId, provider, projectPath: encodePathAsFolder(cwd),
    lastActivityAt: Date.now(), startedBy: { kind: 'person', personKey: hostUserKey() },
  })
  if (restricted) await linkSessionPullRequest('locked', { url, source: 'agent', by: { kind: 'system' } })

  const tool = pullRequestTools.prCreate
  // The MCP endpoint validates arguments against the tool's fields before execution.
  const client = await runToolClient([tool as never], {
    provider, cwd, sessionId: () => sessionId, abortSignal: new AbortController().signal, emit: () => {},
  })
  cleanups.push(() => client.close())
  return {
    client, create, changeLabels, number, refresh, sessionId, url, git, siblingGit, siblingPath, push, lookup, defaultBase,
    call: (args: object) => withWorkspaceToolAuthority(TEST_HANDLER_CTX.principal, () =>
      client.callTool({ name: tool.name, arguments: { ...input, ...args } })),
  }
}

test.each([
  { provider: 'codex', existing: false, race: false },
  { provider: 'claude-code', existing: true, race: false },
  { provider: 'codex', existing: false, race: true },
] as const)('adds labels and links the PR in the create, reuse, and race paths (%j)', async (scenario) => {
  const { client, call, create, changeLabels, number, refresh, sessionId, url } = await fixture(scenario)
  const [{ inputSchema }] = (await client.listTools()).tools
  expect(inputSchema.properties?.labels).toMatchObject({ type: 'array', minItems: 1, maxItems: 25 })
  expect(inputSchema.properties?.head).toMatchObject({ type: 'string' })
  expect(inputSchema.required).toEqual(['title', 'body'])
  const result = await call({ labels: [' enhancement '] })
  expect(result.isError).toBeFalsy()
  expect(result.structuredContent).toEqual({
    host: repo.host, repository: 'acme/app', number, url, created: !scenario.existing && !scenario.race, headBranch: 'feature',
  })
  expect(create).toHaveBeenCalledTimes(scenario.existing ? 0 : 1)
  expect(changeLabels).toHaveBeenCalledTimes(1)
  expect(changeLabels).toHaveBeenCalledWith(repo, number, { add: ['enhancement'], remove: [] })
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(await sessionsOfPullRequest(repository, number)).toContain(sessionId)
})

test.each([false, true])('uses a sibling checkout and keeps fork routing (existing PR: %s)', async (existing) => {
  const { call, create, git, lookup, number, push, sessionId, siblingPath } = await fixture({
    existing, sibling: true, fork: true, needsPush: !existing,
  })
  const forCheckout = spyOn(GitHubProvider.prototype, 'forCheckout')
  const result = await call({ head: 'stack/layer' })
  expect(result.isError).toBeFalsy()
  expect(forCheckout).toHaveBeenLastCalledWith(siblingPath)
  expect(result.structuredContent).toMatchObject({ number, headBranch: 'stack/layer', created: !existing })
  expect(lookup).toHaveBeenCalledWith(repo, [expect.objectContaining({
    branch: 'stack/layer', repository: { ...repo, owner: 'fork' },
  })])
  if (existing) {
    expect(push).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  } else {
    expect(push).toHaveBeenCalledWith([
      'push', '--set-upstream', '--', 'origin', 'refs/heads/stack/layer:refs/heads/stack/layer',
    ], siblingPath)
    expect(create).toHaveBeenCalledWith(repo, expect.objectContaining({
      baseRef: 'main', headRef: 'fork:stack/layer', headRepo: 'app',
    }))
  }
  expect(git('branch', '--show-current').toString().trim()).toBe('feature')
  expect(await sessionsOfPullRequest(repository, number)).toContain(sessionId)
})

test('rejects missing and unchecked-out local branches before lookup or push', async () => {
  const { call, create, git, lookup, push } = await fixture()
  git('update-ref', 'refs/remotes/origin/remote-only', 'HEAD')
  for (const [head, message] of [
    ['unchecked', 'No local branch'],
    ['remote-only', 'No local branch'],
    ['unchecked/nested', 'not checked out'],
  ]) {
    const result = await call({ head })
    expect(result.isError).toBe(true)
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(message) })
  }
  expect(lookup).not.toHaveBeenCalled()
  expect(push).not.toHaveBeenCalled()
  expect(create).not.toHaveBeenCalled()
})

test('can name the current branch without changing checkouts', async () => {
  const { call, push } = await fixture()
  const result = await call({ head: 'feature' })
  expect(result.isError).toBeFalsy()
  expect(result.structuredContent).toMatchObject({ headBranch: 'feature', created: true })
  expect(push).not.toHaveBeenCalled()
})

test.each(['Git repository', 'code host repository'])('refuses a checkout with a different %s', async (repositoryType) => {
  const { call, create, git, lookup, push, siblingGit, siblingPath } = await fixture({ sibling: true })
  if (repositoryType === 'Git repository') {
    rmSync(join(siblingPath, '.git'))
    siblingGit('init', '-b', 'stack/layer')
    siblingGit('remote', 'add', 'origin', 'https://github.com/acme/app.git')
  } else {
    git('config', 'extensions.worktreeConfig', 'true')
    siblingGit('config', '--worktree', 'remote.upstream.url', 'https://github.com/other/app.git')
  }
  const result = await call({ head: 'stack/layer' })
  expect(result.isError).toBe(true)
  expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(repositoryType) })
  expect(lookup).not.toHaveBeenCalled()
  expect(push).not.toHaveBeenCalled()
  expect(create).not.toHaveBeenCalled()
})

test.each(['before push', 'after push', 'when no push is needed'])('refuses a branch switch %s', async (when) => {
  const { call, create, defaultBase, push, siblingGit } = await fixture({
    sibling: true, needsPush: when !== 'when no push is needed',
  })
  const switchBranch = () => siblingGit('switch', 'unchecked/nested')
  if (when === 'after push') {
    push.mockImplementation(async () => {
      switchBranch()
      return ''
    })
  } else {
    defaultBase.mockImplementation(async () => {
      switchBranch()
      return 'main'
    })
  }
  const result = await call({ head: 'stack/layer' })
  expect(result.isError).toBe(true)
  expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining('no longer on branch') })
  expect(push).toHaveBeenCalledTimes(when === 'after push' ? 1 : 0)
  expect(create).not.toHaveBeenCalled()
})

test.each([
  { labelError: true },
  { existing: true, canLabel: false },
  { existing: true, restricted: true },
])('keeps the open PR and its link when labeling fails (%j)', async (scenario) => {
  const { call, changeLabels, number, sessionId, url } = await fixture(scenario)
  const result = await call({ labels: ['enhancement'] })
  expect(result.isError).toBeFalsy()
  expect(result.structuredContent).toMatchObject({
    number, url, created: !scenario.existing,
    note: expect.stringContaining(`pull_request_update with number ${number} and addLabels`),
  })
  expect(changeLabels).toHaveBeenCalledTimes(scenario.labelError ? 1 : 0)
  expect(await sessionsOfPullRequest(repository, number)).toContain(sessionId)
})

test('rejects invalid labels before creation and accepts a call with labels omitted', async () => {
  const { call, create, changeLabels, refresh } = await fixture()
  for (const labels of [[], ['  '], Array(26).fill('label')]) {
    expect((await call({ labels })).isError).toBe(true)
  }
  expect(create).not.toHaveBeenCalled()
  const result = await call({})
  expect(result.isError).toBeFalsy()
  expect(result.structuredContent).not.toHaveProperty('note')
  expect(create).toHaveBeenCalledTimes(1)
  expect(changeLabels).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
})
