import { CheckoutStore } from './checkout.store.svelte'
import { isChat, NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import type { SessionFolder } from '@solus/contracts/codebases'
import { sameHostPath } from '@solus/contracts/host-path'
import { createAppContext } from '../app/create-app-context'
import { parseBranchRefs, gitCheckoutFromState, sameGitCheckout, type GitCheckout, type GitProjectRefs, type GitState, type GitStateOptions, type IpcContext, type Place, type RunConfig, type RunLocation, type Session, type WorktreeEntry } from '@solus/contracts/types'
import { formatBranchDisplayName } from '../../lib/git-context'
import type { HostApi } from '@solus/client-core/host-api'
import { hostKey } from '@solus/client-core/host-key'
import { serverConnections } from '@solus/client-core/server-connections'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { hosts } from '../hosts/hosts.svelte'
import { adoptGit, checkoutGit, isChatRun, isDispatch, pendingClone, projectHome, projectRoot, runHost, samePlace, startsWorktree, workingPlace, worktreeBaseBranch } from '../workspace/run-location'

export type GitRefreshLevel = 'status' | 'details' | 'full'

export interface GitRefreshResult {
  status: boolean
  details: boolean
  refs: boolean
  registration: boolean
  ok: boolean
  error?: string
}

interface GitFacetOutcome {
  ok: boolean
  error?: string
}

interface GitStatusOutcome extends GitFacetOutcome {
  refsApplied?: boolean
}

interface RegisteredGitEnvironment {
  serverId: string
  generation: number
  cwd: string
  gitContext: GitCheckout | null
}

interface LiveFacets {
  status: boolean
  details: boolean
  refs: boolean
}

const NO_LIVE_FACETS: LiveFacets = { status: false, details: false, refs: false }

const DETAILS_CURRENT_MS = 60_000

function withoutRefs({ refs: _refs, ...status }: GitState): GitState {
  return status
}

function gitErrorText(error: Parameters<typeof String>[0]): string {
  return error instanceof Error ? error.message : String(error)
}

function gitFailure(doing: string, reason?: string): string {
  const detail = reason?.trim()
  return detail ? `${doing}: ${detail}` : doing
}

export interface SessionStartTarget {
  workingDirectory: string
  gitContext: GitCheckout | null
  worktreeBaseBranch: string | null
}

export interface SessionEnvironmentWorkspace {
  activeTabId: string
  tabOrder: string[]
  readonly defaultRunConfig: RunConfig
  runFor(sourceId: string): RunConfig | undefined
  moveRun(sourceId: string, next: RunLocation): void
  sessionFor(sourceId: string): Session | undefined
  ctxFor(sourceId: string): IpcContext
  apiFor?(sourceId: string): HostApi
  serverIdFor?(sourceId: string): string
  apiForSession?(sessionId: string): HostApi
  projectDefaultBranchFor?(run: RunConfig): string | null
}

export type EnvironmentKind = 'workspace' | 'branch' | 'worktree'

export interface SessionEnvironment {
  cwd: string | null
  checkout: GitCheckout | null
  kind: EnvironmentKind
  name: string
  branch: string | null
  targetBranch: string | null
  isolated: boolean
  pending: boolean
  repoRoot: string | null
  worktreePath: string | null
  status: GitState | null | undefined
}

export type SessionFolderPlace = Pick<SessionFolder, 'path' | 'repositoryPath'>

function sessionFolderAt(session: Session | undefined, cwd: string): SessionFolder | undefined {
  return session?.sessionFolders.find((folder) => sameHostPath(folder.path, cwd))
}

export function environmentProjectKey(environment: SessionEnvironment, run?: RunConfig | null): string {
  return (isDispatch(run) ? projectRoot(run) : null)
    ?? environment.repoRoot
    ?? environment.cwd
    ?? (isChatRun(run) ? NEW_CHAT_DIRECTORY : '~')
}

export function environmentBranchKey(environment: SessionEnvironment, run?: RunConfig | null): string {
  const branch = environment.branch ?? 'no branch'
  const worktreeSuffix = environment.isolated ? ' (worktree)' : ''
  return `${environmentProjectKey(environment, run)}::${branch}${worktreeSuffix}`
}

const WORKSPACE_NAME = 'Workspace'
const PENDING_WORKTREE_NAME = 'New worktree'

export class SessionEnvironmentStore {
  constructor(readonly checkouts = new CheckoutStore()) {}
  byCwd = $state<Record<string, GitState | null>>({})
  refsByRoot = $state<Record<string, GitProjectRefs>>({})
  private workspace: SessionEnvironmentWorkspace | null = null
  private inflight = new Map<string, Promise<GitFacetOutcome>>()
  private refsInflight = new Map<string, Promise<GitFacetOutcome>>()
  private refsLoading = new SvelteSet<string>()
  private refsFetching = new SvelteSet<string>()
  private lastRefresh = new Map<string, number>()
  private detailsLastRefresh = new Map<string, number>()
  private refsLastRefresh = new Map<string, number>()
  private detailWatchers = new Map<string, number>()
  private detailRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private versions = new Map<string, number>()
  private dispatchRootByTarget = new SvelteMap<string, string | null>()
  private dispatchBranchesByTarget = new SvelteMap<string, string[]>()
  private dispatchBranchesLoading = new SvelteSet<string>()
  private dispatchRefsInflight = new Map<string, Promise<boolean>>()
  private readonly registrations = new Map<string, RegisteredGitEnvironment>()
  private registrationsInflight = new WeakMap<Session, { fingerprint: string; promise: Promise<string | undefined> }>()
  private readonly registrationGenerationByServerId = new Map<string, number>()

  bindWorkspace(workspace: SessionEnvironmentWorkspace): void {
    this.workspace = workspace
  }

  invalidateRegistrationsForHost(serverId: string): void {
    const generation = this.registrationGenerationByServerId.get(serverId) ?? 0
    this.registrationGenerationByServerId.set(serverId, generation + 1)
  }

  private statusForHost(serverId: string, cwd: string): GitState | null | undefined {
    return this.byCwd[hostKey(serverId, cwd)]
  }

  private refsForHost(serverId: string, projectRoot: string): GitProjectRefs {
    const refs = this.refsByRoot[hostKey(serverId, projectRoot)]
    if (!refs) return { worktrees: [], branches: [] }
    return {
      branches: refs.branches,
      worktrees: refs.worktrees.map((entry) => {
        const state = this.checkouts.get(serverId, entry.path)
        return state ? { ...entry, branch: state.checkout?.branch ?? '' } : entry
      }),
    }
  }

  environmentFor(run?: RunConfig | null): SessionEnvironment {
    if (!this.workspace) throw new Error('SessionEnvironmentStore must be bound to a workspace')
    const target = run ?? this.workspace.defaultRunConfig
    const attachedCheckout = checkoutGit(target)
    const wantsWorktree = startsWorktree(target)
    const baseBranch = worktreeBaseBranch(target)
    const place = workingPlace(target)
    if (!place) return this.project(null, null, null, false, null)
    const cwd = place.path
    const status = this.statusFor(place.serverId, cwd)
    const checkout = this.checkouts.resolve(place.serverId, cwd, gitCheckoutFromState(status, attachedCheckout?.worktreePath, attachedCheckout?.repoRoot) ?? attachedCheckout)
    return this.project(cwd, checkout, status, wantsWorktree, baseBranch)
  }

  environmentIn(run: RunConfig | null | undefined, folder: SessionFolderPlace | null | undefined): SessionEnvironment {
    if (!folder) return this.environmentFor(run)
    if (!this.workspace) throw new Error('SessionEnvironmentStore must be bound to a workspace')
    const serverId = runHost(run ?? this.workspace.defaultRunConfig)
    const status = this.statusFor(serverId, folder.path)
    const isWorktree = !sameHostPath(folder.path, folder.repositoryPath)
    const detected = gitCheckoutFromState(status, isWorktree ? folder.path : undefined, isWorktree ? folder.repositoryPath : undefined)
    return this.project(folder.path, this.checkouts.resolve(serverId, folder.path, detected), status, false, null)
  }

  private project(
    cwd: string | null,
    checkout: GitCheckout | null,
    status: GitState | null | undefined,
    wantsWorktree: boolean,
    baseBranch: string | null,
  ): SessionEnvironment {
    const isolated = !!checkout?.worktreePath
    const pending = wantsWorktree && !isolated

    if (!checkout) {
      return {
        cwd,
        checkout: null,
        kind: 'workspace',
        name: pending ? PENDING_WORKTREE_NAME : WORKSPACE_NAME,
        branch: null,
        targetBranch: baseBranch,
        isolated: false,
        pending,
        repoRoot: status?.repoRoot ?? null,
        worktreePath: null,
        status,
      }
    }

    return {
      cwd,
      checkout,
      kind: isolated ? 'worktree' : 'branch',
      name: pending ? PENDING_WORKTREE_NAME : checkout.branch
        ? formatBranchDisplayName(checkout.branch, checkout.targetBranch, isolated)
        : 'Detached HEAD',
      branch: checkout.branch,
      targetBranch: checkout.targetBranch,
      isolated,
      pending,
      repoRoot: checkout.repoRoot ?? status?.repoRoot ?? null,
      worktreePath: checkout.worktreePath ?? null,
      status,
    }
  }

  async refreshEnvironment(
    workspace: SessionEnvironmentWorkspace,
    opts: { sourceId?: string; cwd?: string; level?: GitRefreshLevel; force?: boolean; worktreeRequested?: boolean } = {},
  ): Promise<GitRefreshResult> {
    const sourceId = opts.sourceId ?? workspace.activeTabId
    const run = workspace.runFor(sourceId)
    const target = run ?? workspace.defaultRunConfig
    const level = opts.level ?? 'status'
    if (pendingClone(target)) return { status: false, details: false, refs: false, registration: false, ok: false, error: 'This session has no folder until it is sent.' }
    const working = workingPlace(target)
    const cwd = opts.cwd ?? working?.path
    if (!working || !cwd || cwd === '~' || isChat(cwd)) return { status: false, details: false, refs: false, registration: false, ok: false, error: 'This session has no Git working directory.' }
    const place: Place = { serverId: working.serverId, path: cwd }
    const serverId = workspace.serverIdFor?.(sourceId)
    if (serverId && !hosts.hasExecution(serverId)) {
      return { status: false, details: false, refs: false, registration: false, ok: false, error: 'This session has no machine to read Git from.' }
    }
    const api = workspace.apiFor?.(sourceId)
    if (!api || !serverId) {
      return { status: false, details: false, refs: false, registration: false, ok: false, error: 'This session has no host binding.' }
    }

    const folder = sessionFolderAt(workspace.sessionFor(sourceId), cwd)
    if (folder) return this.refreshSessionFolder(serverId, folder, level)

    const attachedCheckout = checkoutGit(run)
    const worktreePath = attachedCheckout?.worktreePath
    const worktreeRequested = opts.worktreeRequested ?? startsWorktree(run)
    const movedAway = (): boolean => {
      const current = workingPlace(workspace.runFor(sourceId))
      return !current || !samePlace(current, place)
    }
    const land = (gitContext: GitCheckout | null, baseBranch: string | null): void => {
      const current = workspace.runFor(sourceId)
      if (current) workspace.moveRun(sourceId, adoptGit(current.location, place, gitContext, worktreeRequested ? { baseBranch } : null))
    }

    if (run && attachedCheckout === null && this.statusForHost(serverId, cwd) === undefined) {
      const identity = await api.gitIdentity(cwd).catch(() => null)
      if (identity && !movedAway()) land(gitCheckoutFromState(identity), identity.targetBranch)
    }

    const reused = opts.force === false
      ? this.liveFacets(workspace, serverId, cwd, attachedCheckout)
      : NO_LIVE_FACETS

    const needsDetails = level !== 'status' && (!reused.details || (level === 'full' && !reused.refs))
    const resolved = await this.resolveSessionStartTarget(serverId, cwd, {
      force: opts.force,
      reuseKnownStatus: reused.status,
      details: needsDetails,
      refs: level === 'full' && !reused.refs,
      worktreePath,
      worktreeRequested,
      fallbackGitContext: checkoutGit(workspace.runFor(sourceId)),
    })
    if (!resolved.target) {
      return { status: false, details: false, refs: false, registration: false, ok: false, error: gitFailure('Couldn’t read the working tree', resolved.error) }
    }
    const { gitContext } = resolved.target
    const worktreeBaseBranch = (run && worktreeRequested ? workspace.projectDefaultBranchFor?.(run) : null)
      ?? resolved.target.worktreeBaseBranch

    const supersededError = 'The environment changed during refresh — try again.'
    if (run) {
      if (movedAway()) {
        return { status: true, details: false, refs: false, registration: false, ok: false, error: supersededError }
      }
      land(gitContext, worktreeBaseBranch)
      const session = workspace.sessionFor(sourceId)
      if (session) {
        const registrationError = await this.registerCheckout(api, serverId, session, workspace.ctxFor(sourceId), cwd, gitContext)
        if (registrationError !== undefined) {
          return { status: true, details: false, refs: false, registration: false, ok: false, error: gitFailure('Couldn’t register the Git environment', registrationError) }
        }
      }
    }

    const detailsOutcome: GitStatusOutcome = !needsDetails
      ? { ok: true }
      : resolved.statusOutcome
    const currentStatus = this.statusForHost(serverId, cwd)
    const projectRoot = currentStatus?.repoRoot ?? gitContext?.repoRoot
    const refsOutcome: GitFacetOutcome = level !== 'full' || !projectRoot || reused.refs || detailsOutcome.refsApplied
      ? { ok: true }
      : await this.refreshRefsOutcomeForHost(serverId, projectRoot, workspace.ctxFor(sourceId), { force: true })
    const error = !detailsOutcome.ok
      ? gitFailure('Couldn’t read working-tree changes', detailsOutcome.error)
      : !refsOutcome.ok
        ? gitFailure('Couldn’t list branches and worktrees', refsOutcome.error)
        : undefined
    return {
      status: true,
      details: detailsOutcome.ok,
      refs: refsOutcome.ok,
      registration: true,
      ok: detailsOutcome.ok && refsOutcome.ok,
      error,
    }
  }

  private async refreshSessionFolder(serverId: string, folder: SessionFolderPlace, level: GitRefreshLevel): Promise<GitRefreshResult> {
    const withDetails = level !== 'status'
    const outcome = await this.refreshStatusForHost(serverId, folder.path, { force: true, details: withDetails, bypassCache: withDetails })
    return {
      status: outcome.ok,
      details: outcome.ok,
      refs: outcome.ok,
      registration: false,
      ok: outcome.ok,
      error: outcome.ok ? undefined : gitFailure('Couldn’t read the working tree', outcome.error),
    }
  }

  private async registerCheckout(
    api: HostApi,
    serverId: string,
    session: Session,
    ctx: IpcContext,
    cwd: string,
    gitContext: GitCheckout | null,
  ): Promise<string | undefined> {
    const effectiveCwd = gitContext?.worktreePath ?? cwd
    const generation = this.registrationGenerationByServerId.get(serverId) ?? 0
    const previous = this.registrations.get(session.id)
    const unchanged = previous?.serverId === serverId
      && previous.generation === generation
      && previous.cwd === effectiveCwd
      && sameGitCheckout(previous.gitContext, gitContext)
    if (unchanged) return undefined
    const fingerprint = JSON.stringify([serverId, generation, effectiveCwd, gitContext])
    const inflight = this.registrationsInflight.get(session)
    if (inflight?.fingerprint === fingerprint) return inflight.promise
    const promise = api.gitRegisterEnvironment($state.snapshot(ctx), cwd, $state.snapshot(gitContext))
      .then((): undefined => {
        this.registrations.set(session.id, {
          serverId,
          generation,
          cwd: effectiveCwd,
          gitContext: gitContext ? { ...gitContext } : null,
        })
        return undefined
      }, gitErrorText)
      .finally(() => {
        if (this.registrationsInflight.get(session)?.promise === promise) this.registrationsInflight.delete(session)
      })
    this.registrationsInflight.set(session, { fingerprint, promise })
    return promise
  }

  private liveFacets(
    workspace: SessionEnvironmentWorkspace,
    serverId: string,
    cwd: string,
    gitContext: GitCheckout | null,
  ): LiveFacets {
    const status = this.statusForHost(serverId, cwd)
    if (status === undefined || !this.isWatchedByHost(workspace, serverId, cwd, gitContext)) {
      return NO_LIVE_FACETS
    }
    return {
      status: true,
      details: this.hasCurrentDetails(hostKey(serverId, cwd)),
      refs: !!status && hostKey(serverId, status.repoRoot) in this.refsByRoot,
    }
  }

  private hasCurrentDetails(key: string): boolean {
    const readAt = this.detailsLastRefresh.get(key)
    return readAt !== undefined && Date.now() - readAt < DETAILS_CURRENT_MS
  }

  private isWatchedByHost(
    workspace: SessionEnvironmentWorkspace,
    serverId: string,
    cwd: string,
    gitContext: GitCheckout | null,
  ): boolean {
    const generation = this.registrationGenerationByServerId.get(serverId) ?? 0
    return workspace.tabOrder.some((tabId) => {
      const session = workspace.sessionFor(tabId)
      const registered = session ? this.registrations.get(session.id) : undefined
      return registered?.serverId === serverId
        && registered.generation === generation
        && registered.cwd === cwd
        && (!gitContext || sameGitCheckout(registered.gitContext, gitContext))
    })
  }

  async registerEnvironment(
    workspace: SessionEnvironmentWorkspace,
    sourceId: string,
    cwd: string,
    gitContext: GitCheckout | null,
  ): Promise<void> {
    const session = workspace.sessionFor(sourceId)
    const api = workspace.apiFor?.(sourceId)
    const serverId = workspace.serverIdFor?.(sourceId)
    if (!session || !api || !serverId) return
    await this.registerCheckout(api, serverId, session, workspace.ctxFor(sourceId), cwd, gitContext)
  }

  private async resolveSessionStartTarget(
    serverId: string,
    workingDirectory: string,
    options: {
      force?: boolean
      reuseKnownStatus?: boolean
      details: boolean
      refs: boolean
      worktreePath?: string
      worktreeRequested: boolean
      fallbackGitContext?: GitCheckout | null
    },
  ): Promise<{ target: SessionStartTarget | null; statusOutcome: GitStatusOutcome; error?: string }> {
    let statusOutcome: GitStatusOutcome = { ok: true }
    if (!options.reuseKnownStatus || options.details) {
      statusOutcome = await this.refreshStatusForHost(serverId, workingDirectory, {
        force: options.force ?? true,
        details: options.details,
        refs: options.refs,
        bypassCache: options.details,
      })
      if (!statusOutcome.ok) return { target: null, statusOutcome, error: statusOutcome.error }
    }

    await this.checkouts.ensure(serverId, workingDirectory)
    const status = this.statusForHost(serverId, workingDirectory) ?? null
    const detected = gitCheckoutFromState(status, options.worktreePath, options.fallbackGitContext?.repoRoot)
    const gitContext = this.checkouts.resolve(serverId, workingDirectory, detected
      ?? (status && options.worktreePath ? options.fallbackGitContext ?? null : null))
    return {
      statusOutcome,
      target: {
        workingDirectory,
        gitContext,
        worktreeBaseBranch: options.worktreeRequested && !gitContext?.worktreePath
          ? gitContext?.targetBranch ?? null
          : null,
      },
    }
  }

  async refresh(serverId: string, cwd: string, opts: { force?: boolean; details?: boolean; bypassCache?: boolean } = {}): Promise<boolean> {
    return (await this.refreshStatusForHost(serverId, cwd, opts)).ok
  }

  private pendingStatusRead(key: string, level: 'summary' | 'details' | 'details+refs', force: boolean): Promise<GitStatusOutcome> | undefined {
    const exact = this.inflight.get(`${key}\0${level}`)
    const full = this.inflight.get(`${key}\0details+refs`)
    const details = this.inflight.get(`${key}\0details`)
    if (force) return exact ?? full ?? details ?? this.inflight.get(`${key}\0summary`)
    if (exact || level === 'details+refs') return exact
    if (full || level === 'details') return full
    return details
  }

  private async refreshStatusForHost(
    serverId: string,
    cwd: string,
    opts: { force?: boolean; details?: boolean; bypassCache?: boolean; refs?: boolean } = {},
  ): Promise<GitStatusOutcome> {
    if (isChat(cwd)) return { ok: true }
    const key = hostKey(serverId, cwd)
    const includeDetails = opts.details === true
    const includeRefs = includeDetails && opts.refs === true
    const now = Date.now()
    const refreshTimes = includeDetails ? this.detailsLastRefresh : this.lastRefresh
    const last = refreshTimes.get(key) ?? 0
    if (!opts.force && !includeRefs && now - last < 2_000) return { ok: true }
    if (!opts.force && !includeDetails && this.isLive(serverId, cwd)) return { ok: true }
    const level = includeRefs ? 'details+refs' : includeDetails ? 'details' : 'summary'
    const inflightKey = `${key}\0${level}`
    const existing = this.pendingStatusRead(key, level, opts.force === true)
    if (existing) {
      if (!opts.force) return existing
      await existing
      return this.refreshStatusForHost(serverId, cwd, opts)
    }
    const version = this.versions.get(key) ?? 0
    const api = serverConnections.apiFor(serverId)
    if (includeRefs) this.refsLoading.add(key)
    let requestOptions: GitStateOptions | undefined
    if (includeDetails) {
      requestOptions = { includeDetails: true, bypassCache: opts.bypassCache === true }
      if (includeRefs) requestOptions.includeRefs = true
    }
    const promise = api.gitRefreshState(cwd, requestOptions)
      .then((answer): GitStatusOutcome => {
        const refs = answer?.refs
        const plainStatus = answer ? withoutRefs(answer) : null
        const superseded = (this.versions.get(key) ?? 0) !== version
        const applied = !superseded && this.applyStatus(serverId, cwd, plainStatus, includeDetails)
        this.lastRefresh.set(key, Date.now())
        if (includeDetails && applied) this.detailsLastRefresh.set(key, Date.now())
        else if (includeDetails && superseded) this.scheduleDetailsRefresh(serverId, cwd)
        if (plainStatus && refs) {
          const refsKey = hostKey(serverId, plainStatus.repoRoot)
          this.refsByRoot[refsKey] = { worktrees: refs.worktrees, branches: parseBranchRefs(refs.branches) }
          this.refsLastRefresh.set(refsKey, Date.now())
          return { ok: true, refsApplied: true }
        }
        return { ok: true }
      })
      .catch((error): GitStatusOutcome => ({ ok: false, error: gitErrorText(error) }))
      .finally(() => {
        this.inflight.delete(inflightKey)
        if (includeRefs) this.refsLoading.delete(key)
      })
    this.inflight.set(inflightKey, promise)
    if (includeDetails && this.byCwd[key] === undefined) this.readFirstSummary(api, key, cwd, version)
    return promise
  }

  private readFirstSummary(api: HostApi, key: string, cwd: string, version: number): void {
    const summaryKey = `${key}\0summary`
    if (this.inflight.has(summaryKey)) return
    const promise = api.gitRefreshState(cwd)
      .then((answer): GitStatusOutcome => {
        if (this.byCwd[key] === undefined && (this.versions.get(key) ?? 0) === version) {
          this.byCwd[key] = answer ? withoutRefs(answer) : null
          this.lastRefresh.set(key, Date.now())
        }
        return { ok: true }
      })
      .catch((error): GitStatusOutcome => ({ ok: false, error: gitErrorText(error) }))
      .finally(() => {
        if (this.inflight.get(summaryKey) === promise) this.inflight.delete(summaryKey)
      })
    this.inflight.set(summaryKey, promise)
  }

  set(serverId: string, cwd: string, status: GitState | null): void {
    const key = hostKey(serverId, cwd)
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1)
    const prev = this.byCwd[key]
    const next = this.statusWithVisibleDetails(serverId, cwd, status)
    if (prev !== undefined && JSON.stringify(prev) === JSON.stringify(next)) {
      this.lastRefresh.set(key, Date.now())
      return
    }
    this.byCwd[key] = next
    this.lastRefresh.set(key, Date.now())
    this.onStatusChanged(serverId, cwd)
  }

  private isLive(serverId: string, cwd: string): boolean {
    return !!this.workspace
      && this.statusForHost(serverId, cwd) !== undefined
      && this.isWatchedByHost(this.workspace, serverId, cwd, null)
  }

  private onStatusChanged(serverId: string, cwd: string): void {
    const key = hostKey(serverId, cwd)
    if (this.detailWatchers.has(key)) this.scheduleDetailsRefresh(serverId, cwd)
    else this.detailsLastRefresh.delete(key)
  }

  watchDetails(serverId: string, cwd: string): () => void {
    const key = hostKey(serverId, cwd)
    const previousCount = this.detailWatchers.get(key) ?? 0
    this.detailWatchers.set(key, previousCount + 1)
    if (previousCount === 0 && !(this.isLive(serverId, cwd) && this.hasCurrentDetails(key))) {
      void this.refreshStatusForHost(serverId, cwd, { details: true })
    }
    return () => {
      const remaining = (this.detailWatchers.get(key) ?? 1) - 1
      if (remaining > 0) {
        this.detailWatchers.set(key, remaining)
        return
      }
      this.detailWatchers.delete(key)
      const timer = this.detailRefreshTimers.get(key)
      if (timer) clearTimeout(timer)
      this.detailRefreshTimers.delete(key)
    }
  }

  private applyStatus(serverId: string, cwd: string, status: GitState | null, includeDetails: boolean): boolean {
    const key = hostKey(serverId, cwd)
    const current = this.byCwd[key]
    const next = includeDetails ? status : this.statusWithVisibleDetails(serverId, cwd, status)
    if (JSON.stringify(current) === JSON.stringify(next)) return true
    this.byCwd[key] = next
    if (!includeDetails) this.onStatusChanged(serverId, cwd)
    return true
  }

  private statusWithVisibleDetails(serverId: string, cwd: string, status: GitState | null): GitState | null {
    const key = hostKey(serverId, cwd)
    const previous = this.byCwd[key]
    if (!status || !previous || !this.detailWatchers.has(key) || previous.branch !== status.branch) return status
    const visibleStatus: GitState = { ...status }
    if (previous.branchChanges) visibleStatus.branchChanges = previous.branchChanges
    if (previous.uncommittedTotals) visibleStatus.uncommittedTotals = previous.uncommittedTotals
    if (previous.targetAheadCount !== undefined) visibleStatus.targetAheadCount = previous.targetAheadCount
    if (previous.prUrl) visibleStatus.prUrl = previous.prUrl
    return visibleStatus
  }

  private scheduleDetailsRefresh(serverId: string, cwd: string): void {
    const key = hostKey(serverId, cwd)
    if (!this.detailWatchers.has(key) || this.detailRefreshTimers.has(key)) return
    const timer = setTimeout(() => {
      this.detailRefreshTimers.delete(key)
      if (this.detailWatchers.has(key)) void this.refreshStatusForHost(serverId, cwd, { details: true })
    }, 150)
    this.detailRefreshTimers.set(key, timer)
  }

  statusFor(serverId: string, cwd: string | null | undefined): GitState | null | undefined {
    if (!cwd) return undefined
    const status = this.statusForHost(serverId, cwd)
    const state = this.checkouts.get(serverId, cwd)
    if (!state || !status) return status
    if (!state.checkout) return null
    const checkout = state.checkout
    if (status.branch === checkout.branch && (!checkout.detachedHeadSha || status.headSha === checkout.detachedHeadSha)) return status
    return { ...status, branch: checkout.branch, headSha: checkout.detachedHeadSha ?? status.headSha, targetBranch: checkout.targetBranch, prUrl: undefined }
  }

  async refreshRefs(serverId: string, projectRoot: string, ctx: IpcContext, opts: { force?: boolean } = {}): Promise<boolean> {
    return (await this.refreshRefsOutcomeForHost(serverId, projectRoot, ctx, opts)).ok
  }

  private async refreshRefsOutcomeForHost(serverId: string, projectRoot: string, ctx: IpcContext, opts: { force?: boolean } = {}): Promise<GitFacetOutcome> {
    const key = hostKey(serverId, projectRoot)
    const now = Date.now()
    const last = this.refsLastRefresh.get(key) ?? 0
    if (!opts.force && now - last < 5_000) return { ok: true }
    const existing = this.refsInflight.get(key)
    if (existing) {
      if (!opts.force) return existing
      await existing
      return this.refreshRefsOutcomeForHost(serverId, projectRoot, ctx, opts)
    }
    const api = serverConnections.apiFor(serverId)
    const promise = Promise.allSettled([
      api.worktreeListProject($state.snapshot(ctx)),
      api.worktreeBranches($state.snapshot(ctx), { skipFetch: true }),
    ])
      .then(([worktreesResult, branchesResult]): GitFacetOutcome => {
        const previous = this.refsForHost(serverId, projectRoot)
        const worktrees = worktreesResult.status === 'fulfilled' ? worktreesResult.value : previous.worktrees
        const branches = branchesResult.status === 'fulfilled' ? parseBranchRefs(branchesResult.value) : previous.branches
        this.refsByRoot[key] = { worktrees, branches }
        if (branchesResult.status === 'fulfilled') this.fetchBranches(serverId, projectRoot, ctx)
        const ok = worktreesResult.status === 'fulfilled' && branchesResult.status === 'fulfilled'
        if (ok) this.refsLastRefresh.set(key, Date.now())
        const rejected = worktreesResult.status === 'rejected'
          ? worktreesResult.reason
          : branchesResult.status === 'rejected'
            ? branchesResult.reason
            : undefined
        return { ok, error: ok ? undefined : gitErrorText(rejected) }
      })
      .finally(() => {
        this.refsInflight.delete(key)
        this.refsLoading.delete(key)
      })
    this.refsInflight.set(key, promise)
    this.refsLoading.add(key)
    return promise
  }

  refsFor(serverId: string, projectRoot: string | null | undefined): GitProjectRefs {
    if (!projectRoot) return { worktrees: [], branches: [] }
    return this.refsForHost(serverId, projectRoot)
  }

  private fetchBranches(serverId: string, projectRoot: string, ctx: IpcContext): void {
    const key = hostKey(serverId, projectRoot)
    if (this.refsFetching.has(key)) return
    this.refsFetching.add(key)
    serverConnections.apiFor(serverId).worktreeBranches($state.snapshot(ctx))
      .then((branches) => {
        const refs = this.refsByRoot[key]
        if (refs) refs.branches = parseBranchRefs(branches)
      })
      .catch(() => {})
      .finally(() => this.refsFetching.delete(key))
  }

  refsFetchingFor(serverId: string, projectRoot: string | null | undefined): boolean {
    if (!projectRoot) return false
    return this.refsFetching.has(hostKey(serverId, projectRoot))
  }

  refsLoadingFor(serverId: string, projectRoot: string | null | undefined): boolean {
    if (!projectRoot) return false
    return this.refsLoading.has(hostKey(serverId, projectRoot))
  }

  dispatchWorktreesFor(run: RunConfig | null | undefined): WorktreeEntry[] {
    const pending = pendingClone(run)
    if (!pending) return []
    const serverId = serverConnections.resolveId(pending.serverId)
    const root = this.dispatchRootByTarget.get(hostKey(serverId, pending.repoKey))
    if (!root) return []
    return this.refsForHost(serverId, root).worktrees.filter((worktree) => worktree.path !== root)
  }

  dispatchBranchesFor(run: RunConfig | null | undefined): string[] {
    const pending = pendingClone(run)
    if (!pending) return []
    const serverId = serverConnections.resolveId(pending.serverId)
    const key = hostKey(serverId, pending.repoKey)
    const branches = this.dispatchBranchesByTarget.get(key) ?? []
    const root = this.dispatchRootByTarget.get(key)
    if (!root) return branches
    const worktreeBranches = new Set(
      this.refsForHost(serverId, root).worktrees
        .filter((worktree) => worktree.path !== root)
        .map((worktree) => worktree.branch),
    )
    return branches.filter((branch) => !worktreeBranches.has(branch))
  }

  dispatchBranchesLoadingFor(run: RunConfig | null | undefined): boolean {
    const pending = pendingClone(run)
    if (!pending) return false
    const serverId = serverConnections.resolveId(pending.serverId)
    return this.dispatchBranchesLoading.has(hostKey(serverId, pending.repoKey))
  }

  async refreshDispatchWorktrees(
    run: RunConfig | null | undefined,
    ctxForDirectory: (cwd: string) => IpcContext,
  ): Promise<boolean> {
    const pending = pendingClone(run)
    const home = projectHome(run)
    if (!run || !pending || !home) return false
    const serverId = serverConnections.resolveId(pending.serverId)
    const key = hostKey(serverId, pending.repoKey)
    const existing = this.dispatchRefsInflight.get(key)
    if (existing) return existing
    const targetApi = serverConnections.apiFor(serverId)
    const sourceServerId = serverConnections.resolveId(home.serverId)
    const sourceApi = serverConnections.apiFor(sourceServerId)
    const sourceRoot = projectRoot(run)
    this.dispatchBranchesLoading.add(key)
    const branchesPromise = sourceRoot
      ? sourceApi.worktreeBranches(ctxForDirectory(sourceRoot), { remoteOnly: true })
      : Promise.resolve([])
    const promise = Promise.allSettled([
      targetApi.resolveDispatchHistoryRoots([pending.repoKey]),
      branchesPromise,
    ])
      .then(async ([rootsResult, branchesResult]): Promise<boolean> => {
        const root = rootsResult.status === 'fulfilled'
          ? rootsResult.value.find((candidate) => candidate.repoKey === pending.repoKey)?.path ?? null
          : null
        const branches = branchesResult.status === 'fulfilled' ? parseBranchRefs(branchesResult.value).map((branch) => branch.name) : []
        this.dispatchRootByTarget.set(key, root)
        if (!root) {
          this.dispatchBranchesByTarget.set(key, branches)
          return rootsResult.status === 'fulfilled' && branchesResult.status === 'fulfilled'
        }
        const worktreesOutcome = await this.refreshRefsOutcomeForHost(
          serverId,
          root,
          ctxForDirectory(root),
          { force: true },
        )
        this.dispatchBranchesByTarget.set(key, branches)
        return worktreesOutcome.ok && branchesResult.status === 'fulfilled'
      })
      .catch(() => false)
      .finally(() => {
        this.dispatchBranchesLoading.delete(key)
        this.dispatchRefsInflight.delete(key)
      })
    this.dispatchRefsInflight.set(key, promise)
    return promise
  }
}

export const [getSessionEnvironmentStore, setSessionEnvironmentStore] = createAppContext<SessionEnvironmentStore>('session-environment')
