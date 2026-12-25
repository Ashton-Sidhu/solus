import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { isAbsolute, resolve, sep } from 'node:path'
import type { Activity, ActivityKind, ActivitySubject } from '@solus/contracts/activity'
import { isChat, NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import type { Project } from '@solus/contracts/projects'
import { PROJECT_SETUP_SCRIPT_STEP } from '@solus/contracts/setup-card'
import type { ExecutionPreferences } from '@solus/contracts/settings'
import type { GitCheckout, GitCheckoutBranchResult } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import type { CheckoutService } from '../../git/checkout-service'
import { gitOutputPath, runAsync } from '../../git/exec'
import { gitName } from '../../git/git-name'
import { resolveRepoRoot } from '../../git/git-helpers'
import { findTaskFolderContaining } from '../../git/task-folder-store'
import { getDefaultBranch, getWorkingBranch } from '../../git/worktree-manager'
import { worktreePathFor } from '../../git/worktree-path'
import { createLogger } from '../../logger'
import type { PendingCheckoutMove } from '../../data/sessions/session-records'
import { resolveHomePath } from '../../platform/paths'
import { projectSetupScriptOf, runProjectSetupScript, type ProjectSetupScriptResult } from '../projects/project-setup-script'
import type { SessionTaskFolders } from './session-task-folders'

const log = createLogger('worktree', 'worktree-move.ts')


export type WorktreeMoveTarget =
  | { kind: 'new'; baseBranch?: string; branchName?: string; namePrompt?: string; exactBranch?: string }
  | { kind: 'existing'; path: string }

export interface WorktreeMoveRequest {
  sessionId: string
  cwd: string
  target: WorktreeMoveTarget
  actor: Actor
  preferences?: ExecutionPreferences
  signal?: AbortSignal
}

export interface AgentMoveRequest extends Omit<WorktreeMoveRequest, 'target'> {
  checkout: string
  branch?: string
  baseBranch?: string
  removeWorktree?: boolean
  continueWith?: string
}

export interface AgentMoveResult {
  success: boolean
  error?: string
  directory?: string
  branch?: string | null
  steps: string[]
  movesAtTurnEnd: boolean
  notes?: string[]
}

interface MoveStep {
  says: string
  changes?: string
  run: () => Promise<string | void>
}

interface AgentMoveStart {
  from: string
  fromReal: string
  checkouts: Array<RepositoryCheckout & { real: string | null }>
  projectFolder: string
  leavesWorktree: boolean
  removeFrom: MoveStep
}

interface LeftWorktree {
  from: string
  projectFolder: string
}

type DeferredMovePlan = { directory: string; branch: string; steps: MoveStep[]; sameCheckout: boolean; from: string; projectFolder: string }

type WorkspaceMove = Extract<PendingCheckoutMove, { kind: 'workspace' }>

type AgentMovePlan =
  | { refusal: string }
  | WorkspaceMove
  | { moveNow: WorktreeMoveTarget; steps: MoveStep[]; leaves: LeftWorktree | null }
  | DeferredMovePlan

export interface WorktreeMoveRuntime {
  readonly checkouts: Pick<CheckoutService, 'create' | 'refresh'>
  getGitContext(sessionId: string): GitCheckout | undefined
  trackWorktreeMove(sessionId: string, controller: AbortController): () => void
  moveSessionCheckout(sessionId: string, directory: string, checkout: GitCheckout): Promise<void>
  boundDirectories(): Iterable<[sessionId: string, directory: string]>
  holdNextTurn(sessionId: string, finish: (() => Promise<void>) | null, move: PendingCheckoutMove | null): void
  storedHeldMoves(): Promise<Array<{ sessionId: string; move: PendingCheckoutMove }>>
  moveContext(sessionId: string): Pick<WorktreeMoveRequest, 'actor' | 'preferences'>
  continueSession(sessionId: string, prompt: string): Promise<void>
  recordActivity(subject: ActivitySubject & { kind: 'session' }, actor: Actor, kind: ActivityKind): Promise<Activity>
  nameWorktreeBranch(sessionId: string, checkout: GitCheckout, prompt: string, actor: Actor | undefined, preferences?: ExecutionPreferences): Promise<void>
  sessionProject(sessionId: string, actor: Actor): Promise<Project | null>
  readonly taskFolders: Pick<SessionTaskFolders, 'plansFor' | 'createForMove' | 'leave'>
  workspaceFolder(folder: string, sessionId: string, actor: Actor): Promise<string>
  moveWorkspace(sessionId: string, from: string, folder: string, actor: Actor): Promise<void>
}

export interface WorktreeStatus {
  directory: string
  checkout: GitCheckout | null
  checkouts: Array<RepositoryCheckout & {
    holdsSession: boolean
    changes: number
    sessions: string[]
  }>
}

interface TurnEndMove {
  work: () => Promise<string[]>
  continueWith?: string
  started?: Promise<TurnEndMoveResult>
}

interface TurnEndMoveResult {
  error: string | null
  notes: string[]
}

export class WorktreeMover {
  private readonly tails = new Map<string, Promise<unknown>>()
  private readonly turnEndMoves = new Map<string, TurnEndMove>()

  constructor(private readonly runtime: WorktreeMoveRuntime) {}

  boundDirectory(sessionId: string, fallback: string): string | null {
    const bound = this.runtime.getGitContext(sessionId)
    const directory = bound?.worktreePath ?? bound?.repoRoot ?? fallback
    return directory && directory !== '~' && directory !== NEW_CHAT_DIRECTORY ? resolveHomePath(directory) : null
  }

  async status(sessionId: string, fallback: string): Promise<WorktreeStatus | null> {
    const directory = this.boundDirectory(sessionId, fallback)
    if (!directory) return null
    const checkouts = await repositoryCheckouts(directory)
    if (checkouts.length === 0) return null
    const realDirectory = await realpathOrNull(directory)
    return {
      directory,
      checkout: this.runtime.getGitContext(sessionId) ?? null,
      checkouts: await Promise.all(checkouts.map(async (checkout) => ({
        ...checkout,
        holdsSession: !!realDirectory && await realpathOrNull(checkout.path) === realDirectory,
        changes: await changedFiles(checkout.path),
        sessions: await this.sessionsIn(checkout.path, sessionId),
      }))),
    }
  }

  move(request: WorktreeMoveRequest): Promise<GitCheckoutBranchResult> {
    return this.queue(request.sessionId, async () => (await this.moveNow(request)).result)
  }

  async moveForAgent(request: AgentMoveRequest): Promise<AgentMoveResult> {
    if (this.turnEndMoves.has(request.sessionId)) return refused('A move already waits for this turn to end.')
    const plan = await this.agentMovePlan(request)
    if ('refusal' in plan) return refused(plan.refusal)
    const { sessionId, continueWith } = request
    if ('folder' in plan) {
      this.holdForTurnEnd(sessionId, { work: () => this.moveWorkspace(sessionId, plan, request.actor), continueWith }, plan)
      return { success: true, directory: plan.folder, steps: [`move this session to ${plan.folder}`], movesAtTurnEnd: true }
    }
    const stored: PendingCheckoutMove = {
      kind: 'move', cwd: request.cwd, checkout: request.checkout, branch: request.branch, baseBranch: request.baseBranch, removeWorktree: request.removeWorktree,
    }
    const busy = await this.refusalForSteps(plan.steps, request.sessionId)
    if (busy) return refused(busy)
    const steps = plan.steps.map((step) => step.says)
    if ('moveNow' in plan) {
      const { result: moved, setupNote } = await this.queue(sessionId, () => this.moveNow({ ...request, target: plan.moveNow }))
      if (!moved.success || !moved.gitContext) return refused(moved.error ?? 'The move failed.')
      const directory = moved.gitContext.worktreePath ?? moved.gitContext.repoRoot
      if (plan.steps.length > 0 || continueWith) {
        const heldLeave: PendingCheckoutMove | null = plan.leaves ? { kind: 'leave', ...plan.leaves } : null
        this.holdForTurnEnd(sessionId, { work: () => this.runSteps(plan.steps, sessionId), continueWith }, heldLeave)
      }
      const moveResult: AgentMoveResult = { success: true, directory, branch: moved.gitContext.branch ?? moved.gitContext.detachedHeadSha ?? null, steps, movesAtTurnEnd: false }
      if (setupNote) moveResult.notes = [setupNote]
      return moveResult
    }
    this.holdForTurnEnd(sessionId, { work: () => this.runDeferredMove(request, plan), continueWith }, stored)
    return { success: true, directory: plan.directory, branch: plan.branch, steps, movesAtTurnEnd: true }
  }

  async restoreHeldMoves(): Promise<void> {
    for (const { sessionId, move } of await this.runtime.storedHeldMoves()) {
      if (this.turnEndMoves.has(sessionId)) continue
      log.info('held_checkout_move_restored', { sessionId, kind: move.kind })
      this.holdForTurnEnd(sessionId, { work: () => this.runStoredMove(sessionId, move) }, move)
    }
  }

  private async runStoredMove(sessionId: string, move: PendingCheckoutMove): Promise<string[]> {
    if (move.kind === 'leave') return this.runSteps([await this.removalOf(sessionId, move.from, move.projectFolder)], sessionId)
    if (move.kind === 'workspace') return this.moveWorkspace(sessionId, move, this.runtime.moveContext(sessionId).actor)
    const request: AgentMoveRequest = {
      sessionId, cwd: move.cwd, checkout: move.checkout, branch: move.branch, baseBranch: move.baseBranch, removeWorktree: move.removeWorktree,
      ...this.runtime.moveContext(sessionId),
    }
    const plan = await this.agentMovePlan(request)
    if ('refusal' in plan) throw new Error(plan.refusal)
    if ('folder' in plan) throw new Error('The target is no longer a checkout of this repository.')
    if (!('moveNow' in plan)) return this.runDeferredMove(request, plan)
    const { result } = await this.moveNow({ ...request, target: plan.moveNow })
    if (!result.success) throw new Error(result.error ?? 'The move failed.')
    return this.runSteps(plan.steps, sessionId)
  }

  private async runDeferredMove(request: AgentMoveRequest, plan: DeferredMovePlan): Promise<string[]> {
    let notes: string[]
    try {
      notes = await this.runSteps(plan.steps, request.sessionId)
    } catch (error) {
      if (!existsSync(plan.from)) await this.bindExisting(request, plan.projectFolder)
      throw error
    }
    if (plan.sameCheckout) await this.runtime.checkouts.refresh(plan.directory)
    else await this.bindExisting(request, plan.directory)
    return notes
  }

  private async moveWorkspace(sessionId: string, move: WorkspaceMove, actor: Actor): Promise<string[]> {
    if (await realpathOrNull(move.folder) !== move.folder) throw new Error('The destination folder changed or disappeared before the turn ended.')
    await checkWorkspaceBranch(move.folder, move.branch)
    await this.runtime.moveWorkspace(sessionId, move.from, move.folder, actor)
    log.info('session_workspace_moved', { sessionId, directory: move.folder })
    return []
  }

  private async workspaceMovePlan(request: AgentMoveRequest): Promise<AgentMovePlan> {
    if (request.checkout === 'new_worktree') return { refusal: 'A chat has no repository to make a worktree of. Pass the folder of a project as checkout to continue this chat there.' }
    if (request.baseBranch || request.removeWorktree) return { refusal: 'Moving to another project leaves both folders as they are. Omit base_branch and remove_worktree.' }
    try {
      const folder = await this.runtime.workspaceFolder(request.checkout, request.sessionId, request.actor)
      if (folder === await realpathOrNull(request.cwd)) return { refusal: 'This session is already in that folder.' }
      await checkWorkspaceBranch(folder, request.branch)
      return { kind: 'workspace', from: request.cwd, folder, branch: request.branch }
    } catch (error) {
      return { refusal: error instanceof Error ? error.message : String(error) }
    }
  }

  private async agentMovePlan(request: AgentMoveRequest): Promise<AgentMovePlan> {
    if (!this.runtime.getGitContext(request.sessionId) && isChat(request.cwd)) return this.workspaceMovePlan(request)
    const from = this.boundDirectory(request.sessionId, request.cwd)
    if (!from) return { refusal: 'This session has no workspace folder.' }
    const checkouts = await withRealPaths(await repositoryCheckouts(from))
    const target = request.checkout === 'new_worktree' ? null : await checkoutHolding(from, request.checkout, checkouts.flatMap(({ real }) => real ? [real] : []))
    if (request.checkout !== 'new_worktree' && !target) return this.workspaceMovePlan(request)
    const start = await this.agentMoveStart(request, from, checkouts)
    if ('refusal' in start) return start
    if (target === start.fromReal && request.removeWorktree) return { refusal: 'You cannot remove the worktree you stay in.' }
    const targetBranch = start.checkouts.find((checkout) => checkout.real === target)?.branch ?? null
    if (target && !request.branch) {
      return { refusal: `Name the branch ${target} must be on. It is on ${targetBranch ?? 'a detached HEAD'}; pass that branch to keep it.` }
    }
    if (!request.branch || request.branch === targetBranch) return this.plainMovePlan(request, start, target)
    return await this.taskFolderBranchPlan(request, start, target, request.branch) ?? this.branchMovePlan(request, start, target, request.branch)
  }

  private async taskFolderBranchPlan(request: AgentMoveRequest, start: AgentMoveStart, target: string | null, wanted: string): Promise<AgentMovePlan | null> {
    const { projectFolder } = start
    if (target || !(await this.runtime.taskFolders.plansFor(request.sessionId, projectFolder, request.actor))) return null
    const validName = await runAsync('git', ['check-ref-format', '--branch', wanted], projectFolder).then(() => true, () => false)
    if (!validName || await refExists(projectFolder, `refs/heads/${wanted}`)) return null
    const base = request.baseBranch || this.runtime.getGitContext(request.sessionId)?.targetBranch || await getDefaultBranch(projectFolder)
    if (!(await startPoint(projectFolder, base))) return null
    return { moveNow: { kind: 'new', baseBranch: base, exactBranch: wanted }, ...this.leaving(request, start) }
  }

  private async agentMoveStart(request: AgentMoveRequest, from: string, checkouts: AgentMoveStart['checkouts']): Promise<AgentMoveStart | { refusal: string }> {
    const fromReal = await realpathOrNull(from)
    const project = checkouts[0]
    if (!fromReal || !project) return { refusal: 'This session is not in a git repository.' }
    const leavesWorktree = fromReal !== project.real
    if (request.removeWorktree && !leavesWorktree) return { refusal: 'This session is in the project folder. There is no worktree to remove.' }
    const removeFrom = await this.removalOf(request.sessionId, from, project.path)
    return { from, fromReal, checkouts, projectFolder: project.path, leavesWorktree, removeFrom }
  }

  private async removalOf(sessionId: string, from: string, projectFolder: string): Promise<MoveStep> {
    const taskFolder = findTaskFolderContaining(from)
    if (!taskFolder) return { says: `remove the worktree ${from}`, changes: from, run: () => this.removeWorktree(from, projectFolder) }
    const worktrees = [...(taskFolder.primaryIsWorktree ? [taskFolder.primaryPath] : []), ...taskFolder.repositories.map((repository) => repository.worktreePath)]
    const changed: string[] = []
    for (const worktree of worktrees) {
      if (await changedFiles(worktree) > 0) changed.push(worktree)
    }
    const stays = changed.length > 0 ? `; ${changed.join(', ')} ${changed.length === 1 ? 'has' : 'have'} uncommitted changes and will stay, so commit there first to remove all of it` : ''
    return {
      says: `remove the task folder ${taskFolder.root} with its ${worktrees.length} ${worktrees.length === 1 ? 'worktree' : 'worktrees'}${stays}`,
      run: async () => {
        const removal = await this.runtime.taskFolders.leave(sessionId, taskFolder.root)
        log.info('session_left_task_folder', { sessionId, root: taskFolder.root, removedCount: removal.removed.length, keptCount: removal.kept.length })
        if (removal.kept.length === 0) return
        return `Solus kept these parts of the task folder ${taskFolder.root}: ${removal.kept.map((kept) => `${kept.path} (${kept.reason})`).join('; ')}.`
      },
    }
  }

  private plainMovePlan(request: AgentMoveRequest, start: AgentMoveStart, target: string | null): AgentMovePlan {
    if (!target) return { moveNow: { kind: 'new', baseBranch: request.baseBranch }, ...this.leaving(request, start) }
    if (target === start.fromReal) return { refusal: 'This session is already in that checkout, on that branch.' }
    if (request.baseBranch) return { refusal: 'base_branch applies only to a branch that does not exist yet.' }
    return { moveNow: { kind: 'existing', path: target }, ...this.leaving(request, start) }
  }

  private leaving(request: AgentMoveRequest, start: AgentMoveStart) {
    if (!request.removeWorktree) return { steps: [], leaves: null }
    const leaves: LeftWorktree = { from: start.from, projectFolder: start.projectFolder }
    return { steps: [start.removeFrom], leaves }
  }

  private async branchMovePlan(request: AgentMoveRequest, start: AgentMoveStart, target: string | null, wanted: string): Promise<AgentMovePlan> {
    const { projectFolder } = start
    const validName = await runAsync('git', ['check-ref-format', '--branch', wanted], projectFolder).then(() => true, () => false)
    if (!validName) return { refusal: `${wanted} is not a valid branch name.` }
    const holder = start.checkouts.find((checkout) => checkout.branch === wanted)
    const exists = !!holder || await refExists(projectFolder, `refs/heads/${wanted}`)
    if (exists && request.baseBranch) return { refusal: `${wanted} already exists, so base_branch does not apply.` }
    const sessionTarget = gitName(this.runtime.getGitContext(request.sessionId)?.targetBranch || await getDefaultBranch(projectFolder))
    const freeing = holder ? this.freeBranch(request, start, holder, wanted, sessionTarget) : []
    if ('refusal' in freeing) return freeing
    const base = request.baseBranch || sessionTarget
    const from = exists ? null : await startPoint(projectFolder, base)
    if (!exists && !from) return { refusal: `The base branch ${base} does not exist.` }
    const directory = target ?? worktreePathFor(projectFolder, wanted.replace(/\//g, '-'))
    if (!target && existsSync(directory)) return { refusal: `${directory} already exists.` }
    const checkout = target ? [switchStep(target, wanted, from)] : await this.newWorktreeSteps(request, projectFolder, directory, wanted, exists ? null : base, sessionTarget)
    const steps = [...freeing, ...checkout]
    if (request.removeWorktree && !freeing.includes(start.removeFrom)) steps.push(start.removeFrom)
    return { directory, branch: wanted, steps, sameCheckout: directory === start.fromReal, from: start.from, projectFolder }
  }

  private async newWorktreeSteps(request: AgentMoveRequest, projectFolder: string, directory: string, branch: string, base: string | null, sessionTarget: string): Promise<MoveStep[]> {
    const run = async () => {
      await this.runtime.checkouts.create(projectFolder, base ?? sessionTarget, {
        naming: request.preferences?.worktreeBranchNaming,
        branch: { name: branch, exists: !base },
      })
    }
    const make = base
      ? { says: `make a worktree at ${directory} on a new branch ${branch} from ${base}`, run }
      : { says: `make a worktree at ${directory} on ${branch}`, run }
    const setup = await this.projectSetupStep(request, directory)
    return setup ? [make, setup] : [make]
  }

  private freeBranch(request: AgentMoveRequest, start: AgentMoveStart, holder: RepositoryCheckout & { real: string | null }, wanted: string, sessionTarget: string): MoveStep[] | { refusal: string } {
    if (holder.real !== start.fromReal) return { refusal: `${wanted} is checked out in ${holder.path}. Choose that checkout, or another branch.` }
    if (start.leavesWorktree) {
      return request.removeWorktree
        ? [start.removeFrom]
        : { refusal: `${wanted} is checked out in ${start.from}, the worktree you leave. Pass remove_worktree to free it.` }
    }
    if (sessionTarget === wanted) return { refusal: `${wanted} is the target branch, and the project folder must keep it.` }
    return [{ says: `switch the project folder ${start.projectFolder} to ${sessionTarget}`, changes: start.projectFolder, run: () => gitIn(start.projectFolder, ['switch', sessionTarget]) }]
  }

  private async projectSetupStep(request: Omit<WorktreeMoveRequest, 'target'>, directory: string, signal?: AbortSignal): Promise<MoveStep | null> {
    const project = await this.runtime.sessionProject(request.sessionId, request.actor).catch(() => null)
    if (!project || !projectSetupScriptOf(project)) return null
    return {
      says: PROJECT_SETUP_SCRIPT_STEP.label.replace(/^./, (first) => first.toLowerCase()),
      run: async () => setupScriptNote(await runProjectSetupScript(project, findTaskFolderContaining(directory)?.primaryPath ?? directory, { signal })),
    }
  }

  private async runSteps(steps: MoveStep[], sessionId: string): Promise<string[]> {
    const busy = await this.refusalForSteps(steps, sessionId)
    if (busy) throw new Error(busy)
    const notes: string[] = []
    for (const step of steps) {
      const note = await step.run()
      if (note) notes.push(note)
    }
    return notes
  }

  private async refusalForSteps(steps: MoveStep[], sessionId: string): Promise<string | null> {
    for (const checkout of new Set(steps.flatMap((step) => step.changes ? [step.changes] : []))) {
      const busy = await this.refusalToChange(checkout, sessionId)
      if (busy) return busy
    }
    return null
  }

  turnSettled(sessionId: string, outcome: 'completed' | 'failed' | 'interrupted' | 'dead'): void {
    const move = this.turnEndMoves.get(sessionId)
    if (!move || move.started) return
    if (outcome !== 'completed') {
      this.turnEndMoves.delete(sessionId)
      this.runtime.holdNextTurn(sessionId, null, null)
      log.info('session_move_cancelled', { sessionId, outcome })
      return
    }
    void this.finishTurnEndMove(sessionId)
      .then(({ error, notes }) => {
        if (!move.continueWith) return
        const prompt = [...notes, error ? `The move did not finish: ${error}` : null, move.continueWith].filter(Boolean).join('\n\n')
        return this.runtime.continueSession(sessionId, prompt)
      })
      .catch((error) => log.warn('session_move_continuation_failed', { sessionId, error: error instanceof Error ? error.message : String(error) }))
  }

  private holdForTurnEnd(sessionId: string, move: TurnEndMove, stored: PendingCheckoutMove | null): void {
    this.turnEndMoves.set(sessionId, move)
    this.runtime.holdNextTurn(sessionId, async () => { await this.finishTurnEndMove(sessionId) }, stored)
  }

  private finishTurnEndMove(sessionId: string): Promise<TurnEndMoveResult> {
    const move = this.turnEndMoves.get(sessionId)
    if (!move) return Promise.resolve({ error: null, notes: [] })
    move.started ??= this.queue(sessionId, move.work)
      .then((notes) => ({ error: null, notes }), (error: Error) => {
        const message = error instanceof Error ? error.message : String(error)
        log.warn('session_move_at_turn_end_failed', { sessionId, error: message })
        return { error: message, notes: [] }
      })
      .finally(() => {
        this.turnEndMoves.delete(sessionId)
        this.runtime.holdNextTurn(sessionId, null, null)
      })
    return move.started
  }

  private async removeWorktree(worktree: string, projectFolder: string): Promise<void> {
    await gitIn(projectFolder, ['worktree', 'remove', worktree])
    log.info('session_left_worktree_removed', { worktreePath: worktree })
  }

  private async bindExisting(request: Omit<WorktreeMoveRequest, 'target'>, directory: string): Promise<void> {
    const checkout = (await this.runtime.checkouts.refresh(directory)).checkout
    if (!checkout) throw new Error(`${directory} has no checkout Solus can read.`)
    await this.bind({ ...request, target: { kind: 'existing', path: directory } }, directory, checkout)
  }

  private async refusalToChange(directory: string, exceptSessionId: string | null): Promise<string | null> {
    const others = await this.sessionsIn(directory, exceptSessionId)
    if (others.length > 0) return `Another session works in ${directory}.`
    const changes = await changedFiles(directory)
    if (changes > 0) return `${directory} has uncommitted changes (${changes}). Commit them first.`
    return null
  }

  private async sessionsIn(directory: string, exceptSessionId: string | null): Promise<string[]> {
    const real = await realpathOrNull(directory)
    if (!real) return []
    const sessions: string[] = []
    for (const [sessionId, bound] of this.runtime.boundDirectories()) {
      if (sessionId !== exceptSessionId && await realpathOrNull(bound) === real) sessions.push(sessionId)
    }
    return sessions
  }

  private queue<T>(sessionId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(sessionId) ?? Promise.resolve()
    const next = previous.catch(() => {}).then(run)
    this.tails.set(sessionId, next)
    void next.catch(() => {}).finally(() => {
      if (this.tails.get(sessionId) === next) this.tails.delete(sessionId)
    })
    return next
  }

  private async moveNow(request: WorktreeMoveRequest): Promise<{ result: GitCheckoutBranchResult; setupNote: string | null }> {
    const { sessionId, target } = request
    const boundDirectory = this.boundDirectory(sessionId, request.cwd)
    if (!boundDirectory) return { result: { success: false, error: 'This session has no git repository.' }, setupNote: null }
    const repoRoot = await resolveRepoRoot(boundDirectory)
    if (!repoRoot) return { result: { success: false, error: 'This session is not in a git repository.' }, setupNote: null }

    const controller = new AbortController()
    const abortWithCaller = () => controller.abort(request.signal?.reason ?? new Error('Interrupted'))
    if (request.signal?.aborted) abortWithCaller()
    else request.signal?.addEventListener('abort', abortWithCaller, { once: true })
    const release = this.runtime.trackWorktreeMove(sessionId, controller)
    try {
      const target = await this.targetCheckout(request, boundDirectory, controller.signal)
      if ('refusal' in target) return { result: { success: false, error: target.refusal }, setupNote: null }
      controller.signal.throwIfAborted()
      const setup = request.target.kind === 'new' ? await this.projectSetupStep(request, target.directory, controller.signal) : null
      const setupNote = setup ? await setup.run() || null : null
      controller.signal.throwIfAborted()
      await this.bind(request, target.directory, target.checkout)
      return { result: { success: true, gitContext: target.checkout }, setupNote }
    } catch (error) {
      const message = controller.signal.aborted ? 'The move was stopped.' : error instanceof Error ? error.message : String(error)
      log.warn('session_move_to_worktree_failed', { sessionId, target: target.kind, error: message })
      return { result: { success: false, error: message }, setupNote: null }
    } finally {
      request.signal?.removeEventListener('abort', abortWithCaller)
      release()
    }
  }

  private async targetCheckout(
    request: WorktreeMoveRequest,
    boundDirectory: string,
    signal: AbortSignal,
  ): Promise<{ directory: string; checkout: GitCheckout } | { refusal: string }> {
    const { target } = request
    const checkouts = await repositoryCheckouts(boundDirectory)
    const projectFolder = checkouts[0]?.path
    if (!projectFolder) return { refusal: 'This session is not in a git repository.' }
    if (target.kind === 'new') {
      const baseBranch = target.baseBranch || this.runtime.getGitContext(request.sessionId)?.targetBranch
      const naming = request.preferences?.worktreeBranchNaming
      const inTaskFolder = await this.runtime.taskFolders.createForMove(request.sessionId, projectFolder, {
        actor: request.actor, naming, generatedName: target.branchName || null, exactBranch: target.exactBranch, baseBranch: baseBranch ?? null, signal,
      })
      const checkout = inTaskFolder ?? await this.runtime.checkouts.create(projectFolder, baseBranch, {
        signal,
        naming,
        generatedName: target.branchName || null,
        branch: target.exactBranch ? { name: target.exactBranch, exists: false } : undefined,
      })
      return checkout?.worktreePath
        ? { directory: checkout.worktreePath, checkout }
        : { refusal: 'The worktree has no checkout Solus can read.' }
    }
    const directory = await checkoutOfRepository(boundDirectory, target.path)
    if (!directory) return { refusal: `${target.path} is not a checkout of this session's repository.` }
    const isProjectFolder = directory === await realpathOrNull(projectFolder)
    if (await realpathOrNull(boundDirectory) === directory) {
      return { refusal: isProjectFolder ? 'This session is already in the project folder.' : 'This session is already in that worktree.' }
    }
    const checkout = (await this.runtime.checkouts.refresh(directory)).checkout
    return checkout ? { directory, checkout } : { refusal: `${directory} has no checkout Solus can read.` }
  }

  private async bind(request: WorktreeMoveRequest, directory: string, checkout: GitCheckout): Promise<void> {
    const { sessionId, target } = request
    await this.runtime.moveSessionCheckout(sessionId, directory, checkout)
    const activity: Extract<ActivityKind, { kind: 'moved_to_worktree' }> = { kind: 'moved_to_worktree', path: directory }
    const branch = checkout.branch ?? checkout.detachedHeadSha
    if (branch) activity.branch = branch
    if (!checkout.worktreePath) activity.projectFolder = true
    await this.runtime.recordActivity({ kind: 'session', id: sessionId }, request.actor, activity)
    if (target.kind === 'new' && !target.branchName && target.namePrompt) {
      void this.runtime.nameWorktreeBranch(sessionId, checkout, target.namePrompt, request.actor, request.preferences)
    }
    log.info('session_moved_to_worktree', { sessionId, directory, target: target.kind })
  }
}

function setupScriptNote(script: ProjectSetupScriptResult): string {
  if (script.state !== 'warning') return `${PROJECT_SETUP_SCRIPT_STEP.label}: done.`
  const lastLine = script.output.trim().split('\n').at(-1)
  return `${PROJECT_SETUP_SCRIPT_STEP.label}: the script failed. The move completed.${lastLine ? ` ${lastLine}` : ''}`
}

function refused(error: string): AgentMoveResult {
  return { success: false, error, steps: [], movesAtTurnEnd: false }
}

function switchStep(target: string, branch: string, from: string | null): MoveStep {
  return from
    ? { says: `switch ${target} to a new branch ${branch} from ${from}`, changes: target, run: () => gitIn(target, ['switch', '-c', branch, from]) }
    : { says: `switch ${target} to ${branch}`, changes: target, run: () => gitIn(target, ['switch', branch]) }
}

async function checkWorkspaceBranch(folder: string, branch?: string): Promise<void> {
  if (branch && await getWorkingBranch(folder) !== branch) {
    throw new Error(`${folder} is not on ${branch}. Moving to another project cannot switch branches. Omit branch to use the folder as it is.`)
  }
}

async function gitIn(directory: string, args: string[]): Promise<void> {
  await runAsync('git', args, directory)
}

async function refExists(directory: string, ref: string): Promise<boolean> {
  return runAsync('git', ['show-ref', '--verify', '--quiet', ref], directory).then(() => true, () => false)
}

async function startPoint(directory: string, base: string): Promise<string | null> {
  if (await refExists(directory, `refs/heads/${base}`)) return base
  return await refExists(directory, `refs/remotes/origin/${base}`) ? `origin/${base}` : null
}

async function withRealPaths(checkouts: RepositoryCheckout[]): Promise<Array<RepositoryCheckout & { real: string | null }>> {
  return Promise.all(checkouts.map(async (checkout) => ({ ...checkout, real: await realpathOrNull(checkout.path) })))
}

async function realpathOrNull(path: string): Promise<string | null> {
  return realpath(path).catch(() => null)
}

async function changedFiles(directory: string): Promise<number> {
  const output = await runAsync('git', ['status', '--porcelain'], directory).catch(() => '')
  return output.split('\n').filter(Boolean).length
}

export interface RepositoryCheckout {
  path: string
  branch: string | null
}

export async function repositoryCheckouts(repoDirectory: string): Promise<RepositoryCheckout[]> {
  const output = await runAsync('git', ['worktree', 'list', '--porcelain'], repoDirectory).catch(() => '')
  return output.split('\n\n').flatMap((entry) => {
    const lines = entry.split('\n')
    const path = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length)
    if (!path) return []
    const ref = lines.find((line) => line.startsWith('branch '))?.slice('branch '.length)
    return [{ path: gitOutputPath(repoDirectory, path), branch: ref ? ref.replace(/^refs\/heads\//, '') : null }]
  })
}

export async function linkedWorktrees(repoDirectory: string): Promise<string[]> {
  const checkouts = await repositoryCheckouts(repoDirectory)
  return realPaths(checkouts.slice(1))
}

export async function worktreeOfRepository(repoDirectory: string, rawPath: string): Promise<string | null> {
  return checkoutHolding(repoDirectory, rawPath, await linkedWorktrees(repoDirectory))
}

export async function checkoutOfRepository(repoDirectory: string, rawPath: string): Promise<string | null> {
  return checkoutHolding(repoDirectory, rawPath, await realPaths(await repositoryCheckouts(repoDirectory)))
}

async function realPaths(checkouts: RepositoryCheckout[]): Promise<string[]> {
  const real = await Promise.all(checkouts.map((checkout) => realpathOrNull(checkout.path)))
  return real.filter((path): path is string => !!path)
}

async function checkoutHolding(repoDirectory: string, rawPath: string, checkouts: string[]): Promise<string | null> {
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed === NEW_CHAT_DIRECTORY) return null
  const expanded = resolveHomePath(trimmed)
  const requested = await realpathOrNull(isAbsolute(expanded) ? expanded : resolve(repoDirectory, expanded))
  if (!requested) return null
  if (checkouts.includes(requested)) return requested
  if (!checkouts.some((checkout) => requested.startsWith(checkout + sep))) return null
  // A subdirectory can belong to a nested repository with its own branches.
  const top = await runAsync('git', ['rev-parse', '--show-toplevel'], requested).catch(() => null)
  const root = top && await realpathOrNull(gitOutputPath(requested, top))
  return root && checkouts.includes(root) ? root : null
}
