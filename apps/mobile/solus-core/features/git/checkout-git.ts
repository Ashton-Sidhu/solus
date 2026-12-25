import type { HostApi } from '@solus/client-core/host-api'
import { checkoutStatus, type BranchRef, type ChangedFileStat, type DiffRequest, type GitAction, type GitActionResult, type GitBranchPage, type GitBranchPageInput, type GitRepositoryStatus } from '@solus/contracts/git-types'
import { hostPathKey, sameHostPath } from '@solus/contracts/host-path'
import type { Permission } from '@solus/contracts/permissions'
import type { ProjectMemberFolder, TaskFolder } from '@solus/contracts/projects'
import type { SessionWorkspaceRequest, SessionWorkspaceState } from '@solus/contracts/session-workspace'
import type { IpcContext } from '@solus/contracts/types'
import { HostQuery, shownValue } from '../../lib/host-query'
import { Listeners } from '../../lib/listeners'
import { projectContext } from '../conversation/lib/ipc-context'
import type { HostConnection } from '../hosts/host-connections'
import { resolveAutoFeatureBranchName } from './lib/branch-names'
import { appendBranchPage, BRANCH_PAGE_SIZE, pageOfBranches } from './lib/branch-pages'

export type CheckoutStatus = ReturnType<typeof checkoutStatus>

export interface RepositoryCheckout extends GitRepositoryStatus {
  checkout: CheckoutStatus
}

export interface CheckoutInput {
  cwd: string
  detail: 'summary' | 'full'
}

export interface BranchListInput {
  cwd: string
  query: string
}

export interface ChangedFilesInput {
  sessionId: string
  repositoryPath: string | null
}

export interface SessionWorkspaceInput {
  sessionId: string
  cwd?: string
  status?: string
}

export type SessionWorkspaceMove = NonNullable<SessionWorkspaceRequest['move']>

export interface CheckoutTarget {
  hostId: string
  cwd: string
  context(): IpcContext
  isCurrent(): boolean
  chooseBranch?(branch: Pick<BranchRef, 'name' | 'remoteOnly'>, create: boolean): Promise<void>
}

export interface GitActionInput {
  action: GitAction
  commitMessage?: string
  filePaths?: readonly string[]
  onFeatureBranch?: boolean
  expectedBranch?: string
}

export interface CheckoutWork {
  readonly kind: 'action' | 'sync' | 'branch' | 'publish'
  readonly phase: string | null
  readonly cancel?: 'available' | 'requested'
}

export interface CheckoutGitDeps {
  connectionFor(hostId: string): HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope(): string
  resumed?: Pick<Listeners, 'subscribe'>
  may(hostId: string, permission: Permission): boolean
  organizationId(): string | null
  sessionContext(hostId: string, sessionId: string): IpcContext | null
  uuid(): string
}

interface CheckoutWrite {
  api: HostApi
  connection: HostConnection
  ensureCurrent(): void
}

function checkoutKey(hostId: string, cwd: string): string {
  return JSON.stringify([hostId, hostPathKey(cwd)])
}

function followCheckouts<I extends { cwd: string }>(connection: HostConnection, changed: (matches?: (input: I) => boolean) => void): () => void {
  return connection.events.subscribe('git.checkoutChanged', ({ state }) => changed((input) => sameHostPath(input.cwd, state.cwd)))
}

export class CheckoutGit {
  readonly changes = new Listeners()
  readonly status: HostQuery<CheckoutInput, RepositoryCheckout>
  readonly branches: HostQuery<BranchListInput, GitBranchPage>
  readonly changedFiles: HostQuery<ChangedFilesInput, ChangedFileStat[]>
  readonly taskFolders: HostQuery<{ path: string }, TaskFolder | null>
  readonly worktreeCandidates: HostQuery<{ sessionId: string }, ProjectMemberFolder[]>
  readonly workspaces: HostQuery<SessionWorkspaceInput, SessionWorkspaceState>
  private readonly work = new Map<string, CheckoutWork>()
  private readonly cancellableActions = new Map<string, { actionId: string; api: HostApi }>()
  private readonly queues = new Map<string, Promise<void>>()
  private readonly loadingMore = new Set<string>()

