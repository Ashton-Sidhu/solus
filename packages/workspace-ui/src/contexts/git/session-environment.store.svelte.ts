import { CheckoutStore } from './checkout.store.svelte'
import { isChat } from '@solus/contracts/chat'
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
import { adoptGit, checkoutGit, isDispatch, pendingClone, projectHome, projectRoot, runHost, samePlace, startsWorktree, workingPlace, worktreeBaseBranch } from '../workspace/run-location'

export type GitRefreshLevel = 'status' | 'details' | 'full'

export interface GitRefreshResult {
  status: boolean
  details: boolean
  refs: boolean
  registration: boolean
  ok: boolean
  /** First meaningful failure reason, surfaced to the user when `ok` is false. */
  error?: string
}

interface GitFacetOutcome {
  ok: boolean
  error?: string
}

interface GitStatusOutcome extends GitFacetOutcome {
  /** The status answer carried the project's refs too, so no refs scan is owed. */
  refsApplied?: boolean
}

/** What the host was last told a session's checkout is, and on which
 *  connection, so an unchanged checkout is not registered again. */
interface RegisteredGitEnvironment {
  serverId: string
  generation: number
  cwd: string
  gitContext: GitCheckout | null
}

/** Which reads of a checkout another open session already keeps current. */
interface LiveFacets {
  status: boolean
  details: boolean
  refs: boolean
}

const NO_LIVE_FACETS: LiveFacets = { status: false, details: false, refs: false }

/** How long a details read of a watched checkout is trusted without a change. */
const DETAILS_CURRENT_MS = 60_000

function withoutRefs({ refs: _refs, ...status }: GitState): GitState {
  return status
}

function gitErrorText(error: Parameters<typeof String>[0]): string {
  return error instanceof Error ? error.message : String(error)
}

/** Compose a self-describing failure: what we were doing, then the raw Git
 *  reason when there is one. Callers surface this verbatim in a toast. */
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
  /** Where work happens when no source names a run of its own. */
  readonly defaultRunConfig: RunConfig
  /** The run a source owns. A tab and a session draft both hold one in the same
   *  position, which is why neither needs its own environment refresh. */
  runFor(sourceId: string): RunConfig | undefined
  /** Move a source's run through its owner, so a draft sees a Git answer land. */
  moveRun(sourceId: string, next: RunLocation): void
  /** Only a started session has one — the answer to "is there something for the
   *  host to register this environment against". */
  sessionFor(sourceId: string): Session | undefined
  ctxFor(sourceId: string): IpcContext
  apiFor?(sourceId: string): HostApi
  /** The host that surface belongs to, named by the run rather than recovered
   *  from the API object. Present exactly when `apiFor` is. */
  serverIdFor?(sourceId: string): string
  apiForSession?(sessionId: string): HostApi
  /** The branch the organization set for new worktrees of this run's project,
   *  or null to use the repository's own default (docs/plans/project-model.md §7). */
  projectDefaultBranchFor?(run: RunConfig): string | null
}

export type EnvironmentKind = 'workspace' | 'branch' | 'worktree'

export interface SessionEnvironment {
  /** The folder the run reads files and Git from, or null for a new chat: its
   *  host has not made its folder yet (docs/plans/new-chat-location.md). */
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

/** A session folder as a Git view names it: where the session works, and the repository of that place. */
export type SessionFolderPlace = Pick<SessionFolder, 'path' | 'repositoryPath'>

/** The session folder of `session` at `cwd`, or undefined: the working directory of a session is not one. */
function sessionFolderAt(session: Session | undefined, cwd: string): SessionFolder | undefined {
  return session?.sessionFolders.find((folder) => sameHostPath(folder.path, cwd))
}

/** The folder a run's project is known by. A dispatched run's project is its
 *  home folder, not the clone it works in; any other run's is its repository. */
export function environmentProjectKey(environment: SessionEnvironment, run?: RunConfig | null): string {
  return (isDispatch(run) ? projectRoot(run) : null) ?? environment.repoRoot ?? environment.cwd ?? '~'
}

export function environmentBranchKey(environment: SessionEnvironment, run?: RunConfig | null): string {
  const branch = environment.branch ?? 'no branch'
  const worktreeSuffix = environment.isolated ? ' (worktree)' : ''
  return `${environmentProjectKey(environment, run)}::${branch}${worktreeSuffix}`
}

const WORKSPACE_NAME = 'Workspace'
const PENDING_WORKTREE_NAME = 'New worktree'

/** Renderer authority for session environment identity and live Git state. */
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
  /** By session id: the host holds a session's registration however many
   *  times a tab opens it, so a reopened session does not register again. */
  private readonly registrations = new Map<string, RegisteredGitEnvironment>()
  /** A registration still on the wire. Boot runs several refreshes for one
   *  session at once; the later ones join this rather than asking again. */
  private registrationsInflight = new WeakMap<Session, { fingerprint: string; promise: Promise<string | undefined> }>()
  private readonly registrationGenerationByServerId = new Map<string, number>()

