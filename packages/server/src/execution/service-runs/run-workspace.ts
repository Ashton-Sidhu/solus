import { existsSync } from 'node:fs'
import type { RunInput } from '@solus/contracts/service-runs'
import type { Project } from '@solus/contracts/projects'
import type { SharedProjectDirectory } from '@solus/contracts/shared-projects'
import type { Actor } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import { projectsFor } from '../../data/projects/projects'
import { putRunSession, type RunSessionRecord } from '../../data/service-runs/service-run-store'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { folderStateOf } from '../../files/project-members'
import { runAsync } from '../../git/exec'
import { resolveRepositoryKey } from '../../git/git-helpers'
import { COMMIT_HASH, getDefaultBranch, recreateMissingWorktree } from '../../git/worktree-manager'
import type { WorktreeStart, WorktreeStarts } from '../../git/task-folders'
import { createLogger } from '../../logger'
import { chatFolderFor } from '../../workspace'
import { keyOf } from '../projects/project-checkouts'
import { setUpProject, type ProjectSetUpDeps } from '../projects/project-set-up'
import type { SessionRuntime } from '../session-runtime'
import { checkoutsOf } from '../sessions/session-task-folders'
import type { HostedInput } from './hosted-run'
import { REPOSITORY_FAILED, RunFailure } from './run-failure'

const log = createLogger('ServiceRuns', 'run-workspace.ts')

type RunRepository = RunInput['workspace']['repositories'][number]

export interface RunWorkspacesDeps {
  runtime: SessionRuntime
  readProjects(reader: { userId: string; organizationId: string }): Promise<SharedProjectDirectory>
  prepareCheckout: ProjectSetUpDeps['prepareCheckout']
  folderListFor(actor: Actor): ProjectSetUpDeps['folderList']
  keptFolders: ProjectSetUpDeps['keptFolders']
}

export interface RunWorkspace {
  cwd: string
  projectId: string | null
  checkouts: ReadonlyMap<string, string>
  worktreeBaseBranch?: string
  worktreeSiblingBaseBranch?: null
  worktreeRepositories?: string[]
  worktreeStarts?: WorktreeStarts
}

export interface WorkspaceRun {
  runId: string
  sessionId: string
  sharedProjectsOf: { userId: string; organizationId: string } | null
  input: HostedInput
  actor: Actor
  signal: AbortSignal
}

interface HostProject {
  projectId: string
  folders: ReadonlyMap<string, string>
}

async function startOf(repositoryPath: string, { name, ref }: Pick<RunRepository, 'name'> & { ref: string }, run: Pick<WorkspaceRun, 'runId' | 'signal'>): Promise<WorktreeStart> {
  const git = (...args: string[]): Promise<string> => runAsync('git', args, repositoryPath, { signal: run.signal })
  const commitOf = (revision: string): Promise<string | null> => git('rev-parse', '--verify', '--quiet', `${revision}^{commit}`).catch(() => null)
  const notFound = async (error: string): Promise<never> => {
    run.signal.throwIfAborted()
    const isReachable = await git('ls-remote', '--quiet', 'origin', 'HEAD').then(() => true, () => false)
    run.signal.throwIfAborted()
    log.info('service_run_ref_not_fetched', { runId: run.runId, repositoryPath, ref, isReachable, error })
    throw isReachable
      ? new RunFailure('ref_not_found', `${name} has no ref ${ref}.`)
      : new RunFailure('repository_not_available', `This host cannot fetch ${name}.`)
  }
  if (COMMIT_HASH.test(ref)) {
    let commit = await commitOf(ref)
    if (!commit) {
      await git('fetch', '--no-tags', 'origin', ref).catch((error) => notFound(String(error)))
      commit = await commitOf(ref) ?? await notFound('The fetch gave no commit.')
    }
    return { base: commit, commit }
  }
  const fetched = `refs/solus/runs/${run.runId}`
  await git('fetch', '--no-tags', 'origin', `+${ref}:${fetched}`).catch((error) => notFound(String(error)))
  const commit = await commitOf(fetched)
  await git('update-ref', '-d', fetched)
  if (!commit) return notFound('The ref names no commit.')
  return { base: await commitOf(`refs/remotes/origin/${ref}`) === commit ? ref : commit, commit }
}