  constructor(private readonly deps: CheckoutGitDeps) {
    const host = {
      connectionFor: deps.connectionFor,
      connectionChanges: deps.connectionChanges,
      scope: deps.scope,
      resumed: deps.resumed,
    }
    this.status = new HostQuery({
      ...host,
      staleTimeMs: 0,
      read: (connection, input) => this.readCheckout(connection, input),
      follow: followCheckouts,
    })
    this.branches = new HostQuery({
      ...host,
      read: async (connection, input, { previous }) => {
        let list = await this.readBranchPage(connection, input)
        while (previous && list.nextCursor !== null && list.refs.length < previous.refs.length) {
          list = appendBranchPage(list, await this.readBranchPage(connection, input, list.nextCursor))
        }
        return list
      },
      follow: followCheckouts,
    })
    this.changedFiles = new HostQuery({
      ...host,
      staleTimeMs: 0,
      read: (connection, input) => {
        const context = deps.sessionContext(connection.hostId, input.sessionId)
        if (!context) throw new Error('Open the session to read its changed files.')
        const request: DiffRequest = { scope: { kind: 'working-tree' } }
        if (input.repositoryPath !== null) request.repositoryPath = input.repositoryPath
        return connection.api.diffStats(context, request)
      },
      follow: (connection, changed) => connection.events.subscribe('git.checkoutChanged', () => changed()),
    })
    this.taskFolders = new HostQuery({
      ...host,
      read: (connection, input) => connection.api.taskFolderOf(input.path),
    })
    this.worktreeCandidates = new HostQuery({
      ...host,
      staleTimeMs: 0,
      read: (connection, input) => connection.api.sessionWorktreeCandidates(input.sessionId),
    })
    this.workspaces = new HostQuery({
      ...host,
      staleTimeMs: 0,
      idleMs: 5_000,
      read: (connection, input) => {
        if (!deps.may(connection.hostId, 'host.use')) throw new Error('The session host is unavailable.')
        return connection.api.sessionWorkspace({ sessionId: input.sessionId })
      },
    })
  }

  workOf = (hostId: string, cwd: string): CheckoutWork | null => this.work.get(checkoutKey(hostId, cwd)) ?? null

  isLoadingMoreBranches(key: string): boolean {
    return this.loadingMore.has(key)
  }

  refreshCheckout(hostId: string, cwd: string): void {
    this.status.invalidate(hostId, (input) => sameHostPath(input.cwd, cwd))
    this.branches.invalidate(hostId, (input) => sameHostPath(input.cwd, cwd))
    this.changedFiles.invalidate(hostId)
  }

  loadMoreBranches(key: string): Promise<void> {
    const shown = shownValue(this.branches.stateOf(key))
    if (!shown || shown.nextCursor === null || this.loadingMore.has(key)) return Promise.resolve()
    this.loadingMore.add(key)
    return this.branches.readWith(key, async (connection, input, { previous }) => {
      if (!previous || previous.nextCursor === null) return this.readBranchPage(connection, input)
      return appendBranchPage(previous, await this.readBranchPage(connection, input, previous.nextCursor))
    }).finally(() => this.loadingMore.delete(key))
  }

  runAction(target: CheckoutTarget, input: GitActionInput): Promise<GitActionResult> {
    return this.write(target, 'action', async ({ api, connection, ensureCurrent }) => {
      if (input.expectedBranch !== undefined) {
        const repository = await api.gitRepositoryStatus(target.cwd)
        ensureCurrent()
        if (repository.branch !== input.expectedBranch) throw new Error('The current branch changed. Open the Git action again.')
      }
      const branchesFirst = input.onFeatureBranch === true && !input.action.startsWith('commit')
      if (branchesFirst) {
        const branches = await api.worktreeBranches(target.context(), { skipFetch: true })
        ensureCurrent()
        const name = resolveAutoFeatureBranchName(branches.filter((branch) => !branch.remoteOnly).map((branch) => branch.name))
        await this.checkOut(api, target, { name, remoteOnly: false }, true)
        const repository = await api.gitRepositoryStatus(target.cwd)
        ensureCurrent()
        if (repository.branch !== name) throw new Error('The checkout changed.')
      }
      const actionId = this.deps.uuid()
      const key = checkoutKey(target.hostId, target.cwd)
      const mayCancel = (input.action === 'push' || input.action === 'commit_push')
        && connection.facts.value('capabilities')?.gitCancelAction === true
      const stop = connection.events.subscribe('git.actionProgressed', (event) => {
        if (event.actionId !== actionId) return
        const shown = this.work.get(key)
        if (event.kind === 'started' && mayCancel) {
          this.cancellableActions.set(key, { actionId, api })
          this.setWork(key, { kind: 'action', phase: shown?.phase ?? null, cancel: 'available' })
        } else if (event.kind === 'phase_started' && shown?.cancel !== 'requested') {
          this.setWork(key, { kind: 'action', phase: event.label, cancel: shown?.cancel })
        }
      })
      try {
        return await api.gitRunAction(target.context(), {
          actionId,
          action: input.action,
          createFeatureBranch: !branchesFirst && input.onFeatureBranch,
          commitMessage: input.commitMessage,
          filePaths: input.filePaths ? [...input.filePaths] : undefined,
        })
      } finally {
        stop()
        this.cancellableActions.delete(key)
      }
    })
  }

