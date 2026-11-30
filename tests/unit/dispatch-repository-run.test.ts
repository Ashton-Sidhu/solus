import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { execFileSync, spawn as nodeSpawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { DispatchCodebaseMember, DispatchRepository, NormalizedEvent, SessionRunInput, StatusCardState, WireNormalizedEvent } from '@solus/contracts/types'
import { progressPercent, progressThrottle } from '@solus/server/execution/sessions/dispatch-repository'

/**
 * A Run on send copies its repository on the host, as part of the prompt
 * (docs/run-on.md). The host shows the copy, the worktree, and the start as one
 * setup card, so a reader sees one operation, and a failed copy starts nothing.
 */

mock.module('node:sqlite', () => ({ DatabaseSync }))

const previousDataDir = process.env.SOLUS_DATA_DIR
const base = realpathSync(mkdtempSync(join(tmpdir(), 'solus-dispatch-repository-')))
const CLONE_URL = 'https://github.com/owner/repo.git'
/** Both forms the host tries, SSH first. Neither reaches the network here. */
const CLONE_ATTEMPTS = new Set([CLONE_URL, 'git@github.com:owner/repo.git'])
const ISOLATED = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
}
let remote = ''

function fixtureGit(args: string[], cwd: string): void {
  execFileSync('git', args, { cwd, env: ISOLATED, stdio: 'ignore' })
}

beforeAll(async () => {
  process.env.SOLUS_DATA_DIR = join(base, 'data')
  const { installTestIdentities } = await import('./helpers/acting-identities')
  installTestIdentities()
  // The "remote": a bare repository with one commit, served over file:// so
  // git reports transfer progress as it does over the network.
  const source = join(base, 'source')
  fixtureGit(['init', '-q', '-b', 'main', source], base)
  writeFileSync(join(source, 'README.md'), 'hello\n')
  fixtureGit(['add', 'README.md'], source)
  fixtureGit(['commit', '-q', '-m', 'Initial'], source)
  // A second branch, for a new worktree that names its base.
  fixtureGit(['checkout', '-q', '-b', 'feature'], source)
  writeFileSync(join(source, 'feature.txt'), 'feature\n')
  fixtureGit(['add', 'feature.txt'], source)
  fixtureGit(['commit', '-q', '-m', 'Feature'], source)
  fixtureGit(['checkout', '-q', 'main'], source)
  remote = join(base, 'remote.git')
  fixtureGit(['clone', '-q', '--bare', source, remote], base)
  fixtureGit(['config', 'uploadpack.allowFilter', 'true'], remote)
})