  bindWorkspace(workspace: SessionEnvironmentWorkspace): void {
    this.workspace = workspace
  }

  /** A restarted host has forgotten its session-to-checkout registry. The next
   * environment refresh must restore it even when the checkout did not change. */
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

  /**
   * One projection for every surface that displays where a session runs.
   *
   * Takes the run config rather than a tab id: an environment is a function of
   * three of its fields and nothing else, so a session draft — which has no tab
   * and no session — projects through exactly the same path as a started tab.
   * `undefined` means "nothing chosen yet", which falls back to the default run.
   */
  environmentFor(run?: RunConfig | null): SessionEnvironment {
    if (!this.workspace) throw new Error('SessionEnvironmentStore must be bound to a workspace')
    const target = run ?? this.workspace.defaultRunConfig
    const attachedCheckout = checkoutGit(target)
    // "Will branch" and "branches from X" are separate questions: a run can want
    // a worktree before the host has said which branch it would fork from.
    const wantsWorktree = startsWorktree(target)
    const baseBranch = worktreeBaseBranch(target)
    // The host that holds the folder is the one asked. A clone reads the checkout
    // it copies until Send makes it.
    const place = workingPlace(target)
    if (!place) return this.project(null, null, null, false, null)
    const cwd = place.path
    const status = this.statusFor(place.serverId, cwd)
    const checkout = this.checkouts.resolve(place.serverId, cwd, gitCheckoutFromState(status, attachedCheckout?.worktreePath, attachedCheckout?.repoRoot) ?? attachedCheckout)
    return this.project(cwd, checkout, status, wantsWorktree, baseBranch)
  }

  /**
   * The environment of one session folder of a run (docs/plans/codebases.md
   * §8), or of the run itself when `folder` is null. A session folder has its
   * own checkout and status, read by its path on the run host. It never asks
   * for a new worktree: only the working directory of a run starts one. A
   * folder whose path is not its repository is a worktree in a task folder.
   */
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