async function foldersOf(project: Project, wanted: readonly RunRepository[]): Promise<HostProject | null> {
  const hostId = getHostId()
  const folders = new Map<string, string>()
  for (const repository of wanted) {
    const repositoryKey = keyOf(repository.repositoryKey)
    const root = project.roots.find((each) => each.hostId === hostId && !!each.repositoryKey && keyOf(each.repositoryKey) === repositoryKey)
    if (!root || await folderStateOf(root.path) === 'missing') return null
    folders.set(repositoryKey, root.path)
  }
  return { projectId: project.id, folders }
}

export class RunWorkspaces {
  constructor(private readonly deps: RunWorkspacesDeps) {}

  async prepare(run: WorkspaceRun): Promise<RunWorkspace> {
    const { workspace } = run.input
    const [first, ...others] = workspace.repositories
    if (workspace.kind === 'none' || !first) {
      return { cwd: chatFolderFor(run.sessionId, run.actor.principal), projectId: null, checkouts: new Map() }
    }
    const { projectId, folders } = await this.projectOf(run)
    const pathOf = (repository: RunRepository): string => folders.get(keyOf(repository.repositoryKey))!
    const cwd = pathOf(first)
    if (workspace.isolation !== 'worktree') return { cwd, projectId, checkouts: new Map() }
    const starts = new Map<string, WorktreeStart>()
    const checkouts = new Map<string, string>()
    for (const repository of workspace.repositories) {
      if (repository.ref === null) continue
      const start = await startOf(pathOf(repository), { name: repository.name, ref: repository.ref }, run)
      starts.set(pathOf(repository), start)
      checkouts.set(keyOf(repository.repositoryKey), start.commit)
    }
    return {
      cwd, projectId, checkouts,
      worktreeBaseBranch: starts.get(cwd)?.base ?? await getDefaultBranch(cwd),
      worktreeSiblingBaseBranch: null,
      worktreeRepositories: others.map(pathOf),
      worktreeStarts: starts,
    }
  }

  async moveTo(run: WorkspaceRun, session: RunSessionRecord): Promise<void> {
    const wanted = run.input.workspace.repositories.flatMap(({ ref, ...repository }) => ref === null ? [] : [{ ...repository, ref }])
    if (wanted.length === 0) return
    if (run.input.workspace.isolation !== 'worktree') throw new RunFailure('admission_refused', 'A session in a shared folder does not move to a ref.')
    const worktrees = await this.worktreesOf(session.sessionId, run.actor)
    const checkouts = new Map(session.checkouts)
    const moves: Array<{ repository: typeof wanted[number]; worktreePath: string; commit: string }> = []
    for (const repository of wanted) {
      const repositoryKey = keyOf(repository.repositoryKey)
      const worktreePath = worktrees.get(repositoryKey)
      if (!worktreePath) throw new RunFailure('repository_not_available', `The session has no worktree of ${repository.name}.`)
      const { commit } = await startOf(worktreePath, repository, run)
      if (checkouts.get(repositoryKey) !== commit) moves.push({ repository, worktreePath, commit })
    }
    for (const { repository, worktreePath } of moves) await assertClean(repository, worktreePath, checkouts.get(keyOf(repository.repositoryKey)), run.signal)
    for (const { repository, worktreePath, commit } of moves) {
      await runAsync('git', ['checkout', '--detach', commit], worktreePath, { signal: run.signal, timeout: 0 })
      checkouts.set(keyOf(repository.repositoryKey), commit)
      putRunSession({ ...session, checkouts })
      await this.deps.runtime.checkouts.refresh(worktreePath)
      log.info('service_run_checkout_moved', { runId: run.runId, sessionId: session.sessionId, worktreePath, commit })
    }
  }