  async cancelAction(hostId: string, cwd: string): Promise<void> {
    const key = checkoutKey(hostId, cwd)
    const action = this.cancellableActions.get(key)
    const shown = this.work.get(key)
    if (!action || shown?.cancel !== 'available') return
    this.setWork(key, { kind: 'action', phase: shown.phase, cancel: 'requested' })
    try {
      await action.api.gitCancelAction(action.actionId)
    } catch (error) {
      if (this.cancellableActions.get(key) === action) this.setWork(key, { ...shown, cancel: 'available' })
      throw error
    }
  }

  publish(target: CheckoutTarget, name: string): Promise<'published' | 'auth-required'> {
    return this.write(target, 'publish', async ({ api }) => {
      const result = await api.githubPublishRepository(target.context(), { name, private: true, protocol: 'https' })
      if (result.repository.status === 'failed' && result.repository.reason === 'auth-required') return 'auth-required'
      for (const step of [result.repository, result.remote, result.push]) {
        if (step.status === 'failed') throw new Error(step.error)
      }
      return 'published'
    })
  }

  sync(target: CheckoutTarget): Promise<void> {
    return this.write(target, 'sync', async ({ api }) => {
      const result = await api.gitSync(target.context())
      if (!result.success) throw new Error(result.error ?? 'Could not sync the checkout.')
    })
  }

  switchBranch(target: CheckoutTarget, branch: Pick<BranchRef, 'name' | 'remoteOnly'>, options: { create: boolean }): Promise<string> {
    return this.write(target, 'branch', ({ api }) => this.checkOut(api, target, branch, options.create))
  }

  async moveWorkspace(hostId: string, sessionId: string, move: SessionWorkspaceMove): Promise<SessionWorkspaceState> {
    const connection = this.deps.connectionFor(hostId)
    if (connection?.state.readiness !== 'ready' || !this.deps.may(hostId, 'host.use')) throw new Error('The session host is unavailable.')
    const generation = connection.state.sessionGeneration
    const scope = this.deps.scope()
    const result = await connection.api.sessionWorkspace({ sessionId, move })
    const isSameConnection = this.deps.connectionFor(hostId) === connection && connection.state.sessionGeneration === generation && this.deps.scope() === scope
    if (!isSameConnection) throw new Error('The host connection changed.')
    this.workspaces.invalidate(hostId, (input) => input.sessionId === sessionId)
    return result
  }

  forgetHost(hostId: string): void {
    this.status.forgetHost(hostId)
    this.branches.forgetHost(hostId)
    this.changedFiles.forgetHost(hostId)
    this.taskFolders.forgetHost(hostId)
    this.worktreeCandidates.forgetHost(hostId)
    this.workspaces.forgetHost(hostId)
  }

  forgetScope(): void {
    this.status.forgetScope()
    this.branches.forgetScope()
    this.changedFiles.forgetScope()
    this.taskFolders.forgetScope()
    this.worktreeCandidates.forgetScope()
    this.workspaces.forgetScope()
  }