  /**
   * Refresh every Git facet requested for one source's checkout, and land the
   * answer on the run that source owns.
   *
   * A *source* is a tab or a session draft. Where work will happen is a fact
   * about a run config and the machine it names, never about having a session
   * yet, so both resolve through this one path — including a draft pointed at
   * another host, whose directory only that host can describe. With neither, an
   * empty workspace's own start defaults are the target.
   *
   * A refresh reads the host by default, which is what a caller needs after a
   * Git mutation. `force: false` accepts the store's live state: when an open
   * session is registered on the same host, directory, and checkout, the host's
   * watcher already keeps that status live, so the source takes it instead of
   * reading it again.
   *
   * A `cwd` that is a session folder of the source is not where its run works.
   * Its answer goes to the status cache only: nothing lands on the run, and the
   * host registers nothing (the host watches the folders of a session itself).
   */
  async refreshEnvironment(
    workspace: SessionEnvironmentWorkspace,
    opts: { sourceId?: string; cwd?: string; level?: GitRefreshLevel; force?: boolean; worktreeRequested?: boolean } = {},
  ): Promise<GitRefreshResult> {
    const sourceId = opts.sourceId ?? workspace.activeTabId
    const run = workspace.runFor(sourceId)
    const target = run ?? workspace.defaultRunConfig
    const level = opts.level ?? 'status'
    // A clone has no folder until Send. Its branch list reads the checkout it
    // copies, which the run did not leave when it chose the clone.
    if (pendingClone(target)) return { status: false, details: false, refs: false, registration: false, ok: false, error: 'This session has no folder until it is sent.' }
    const working = workingPlace(target)
    const cwd = opts.cwd ?? working?.path
    if (!working || !cwd || cwd === '~' || isChat(cwd)) return { status: false, details: false, refs: false, registration: false, ok: false, error: 'This session has no Git working directory.' }
    const place: Place = { serverId: working.serverId, path: cwd }
    // The host that holds the directory is the only one that can read it, and
    // the run is what names that host. A host this client does not know (it was
    // deleted) or one that runs nothing (the workspace service) has no checkout.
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
    // The source moved to a different checkout while a read was in flight, so
    // its answer describes a directory the source has left.
    const movedAway = (): boolean => {
      const current = workingPlace(workspace.runFor(sourceId))
      return !current || !samePlace(current, place)
    }
    // A draft's run is replaced on every edit, so an answer lands on the run the
    // source owns when it arrives, not the one it owned when the read began.
    const land = (gitContext: GitCheckout | null, baseBranch: string | null): void => {
      const current = workspace.runFor(sourceId)
      if (current) workspace.moveRun(sourceId, adoptGit(current.location, place, gitContext, worktreeRequested ? { baseBranch } : null))
    }

    // On a genuinely cold load nothing can render a session's environment until
    // Git answers: the sidebar can't group it, the home can't offer the worktree
    // toggle. Land identity first — repo + branch, all O(1) — and let the
    // working-tree scan below overwrite it. Both passes agree on every field, so
    // nothing re-keys or flickers. A cold target has no checkout yet, so the
    // provisional answer is always a plain branch. With no run there is nothing
    // to land it on: the default run projects from the status cache alone.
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
    // The project's shared default branch, when the organization set one, is
    // where a new worktree starts; else the branch the host detected.
    const worktreeBaseBranch = (run && worktreeRequested ? workspace.projectDefaultBranchFor?.(run) : null)
      ?? resolved.target.worktreeBaseBranch

    // Landing a result on a source that has moved on is not a failure; report it
    // as superseded so callers don't flash a misleading error.
    const supersededError = 'The environment changed during refresh — try again.'
    if (run) {
      if (movedAway()) {
        return { status: true, details: false, refs: false, registration: false, ok: false, error: supersededError }
      }
      // Keep the request even when this host named no branch to fork from, or an
      // unresolvable checkout would silently cancel the worktree.
      land(gitContext, worktreeBaseBranch)
      // A draft has no session for the host to hold an environment against, and
      // nothing is running in it yet — registration waits until Send makes one.
      const session = workspace.sessionFor(sourceId)
      if (session) {
        const registrationError = await this.registerCheckout(api, serverId, session, workspace.ctxFor(sourceId), cwd, gitContext)
        if (registrationError !== undefined) {
          return { status: true, details: false, refs: false, registration: false, ok: false, error: gitFailure('Couldn’t register the Git environment', registrationError) }
        }
      }
    }

    // A full refresh asks for refs on the same round trip as the details. A
    // reused checkout skips each facet another source has already read.
    const detailsOutcome: GitStatusOutcome = !needsDetails
      ? { ok: true }
      : resolved.statusOutcome
    const currentStatus = this.statusForHost(serverId, cwd)
    const projectRoot = currentStatus?.repoRoot ?? gitContext?.repoRoot
    // A host that predates refs-with-status answers without them; scan separately.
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

  /** Read one session folder again, after a Git action there or when a person
   *  asks. Its branch picker reads the refs of its repository when it opens. */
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

  /** Tell the host which checkout a session runs in, once per distinct answer
   *  per connection. Resolves to the failure text, or undefined when the host
   *  now knows — including when it already did. */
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
        // A copy: the same object becomes the run's reactive checkout, and a
        // later in-place branch update must not rewrite this record.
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

  /** The facets of a checkout this store already holds live, so a source there
   *  need not read them again. Nothing is live unless an open session keeps the
   *  host watching the checkout. */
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

  /** Details are not pushed. A details read stays current until a status change
   *  lands with no surface watching details, or until it is too old to trust. */
  private hasCurrentDetails(key: string): boolean {
    const readAt = this.detailsLastRefresh.get(key)
    return readAt !== undefined && Date.now() - readAt < DETAILS_CURRENT_MS
  }

  /** Whether an open session is registered on this checkout with the current
   *  host generation. The host watches every registered checkout and pushes its
   *  status, so this is when a cached status is still live. A source with no
   *  checkout yet is a new tab in that directory, which shares it. */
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

  /** Register a checkout the caller resolved itself — a resume reads identity on
   *  its critical path — so the refresh that follows finds it already known and
   *  does not register it a second time. Failure is left to that refresh. */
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

  /** Resolve where a session will start. Callers apply this snapshot as one unit
   * so directory, checkout, and worktree intent cannot come from different
   * refresh ticks. */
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
    // Retain worktree routing while detached instead of treating a valid
    // checkout as a non-repository.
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

  /** Resolves to true when the status fetch succeeded, false when it threw. */
  async refresh(serverId: string, cwd: string, opts: { force?: boolean; details?: boolean; bypassCache?: boolean } = {}): Promise<boolean> {
    return (await this.refreshStatusForHost(serverId, cwd, opts)).ok
  }

  /** A details read contains the summary too. Only normal consumers may join
   * a broader read; a forced refresh must run after any pending exact read. */
  private pendingStatusRead(key: string, level: 'summary' | 'details' | 'details+refs', force: boolean): Promise<GitStatusOutcome> | undefined {
    const exact = this.inflight.get(`${key}\0${level}`)
    const full = this.inflight.get(`${key}\0details+refs`)
    const details = this.inflight.get(`${key}\0details`)
    // Any earlier scan can carry pre-mutation summary fields. A forced read
    // waits for it even when the new request asks for a different detail level.
    if (force) return exact ?? full ?? details ?? this.inflight.get(`${key}\0summary`)
    if (exact || level === 'details+refs') return exact
    if (full || level === 'details') return full
    return details
  }

  /** Status/details scan that also carries the failure reason, for callers that
   *  report it (e.g. the Environment panel's refresh button). */
  private async refreshStatusForHost(
    serverId: string,
    cwd: string,
    opts: { force?: boolean; details?: boolean; bypassCache?: boolean; refs?: boolean } = {},
  ): Promise<GitStatusOutcome> {
    // A chat has no repository, and a new chat has no folder yet.
    if (isChat(cwd)) return { ok: true }
    const key = hostKey(serverId, cwd)
    const includeDetails = opts.details === true
    // Refs only ride along with a details scan; a summary stays the cheap read
    // the watcher and every completed edit can afford.
    const includeRefs = includeDetails && opts.refs === true
    const now = Date.now()
    const refreshTimes = includeDetails ? this.detailsLastRefresh : this.lastRefresh
    const last = refreshTimes.get(key) ?? 0
    if (!opts.force && !includeRefs && now - last < 2_000) return { ok: true }
    // The host pushes a watched checkout's status, so the cache already holds it.
    if (!opts.force && !includeDetails && this.isLive(serverId, cwd)) return { ok: true }
    const level = includeRefs ? 'details+refs' : includeDetails ? 'details' : 'summary'
    const inflightKey = `${key}\0${level}`
    const existing = this.pendingStatusRead(key, level, opts.force === true)
    // A forced lifecycle refresh must observe state after the existing scan,
    // rather than silently joining a request that may predate a Git mutation.
    if (existing) {
      if (!opts.force) return existing
      await existing
      return this.refreshStatusForHost(serverId, cwd, opts)
    }
    const version = this.versions.get(key) ?? 0
    // A path names a folder on one machine only, so the read goes to its host.
    const api = serverConnections.apiFor(serverId)
    if (includeRefs) this.refsLoading.add(key)
    let requestOptions: GitStateOptions | undefined
    if (includeDetails) {
      requestOptions = { includeDetails: true, bypassCache: opts.bypassCache === true }
      if (includeRefs) requestOptions.includeRefs = true
    }
    const promise = api.gitRefreshState(cwd, requestOptions)
      .then((answer): GitStatusOutcome => {
        // Refs are not status: they are keyed by project, not checkout, and a
        // watcher push never supersedes them.
        const refs = answer?.refs
        const plainStatus = answer ? withoutRefs(answer) : null
        // A watcher push that landed while this request ran is newer.
        const superseded = (this.versions.get(key) ?? 0) !== version
        const applied = !superseded && this.applyStatus(serverId, cwd, plainStatus, includeDetails)
        this.lastRefresh.set(key, Date.now())
        // Details count as current only once they reach the store. A read a
        // push superseded is read again for a surface that still shows them.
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

  /** A details read waits for the change counts and a pull request lookup. A
   *  checkout with no status yet reads the summary beside it, so its branch
   *  shows without that wait. The host answers both from one status scan. The
   *  summary fills only an empty slot: the details answer, or a watcher push,
   *  is the same scan or newer. A later summary read joins this one, not the
   *  details read. */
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

  /** Land a status pushed from the main-process Git watcher. */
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

  /** Whether the cached status of this checkout is kept current by host pushes. */
  private isLive(serverId: string, cwd: string): boolean {
    return !!this.workspace
      && this.statusForHost(serverId, cwd) !== undefined
      && this.isWatchedByHost(this.workspace, serverId, cwd, null)
  }

  /** A status change moves the details too: re-read them for a watching
   *  surface, or mark them stale so the next surface to watch reads them. */
  private onStatusChanged(serverId: string, cwd: string): void {
    const key = hostKey(serverId, cwd)
    if (this.detailWatchers.has(key)) this.scheduleDetailsRefresh(serverId, cwd)
    else this.detailsLastRefresh.delete(key)
  }

  watchDetails(serverId: string, cwd: string): () => void {
    const key = hostKey(serverId, cwd)
    const previousCount = this.detailWatchers.get(key) ?? 0
    this.detailWatchers.set(key, previousCount + 1)
    // A reactive consumer can unsubscribe and subscribe again while the same
    // checkout remains visible. Only the first live consumer starts a scan;
    // later consumers share the same status and refresh timer. A tab switch
    // back to a watched checkout whose details are current reads nothing.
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

  /** Whether the answer landed; a details answer for another checkout does not. */
  private applyStatus(serverId: string, cwd: string, status: GitState | null, includeDetails: boolean): boolean {
    const key = hostKey(serverId, cwd)
    const current = this.byCwd[key]
    // A details answer includes the summary too. Watcher versions reject older
    // answers before this method, so a current full answer updates every field.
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

  /** Refs scan that also carries the failure reason, for callers that report it. */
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
    // The refs on disk answer at once; a fetch can take seconds on a large
    // remote, so it runs behind them and replaces the branches when it lands.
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

  /** Whether a worktree/branch scan is in flight for this project, so a picker
   *  that has nothing cached yet can say it is loading rather than say the repo
   *  has no branches. */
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

  /** Whether the branches on screen are waiting for a fetch from the remote. */
  refsFetchingFor(serverId: string, projectRoot: string | null | undefined): boolean {
    if (!projectRoot) return false
    return this.refsFetching.has(hostKey(serverId, projectRoot))
  }

  refsLoadingFor(serverId: string, projectRoot: string | null | undefined): boolean {
    if (!projectRoot) return false
    return this.refsLoading.has(hostKey(serverId, projectRoot))
  }

  /** Existing isolated worktrees from this device's checkout on the selected
   * host. The base checkout is absent because dispatched sessions stay isolated. */
  dispatchWorktreesFor(run: RunConfig | null | undefined): WorktreeEntry[] {
    const pending = pendingClone(run)
    if (!pending) return []
    const serverId = serverConnections.resolveId(pending.serverId)
    const root = this.dispatchRootByTarget.get(hostKey(serverId, pending.repoKey))
    if (!root) return []
    return this.refsForHost(serverId, root).worktrees.filter((worktree) => worktree.path !== root)
  }

  /** Origin branches that do not already have a worktree on the target. A
   * branch appears once in the picker: as its existing worktree when present,
   * otherwise as the source for a new target worktree. */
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

  /** Load device-scoped target worktrees and source origin branches together. */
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
    // Origin branches are listed from the checkout the clone copies.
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
        // Do not expose an origin branch until the target worktrees are known.
        // Otherwise a branch that already has a worktree briefly looks new and
        // can create a duplicate when selected during the refresh.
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