  private async worktreesOf(sessionId: string, actor: Actor): Promise<Map<string, string>> {
    const { runtime } = this.deps
    const taskFolder = runtime.taskFolders.ofSession(sessionId)
    const checkout = runtime.sessionCheckouts.getGitContext(sessionId) ?? runtime.activeSessions.get(sessionId)?.gitContext
    const directory = checkout?.worktreePath ?? resolveSessionLineageById(sessionId)?.active.cwd
    if (taskFolder) await runtime.taskFolders.restore(sessionId, taskFolder, actor)
    else if (checkout?.worktreePath && !existsSync(checkout.worktreePath)) await recreateMissingWorktree(checkout)
    const paths = taskFolder ? checkoutsOf(taskFolder).map(({ worktreePath }) => worktreePath) : directory ? [directory] : []
    const worktrees = new Map<string, string>()
    for (const path of paths) {
      const repositoryKey = existsSync(path) && await isLinkedWorktree(path) ? await resolveRepositoryKey(path) : null
      if (repositoryKey) worktrees.set(keyOf(repositoryKey), path)
    }
    return worktrees
  }

  private async projectOf(run: WorkspaceRun): Promise<HostProject> {
    const { sharedProjectsOf, input, actor, signal } = run
    const { projectId: sharedProjectId, repositories: wanted } = input.workspace
    if (!sharedProjectId) throw new RunFailure('repository_not_available', 'The run names no project.')
    const copyHere = async (): Promise<HostProject | null> => {
      const project = (await projectsFor(actor).list()).find((each) => each.id === sharedProjectId || each.details?.sharedProjectId === sharedProjectId)
      return project ? foldersOf(project, wanted) : null
    }
    const found = await copyHere()
    if (found) return found
    if (!sharedProjectsOf) throw new RunFailure('repository_not_available', 'The repositories of the project are not on this host.')
    const directory = await this.deps.readProjects(sharedProjectsOf)
    if (!directory.projects.some((project) => project.id === sharedProjectId)) {
      if (directory.error) log.warn('service_run_projects_unread', { runId: run.runId, error: directory.error })
      throw new RunFailure('repository_not_available', 'The sponsor cannot see the project on this host.')
    }
    const wantedKeys = new Set(wanted.map((repository) => keyOf(repository.repositoryKey)))
    const { rows } = await setUpProject({ sharedProjectId }, { actor, signal }, {
      prepareCheckout: this.deps.prepareCheckout,
      folderList: this.deps.folderListFor(actor),
      keptFolders: this.deps.keptFolders,
      isWanted: (repositoryKey) => wantedKeys.has(repositoryKey),
    })
    signal.throwIfAborted()
    const made = await copyHere()
    if (made) return made
    const failed = rows.find((row) => row.message && row.state !== 'done')
    if (failed) log.warn('service_run_project_setup_failed', { runId: run.runId, error: failed.message })
    throw new RunFailure('repository_not_available', failed ? REPOSITORY_FAILED : 'The repositories of the project are not on this host.')
  }
}

async function isLinkedWorktree(path: string): Promise<boolean> {
  const folders = await runAsync('git', ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'], path).catch(() => '')
  const [own, shared] = folders.split('\n')
  return !!own && !!shared && own !== shared
}

async function assertClean({ name }: Pick<RunRepository, 'name'>, worktreePath: string, startCommit: string | undefined, signal: AbortSignal): Promise<void> {
  const changes = await runAsync('git', ['status', '--porcelain'], worktreePath, { signal })
  if (changes) throw new RunFailure('workspace_dirty', `The worktree of ${name} has changes that are not committed.`)
  const known = ['--branches', '--tags', '--remotes', ...(startCommit ? [startCommit] : [])]
  const loose = await runAsync('git', ['rev-list', '--max-count=1', 'HEAD', '--not', ...known], worktreePath, { signal })
  if (loose) throw new RunFailure('workspace_dirty', `The worktree of ${name} has commits that are on no branch.`)
}