  private async readCheckout(connection: HostConnection, input: CheckoutInput): Promise<RepositoryCheckout> {
    if (!this.deps.may(connection.hostId, 'host.git.read')) throw new Error('This connection cannot read Git status.')
    const { api } = connection
    if (connection.facts.value('capabilities')?.checkoutStatus === true) {
      const repository = await api.gitRepositoryStatus(input.cwd, { checkout: input.detail })
      if (!repository.checkout) throw new Error("The host did not return this checkout's status.")
      return { ...repository, checkout: repository.checkout }
    }
    let repository = await api.gitRepositoryStatus(input.cwd)
    const state = await api.gitRefreshState(input.cwd, { includeDetails: input.detail === 'full' })
    if (state && state.branch !== repository.branch) repository = await api.gitRepositoryStatus(input.cwd)
    return { ...repository, checkout: checkoutStatus(repository, state) }
  }

  private async readBranchPage(connection: HostConnection, input: BranchListInput, cursor?: number): Promise<GitBranchPage> {
    if (!this.deps.may(connection.hostId, 'host.git.read')) throw new Error('This connection cannot read Git branches.')
    const { api } = connection
    const page: GitBranchPageInput = { cwd: input.cwd, limit: BRANCH_PAGE_SIZE }
    if (input.query) page.query = input.query
    if (cursor !== undefined) page.cursor = cursor
    if (connection.facts.value('capabilities')?.gitBranchPage === true) return api.gitBranchPage(page)
    const [listed, repository] = await Promise.all([
      api.worktreeBranches(projectContext(input.cwd, this.deps.organizationId()), { skipFetch: true }),
      api.gitRepositoryStatus(input.cwd),
    ])
    return pageOfBranches({
      listed,
      currentBranch: repository.branch,
      isRepository: repository.isRepository,
      hasPrimaryRemote: !!repository.primaryRemoteName,
    }, page)
  }

  private async checkOut(api: HostApi, target: CheckoutTarget, branch: Pick<BranchRef, 'name' | 'remoteOnly'>, create: boolean): Promise<string> {
    if (target.chooseBranch) {
      await target.chooseBranch(branch, create)
      return branch.name
    }
    const result = await api.gitCheckoutBranch(target.context(), branch.name, { remoteOnly: branch.remoteOnly, ...(create && { create: true }) })
    if (!result.success) throw new Error(result.error || (create ? 'Could not create the branch.' : 'Could not switch the branch.'))
    return result.gitContext?.branch ?? branch.name
  }

  private write<T>(target: CheckoutTarget, kind: CheckoutWork['kind'], run: (write: CheckoutWrite) => Promise<T>): Promise<T> {
    const key = checkoutKey(target.hostId, target.cwd)
    const done = (this.queues.get(key) ?? Promise.resolve()).then(() => this.perform(target, key, kind, run))
    const tail: Promise<void> = done.then(() => {}, () => {}).then(() => {
      if (this.queues.get(key) !== tail) return
      this.queues.delete(key)
      this.setWork(key, null)
    })
    this.queues.set(key, tail)
    if (!this.work.has(key)) this.setWork(key, { kind, phase: null })
    return done
  }

  private async perform<T>(target: CheckoutTarget, key: string, kind: CheckoutWork['kind'], run: (write: CheckoutWrite) => Promise<T>): Promise<T> {
    this.setWork(key, { kind, phase: null })
    const connection = this.deps.connectionFor(target.hostId)
    if (connection?.state.readiness !== 'ready') throw new Error('This host cannot be reached now.')
    const generation = connection.state.sessionGeneration
    const scope = this.deps.scope()
    const ensureSameConnection = () => {
      const isSameConnection = this.deps.connectionFor(target.hostId) === connection && connection.state.readiness === 'ready' && connection.state.sessionGeneration === generation
      if (!isSameConnection || this.deps.scope() !== scope) throw new Error('The connection changed.')
    }
    const ensureCurrent = () => {
      ensureSameConnection()
      if (!this.deps.may(target.hostId, 'host.git.write')) throw new Error('This connection cannot change source control.')
      if (!target.isCurrent()) throw new Error('This checkout is no longer available.')
    }
    try {
      ensureCurrent()
      const result = await run({ api: connection.api, connection, ensureCurrent })
      ensureSameConnection()
      return result
    } finally {
      this.refreshCheckout(target.hostId, target.cwd)
    }
  }

  private setWork(key: string, work: CheckoutWork | null): void {
    const shown = this.work.get(key) ?? null
    if (shown?.kind === work?.kind && shown?.phase === work?.phase && shown?.cancel === work?.cancel) return
    if (work) this.work.set(key, work)
    else this.work.delete(key)
    this.changes.notify()
  }
}