afterAll(async () => {
  const { closeDatabase } = await import('@solus/server/db/database')
  const { closeDb } = await import('@solus/server/db')
  await closeDatabase()
  closeDb()
  rmSync(base, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

describe('git transfer progress', () => {
  test('reads the last percentage of a progress line', () => {
    expect(progressPercent('Receiving objects:  42% (420/1000), 1.20 MiB | 2.00 MiB/s')).toBe(42)
    expect(progressPercent('remote: Compressing objects: 100% (3/3), done.')).toBe(100)
    expect(progressPercent('Cloning into \'repo\'...')).toBeNull()
  })

  test('lets at most four updates a second through', () => {
    // WHY: git rewrites its line many times a second; each update is a card
    // sent to every watching client.
    let now = 0
    const mayPublish = progressThrottle(250, () => now)
    const published: number[] = []
    for (now = 0; now <= 1000; now += 50) if (mayPublish()) published.push(now)
    expect(published).toEqual([0, 250, 500, 750, 1000])
  })
})

/** A host whose setup clones `CLONE_URL` from the local bare repository into
 *  `projectsFolder`. One person's devices share a clone there, so a test that
 *  needs a fresh clone names its own folder. */
async function hostFor(cloneExitCode?: number, projectsFolder = 'projects') {
  const { SessionRuntime } = await import('@solus/server/execution/session-runtime')
  const { registerSetupHandlers } = await import('@solus/server/transport/handlers/setup-handlers')
  const { SolusServer } = await import('@solus/server/transport/server')
  const starts: Array<{ cwd: string }> = []
  const backend = Object.assign(new EventEmitter(), {
    startRun: (request: { cwd: string }) => {
      starts.push(request)
      throw new Error('the test ends at the start')
    },
    isSessionRunning: () => false,
    getPendingHandles: () => [],
    getEnrichedError: () => ({ message: 'failed', isError: true, stderrTail: [] }),
  })
  const runtime = new SessionRuntime(new Map([['codex', backend as never]]))
  runtime.on('error', () => {})
  const cards: StatusCardState[] = []
  const gitContexts: string[] = []
  runtime.on('event', (_sessionId: string, event: NormalizedEvent | WireNormalizedEvent) => {
    if (event.type === 'status_card') cards.push(event.card)
    if (event.type === 'git_context') gitContexts.push(event.gitContext.worktreePath ?? event.gitContext.repoRoot ?? '')
  })
  const setup = registerSetupHandlers(new SolusServer(), {
    checkouts: runtime.checkouts,
    projectsRoot: () => join(base, projectsFolder),
    registerProject: async (path) => path,
    loadGithubToken: async () => null,
    hasCommand: () => false,
    spawnProcess: (file, args, options) => {
      if (cloneExitCode !== undefined) {
        const child = Object.assign(new EventEmitter(), { stdout: null, stderr: null })
        setImmediate(() => child.emit('close', cloneExitCode, null))
        return child as never
      }
      return nodeSpawn(file, args.map((arg) => CLONE_ATTEMPTS.has(arg) ? `file://${remote}` : arg), { ...options, env: { ...ISOLATED, ...options.env } })
    },
  })
  runtime.launcher.prepareDispatchCheckout = setup.prepareDispatchCheckout
  const input: SessionRunInput = {
    provider: 'codex', agentSessionId: null, forked: false,
    // The client's own folder: the host has no such path.
    workingDirectory: '/Users/someone/solus', projectPath: '/Users/someone/solus',
    gitContext: null, worktreeBaseBranch: null, contextWindow: null,
    model: 'gpt-requested', preferredModel: 'gpt-requested', reasoningEffort: 'medium', fastMode: false,
    permissionMode: 'supervised', rateLimitBehavior: 'queue', extraInstructions: '',
  }
  // Each case is its own device, so it has its own dispatch checkout.
  const send = (sessionId: string, deviceId: string, start: Omit<DispatchRepository, 'cloneUrl'> = { newWorktree: true }, codebase?: { codebaseId: string; members: DispatchCodebaseMember[] }) => runtime.runTurn({
    target: { kind: 'new-session' }, sessionId, tools: [], input: codebase ? { ...input, codebaseId: codebase.codebaseId } : input, options: { prompt: 'go' },
    repository: { repository: { cloneUrl: CLONE_URL, ...start }, deviceId },
    ...(codebase && { codebaseCopy: { members: codebase.members, deviceId } }),
  }).then((lifecycle) => lifecycle.agentSessionId)
  /** A send into a folder that this host has: only the members of the codebase can need a copy. */
  const sendInto = (sessionId: string, folder: string, deviceId: string, codebase: { codebaseId: string; members: DispatchCodebaseMember[] }) => runtime.runTurn({
    target: { kind: 'new-session' }, sessionId, tools: [],
    input: { ...input, workingDirectory: folder, projectPath: folder, codebaseId: codebase.codebaseId },
    options: { prompt: 'go' },
    codebaseCopy: { members: codebase.members, deviceId },
  }).then((lifecycle) => lifecycle.agentSessionId)
  return { runtime, cards, gitContexts, starts, send, sendInto }
}

/** The step each card shows as active, once per change. */
function activeSteps(cards: StatusCardState[]): string[] {
  const steps = cards.map((card) => card.steps.find((step) => step.status === 'active' || step.status === 'error')?.id ?? '')
  return steps.filter((step, index) => step !== steps[index - 1])
}

describe('a prompt that carries its repository', () => {
  test('clones it, makes the worktree, and starts there, on one setup card', async () => {
    const { runtime, cards, gitContexts, starts, send } = await hostFor()
    try {
      await send('session-clone', 'device-1').catch(() => {})
      const checkout = join(base, 'projects', 'repo')
      expect(existsSync(join(checkout, 'README.md'))).toBe(true)
      expect(new Set(cards.map((card) => card.id))).toEqual(new Set(['worktree-session-clone']))
      expect(cards[0].steps.map((step) => step.id)).toEqual(['repository', 'fetch', 'checkout', 'submodules', 'agent'])
      expect(activeSteps(cards)[0]).toBe('repository')
      // The clone has an origin, so the base is fetched; it has no submodules.
      expect(cards.at(-1)!.steps.map((step) => [step.id, step.status])).toEqual([
        ['repository', 'done'], ['fetch', 'done'], ['checkout', 'done'], ['submodules', 'skipped'], ['agent', 'active'],
      ])
      // The client learns the folder from the host, first the clone, then its worktree.
      expect(gitContexts[0]).toBe(checkout)
      expect(starts).toHaveLength(1)
      // The agent starts in the new worktree, not in the checkout or the client's folder.
      expect(gitContexts[1]).toStartWith(join(checkout, '.git', 'solus', 'worktrees'))
      expect(starts[0].cwd).toBe(gitContexts[1])
    } finally { runtime.shutdown() }
  })

  test('makes the new worktree from the branch the send names', async () => {
    // WHY: "new worktree from feature" must not work in the checkout on
    // feature, and must not start from the default branch.
    const { runtime, cards, gitContexts, starts, send } = await hostFor()
    try {
      await send('session-named-base', 'device-4', { newWorktree: true, baseBranch: 'feature' }).catch(() => {})
      expect(cards[0].steps.map((step) => step.id)).toEqual(['repository', 'fetch', 'checkout', 'submodules', 'agent'])
      const checkout = join(base, 'projects', 'repo')
      expect(starts).toHaveLength(1)
      expect(starts[0].cwd).toStartWith(join(checkout, '.git', 'solus', 'worktrees'))
      expect(starts[0].cwd).toBe(gitContexts[1])
      expect(existsSync(join(starts[0].cwd, 'feature.txt'))).toBe(true)
    } finally { runtime.shutdown() }
  })

  test('shows the transfer percentage on the repository step', async () => {
    const { runtime, cards, send } = await hostFor()
    const checkout = join(base, 'percent-checkout')
    fixtureGit(['clone', '-q', remote, checkout], base)
    runtime.launcher.prepareDispatchCheckout = async (_repository, _caller, progress) => {
      progress.onOutput('Receiving objects:  42% (1/2)', true)
      // Within the same quarter second: a reader does not need this one.
      progress.onOutput('Receiving objects:  50% (1/2)', true)
      return checkout
    }
    try {
      await send('session-percent', 'device-3').catch(() => {})
      expect(cards[1].steps[0]).toMatchObject({ id: 'repository', status: 'active', percent: 42 })
      // The rewritten line replaces the one before it in the output.
      expect(cards[1].output?.at(-1)).toBe('Receiving objects:  42% (1/2)')
      // The step is done on the next card, which carries no percentage.
      expect(cards[2].steps[0]).toMatchObject({ id: 'repository', label: 'Preparing repository', status: 'done' })
      expect(cards[2].steps[0].percent).toBeUndefined()
      expect(cards[2].output?.filter((line) => line.startsWith('Receiving'))).toEqual(['Receiving objects:  50% (1/2)'])
    } finally { runtime.shutdown() }
  })

  test('a failed clone marks the repository step and starts nothing', async () => {
    const { runtime, cards, starts, send } = await hostFor(128, 'projects-failed')
    try {
      await expect(send('session-failed', 'device-2')).rejects.toThrow()
      const last = cards.at(-1)!
      expect(last).toMatchObject({ id: 'worktree-session-failed', status: 'error', title: 'Repository setup failed' })
      expect(last.steps[0]).toMatchObject({ id: 'repository', status: 'error' })
      expect(last.steps[0].detail).toContain('Exited with code 128')
      expect(last.steps.slice(1).every((step) => step.status === 'pending')).toBe(true)
      expect(starts).toHaveLength(0)
      expect(existsSync(join(base, 'projects-failed', 'repo', '.git', 'solus'))).toBe(false)
    } finally { runtime.shutdown() }
  })
})

describe('a prompt that carries its codebase', () => {
  // WHY: Run on of a codebase's member must bring the codebase with it, with
  // nothing for the person to configure (docs/plans/run-on-codebases.md). A member
  // that cannot come must not stop the work in the repository that did.
  test('copies each member, warns for the ones it cannot copy, and adds the copies to the codebase', async () => {
    const { HOST_ACTOR } = await import('@solus/server/admission/actor')
    const { codebasesFor } = await import('@solus/server/data/codebases/codebases')
    const { getInstallationId } = await import('@solus/server/admission/auth')
    const { CODEBASE_COPY_STEP_LABEL } = await import('@solus/contracts/setup-card')
    const { NO_REMOTE_DETAIL } = await import('@solus/server/execution/sessions/dispatch-codebase')
    const clientHost = 'client-installation'
    await codebasesFor(HOST_ACTOR).save({
      id: 'codebase-run-on', name: 'Shop', updatedAt: 1, deletedAt: null,
      roots: [
        { installationId: clientHost, path: '/Users/someone/repo', name: 'repo' },
        { installationId: clientHost, path: '/Users/someone/api', name: 'api' },
        { installationId: clientHost, path: '/Users/someone/broken', name: 'broken' },
        { installationId: clientHost, path: '/Users/someone/notes', name: 'notes' },
      ],
    })
    const { runtime, cards, starts, send } = await hostFor()
    const working = join(base, 'codebase-working')
    const api = join(base, 'codebase-api')
    fixtureGit(['clone', '-q', remote, working], base)
    fixtureGit(['clone', '-q', remote, api], base)
    const asked: Array<{ cloneUrl: string; mode?: string }> = []
    runtime.launcher.prepareDispatchCheckout = async (repository, _caller, _progress, mode) => {
      asked.push({ cloneUrl: repository.cloneUrl, mode })
      if (repository.cloneUrl.endsWith('/broken.git')) throw new Error('Repository not found.')
      return repository.cloneUrl.endsWith('/api.git') ? api : working
    }
    try {
      await send('session-codebase', 'device-5', {}, {
        codebaseId: 'codebase-run-on',
        members: [
          { name: 'api', repository: { cloneUrl: 'https://github.com/owner/api.git' } },
          { name: 'broken', repository: { cloneUrl: 'https://github.com/owner/broken.git' } },
          { name: 'notes', repository: null },
        ],
      }).catch(() => {})
      // The working repository is copied as the run's own; each member only as a repository.
      expect(asked).toEqual([
        { cloneUrl: CLONE_URL, mode: undefined },
        { cloneUrl: 'https://github.com/owner/api.git', mode: 'repository' },
        { cloneUrl: 'https://github.com/owner/broken.git', mode: 'repository' },
      ])
      const step = cards.at(-1)!.steps[0]
      expect(step).toMatchObject({ id: 'repository', label: CODEBASE_COPY_STEP_LABEL, status: 'done' })
      expect(step.substeps?.map((substep) => [substep.label, substep.status])).toEqual([
        ['repo', 'done'], ['api', 'done'], ['broken', 'warning'], ['notes', 'warning'],
      ])
      expect(step.substeps?.[2].detail).toContain('Repository not found.')
      expect(step.substeps?.[3].detail).toBe(NO_REMOTE_DETAIL)
      // A member that failed does not stop the session.
      expect(starts).toHaveLength(1)
      const codebase = await codebasesFor(HOST_ACTOR).get('codebase-run-on')
      expect(codebase!.roots.filter((root) => root.installationId === getInstallationId()).map((root) => [root.name, root.path]))
        .toEqual([['repo', working], ['api', api]])
    } finally { runtime.shutdown() }
  })

  // WHY: a host that has the repository the run works in, and not the rest of
  // its codebase, must still get the rest. Before, Run on used the folder and
  // copied nothing.
  test('a send into a folder this host has copies the members it lacks, and only then shows a step', async () => {
    const { HOST_ACTOR } = await import('@solus/server/admission/actor')
    const { codebasesFor } = await import('@solus/server/data/codebases/codebases')
    const { getInstallationId } = await import('@solus/server/admission/auth')
    const { CODEBASE_COPY_STEP_LABEL } = await import('@solus/contracts/setup-card')
    const { ON_THIS_HOST_NOTE } = await import('@solus/server/execution/sessions/dispatch-codebase')
    await codebasesFor(HOST_ACTOR).save({
      id: 'codebase-in-folder', name: 'Shop two', updatedAt: 1, deletedAt: null,
      roots: [
        { installationId: 'client-installation', path: '/Users/someone/repo', name: 'repo' },
        { installationId: 'client-installation', path: '/Users/someone/web', name: 'web' },
      ],
    })
    const { runtime, cards, starts, sendInto } = await hostFor()
    const folder = join(base, 'in-folder-repo')
    const web = join(base, 'in-folder-web')
    fixtureGit(['clone', '-q', remote, folder], base)
    fixtureGit(['clone', '-q', remote, web], base)
    // The copy of `web` has the remote that the send names, so a second send finds it on this host.
    fixtureGit(['remote', 'set-url', 'origin', 'https://github.com/owner/web.git'], web)
    const asked: string[] = []
    runtime.launcher.prepareDispatchCheckout = async (repository, _caller, _progress, mode) => {
      asked.push(`${repository.cloneUrl} ${mode}`)
      return web
    }
    const members: DispatchCodebaseMember[] = [{ name: 'web', repository: { cloneUrl: 'https://github.com/owner/web.git' } }]
    try {
      await sendInto('session-in-folder', folder, 'device-6', { codebaseId: 'codebase-in-folder', members }).catch(() => {})
      // The folder the run works in is not copied; the member it lacks is.
      expect(asked).toEqual(['https://github.com/owner/web.git repository'])
      const step = cards.at(-1)!.steps.find((candidate) => candidate.id === 'repository')
      expect(step).toMatchObject({ label: CODEBASE_COPY_STEP_LABEL, status: 'done' })
      expect(step!.substeps?.map((substep) => [substep.label, substep.status])).toEqual([['web', 'done']])
      expect(starts.at(-1)!.cwd).toBe(folder)
      const roots = (await codebasesFor(HOST_ACTOR).get('codebase-in-folder'))!.roots.filter((root) => root.installationId === getInstallationId())
      expect(roots.map((root) => root.path)).toEqual([web, folder])

      // A second send finds every member on this host: no copy, and no setup card.
      asked.length = 0
      cards.length = 0
      await sendInto('session-in-folder-again', folder, 'device-6', { codebaseId: 'codebase-in-folder', members }).catch(() => {})
      expect(asked).toEqual([])
      expect(cards).toEqual([])
      expect(ON_THIS_HOST_NOTE).toBe('on this host')
    } finally { runtime.shutdown() }
  })
})
