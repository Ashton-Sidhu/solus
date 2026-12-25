import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ProjectMemberFolder, SessionFolder, TaskFolder } from '@solus/contracts/projects'
import { isTaskFolderPath } from '@solus/contracts/projects'
import type { ExecutionPreferences } from '@solus/contracts/settings'
import { isSessionBusyStatus, type GitCheckout, type StatusCardSubstep } from '@solus/contracts/types'
import {
  generatedWorktreeBranchName, initialWorktreeBranchName, temporaryWorktreeBranchId, type WorktreeBranchNaming,
} from '@solus/contracts/worktree-branch-naming'
import type { Actor } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import { projectsFor } from '../../data/projects/projects'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { organizationOfSession } from '../../data/sessions/session-records'
import { getIndexedSession, indexedTaskFolderDirectories } from '../../db/session-indexer'
import { membersOf } from '../../files/project-members'
import {
  addRepository, createTaskFolder, findTaskFolderContaining, listTaskFolders, planTaskFolder, removeTaskFolder, renameBranch, restoreTaskFolder, taskFolderBaseRef,
  type TaskFolderPlan, type TaskFolderProgress, type TaskFolderRecord, type TaskFolderRemoval, type WorktreeStarts,
} from '../../git/task-folders'
import { captureWorktreeBranchNaming, capturedWorktreeBranchNamer, resolveWorktreeBranchNamer } from '../../git/worktree-branch-name'
import { COMMIT_HASH, getDefaultBranch, type WorktreeSetupStage, type WorktreeStageUpdate } from '../../git/worktree-manager'
import { generateWorktreeName } from '../../git/worktree-name'
import { createLogger } from '../../logger'
import { isInsideRoot, realPathOf } from '../../paths'
import { resolveHomePath } from '../../platform/paths'
import { taskFolderBaseFor } from '../../workspace'
import type { SessionRuntime } from '../session-runtime'

const log = createLogger('SessionRuntime', 'session-task-folders.ts')

export interface TaskFolderTurn {
  projectId?: string | null
  projectFolder: string
  repositories: readonly string[] | null
  actor: Actor
}

export interface CreateSessionTaskFolder {
  actor: Actor
  naming?: WorktreeBranchNaming
  generatedName?: string | null
  exactBranch?: string
  baseBranch: string | null
  siblingBaseBranch?: string | null
  starts?: WorktreeStarts
  signal?: AbortSignal
  onRepository?: TaskFolderProgress
}

export interface CreatedSessionTaskFolder {
  taskFolder: TaskFolder
  checkout: GitCheckout | null
}

const messageOf = (error: Parameters<typeof String>[0]): string => (error instanceof Error ? error.message : String(error))

export function checkoutsOf(taskFolder: TaskFolder): { repositoryPath: string; worktreePath: string }[] {
  return [
    ...(taskFolder.primaryIsWorktree ? [{ repositoryPath: taskFolder.primaryRepositoryPath, worktreePath: taskFolder.primaryPath }] : []),
    ...taskFolder.repositories,
  ]
}

export interface TaskFolderStageUpdate extends WorktreeStageUpdate {
  substeps?: StatusCardSubstep[]
}

function stepStatusOf(substeps: readonly StatusCardSubstep[]): TaskFolderStageUpdate['status'] {
  if (substeps.some((substep) => substep.status === 'pending' || substep.status === 'active')) return 'active'
  if (substeps.some((substep) => substep.status === 'warning')) return 'warning'
  return substeps.every((substep) => substep.status === 'skipped') ? 'skipped' : 'done'
}

function setSubstep(substep: StatusCardSubstep, update: Pick<WorktreeStageUpdate, 'status' | 'detail'>, now: number): void {
  substep.status = update.status
  if (update.status === 'skipped') {
    delete substep.startedAt
    delete substep.endedAt
  } else {
    substep.startedAt ??= now
    if (update.status !== 'active') substep.endedAt = now
  }
  if (update.detail) substep.detail = update.detail
}

export function taskFolderStages(
  repositories: readonly { path: string; name: string }[],
  onStage: (stage: WorktreeSetupStage, update: TaskFolderStageUpdate) => void,
  onCheckedOut?: (name: string, count: number) => void,
): TaskFolderProgress {
  if (repositories.length < 2) {
    return (repositoryPath, stage, update) => {
      if (update.status === 'error') return
      if (stage === 'checkout' && update.status === 'done') onCheckedOut?.(repositories[0]?.name ?? repositoryPath, 1)
      onStage(stage, update)
    }
  }
  const stages = new Map<WorktreeSetupStage, StatusCardSubstep[]>()
  const substepsOf = (stage: WorktreeSetupStage): StatusCardSubstep[] => {
    const known = stages.get(stage)
    if (known) return known
    const substeps = repositories.map((repository): StatusCardSubstep => ({ id: repository.path, label: repository.name, status: 'pending' }))
    stages.set(stage, substeps)
    return substeps
  }
  const report = (stage: WorktreeSetupStage, status: TaskFolderStageUpdate['status']): void => {
    onStage(stage, { status, substeps: substepsOf(stage).map((substep) => ({ ...substep })) })
  }
  const fail = (failed: StatusCardSubstep, stage: WorktreeSetupStage, detail: string | undefined, now: number): void => {
    const stopped = new Set([stage])
    for (const [openStage, substeps] of stages) {
      for (const open of substeps.filter((substep) => substep.status === 'active' && substep !== failed)) {
        setSubstep(open, { status: 'error' }, now)
        stopped.add(openStage)
      }
    }
    setSubstep(failed, { status: 'error', detail }, now)
    for (const stoppedStage of stopped) report(stoppedStage, 'active')
  }
  let hasFailed = false
  return (repositoryPath, stage, update) => {
    const substeps = substepsOf(stage)
    const substep = substeps.find((each) => each.id === repositoryPath)
    if (hasFailed || !substep || substep.status === update.status) return
    if (update.status === 'error') {
      hasFailed = true
      fail(substep, stage, update.detail, Date.now())
      return
    }
    setSubstep(substep, update, Date.now())
    if (stage === 'checkout' && update.status === 'done') {
      onCheckedOut?.(substep.label, substeps.filter((each) => each.status === 'done').length)
    }
    report(stage, stepStatusOf(substeps))
  }
}

export class SessionTaskFolders {
  private readonly made = new Map<string, string>()
  private swept: Promise<void> = Promise.resolve()

  constructor(private readonly rt: SessionRuntime) {}

  workspaceMoved(sessionId: string): void {
    this.made.delete(sessionId)
  }

  ofSession(sessionId: string): TaskFolderRecord | null {
    const directory = this.made.get(sessionId)
      ?? this.rt.sessionCheckouts.sessionCheckoutPaths.get(sessionId)
      ?? this.rt.activeSessions.get(sessionId)?.runInput?.workingDirectory
      ?? resolveSessionLineageById(sessionId)?.active.cwd
      ?? getIndexedSession(sessionId)?.cwd
    return directory && isTaskFolderPath(directory) ? findTaskFolderContaining(directory) : null
  }

  ofTurn(sessionId: string, directory: string | null | undefined, projectFolder: string | null | undefined): TaskFolderRecord | null {
    if (directory && isTaskFolderPath(directory)) return findTaskFolderContaining(directory)
    const known = this.ofSession(sessionId)
    if (!known || known.primaryIsWorktree || !projectFolder) return null
    return resolve(resolveHomePath(projectFolder)) === resolve(known.primaryRepositoryPath) ? known : null
  }

  async plan(sessionId: string, turn: TaskFolderTurn): Promise<TaskFolderPlan | null> {
    const projectId = await this.rt.sessionFolders.projectIdForTurn(sessionId, turn.projectId)
    const members = projectId ? await this.membersOf(projectId, turn.actor) : []
    if (!projectId || members.length === 0) return null
    const projectFolder = await realPathOf(resolveHomePath(turn.projectFolder))
    let workingMember: ProjectMemberFolder | null = null
    for (const member of members) {
      if (member.state !== 'missing' && await realPathOf(member.path) === projectFolder) { workingMember = member; break }
    }
    if (!workingMember) {
      log.info('task_folder_not_planned', { sessionId, projectId, reason: 'project_folder_is_not_a_member' })
      return null
    }
    return planTaskFolder({ projectId, workingMember: workingMember.path, members, repositories: turn.repositories })
  }

  async create(sessionId: string, plan: TaskFolderPlan, options: CreateSessionTaskFolder): Promise<CreatedSessionTaskFolder> {
    await this.swept
    options.signal?.throwIfAborted()
    const namer = await resolveWorktreeBranchNamer(plan.workingMember, options.naming)
    const branchId = randomBytes(4).toString('hex')
    const firstName = options.exactBranch
      ?? (options.generatedName ? generatedWorktreeBranchName(options.generatedName, namer, branchId) : null)
      ?? initialWorktreeBranchName(namer, branchId)
    const { taskFolder, branch } = await createTaskFolder(plan, {
      ...taskFolderBaseFor(options.actor.principal),
      branch: firstName,
      baseBranch: options.baseBranch,
      siblingBaseBranch: options.siblingBaseBranch,
      starts: options.starts,
      sessionId,
      signal: options.signal,
      onRepository: options.onRepository,
    })
    this.made.set(sessionId, taskFolder.root)
    const namingRepository = options.exactBranch ? null : namingRepositoryOf(taskFolder)
    if (namingRepository) {
      await captureWorktreeBranchNaming(namingRepository.repositoryPath, branch, namer.naming)
        .catch((error) => log.warn('task_folder_naming_capture_failed', { sessionId, branch, error: messageOf(error) }))
    }
    log.info('session_task_folder_created', { sessionId, root: taskFolder.root, branch, repositoryCount: checkoutsOf(taskFolder).length })
    if (!taskFolder.primaryIsWorktree) return { taskFolder, checkout: null }
    const repository = taskFolder.primaryRepositoryPath
    const baseBranch = options.baseBranch && !COMMIT_HASH.test(options.baseBranch) ? options.baseBranch : null
    const targetBranch = await taskFolderBaseRef(repository, baseBranch) ?? await getDefaultBranch(repository)
    return { taskFolder, checkout: { branch, targetBranch, worktreePath: taskFolder.primaryPath, repoRoot: repository } }
  }

  async plansFor(sessionId: string, projectFolder: string, actor: Actor): Promise<boolean> {
    return await this.plan(sessionId, { projectFolder, repositories: null, actor }).then((plan) => plan !== null, () => false)
  }

  async createForMove(sessionId: string, projectFolder: string, options: CreateSessionTaskFolder): Promise<GitCheckout | null> {
    const plan = await this.plan(sessionId, { projectFolder, repositories: null, actor: options.actor })
    if (!plan) return null
    const { taskFolder, checkout } = await this.create(sessionId, plan, options)
    return checkout && this.rt.checkouts.attach(taskFolder.primaryPath, checkout)
  }

  async nameBranch(sessionId: string, root: string, prompt: string, actor: Actor | undefined, preferences?: ExecutionPreferences): Promise<void> {
    const record = findTaskFolderContaining(root)
    if (!record) return
    try {
      const from = record.branch
      const namingRepository = namingRepositoryOf(record)
      const namer = (namingRepository && await capturedWorktreeBranchNamer(namingRepository.worktreePath, from))
        ?? await resolveWorktreeBranchNamer(record.primaryRepositoryPath, preferences?.worktreeBranchNaming)
      const branchId = temporaryWorktreeBranchId(from, namer)
      if (!branchId) return
      const name = await generateWorktreeName(this.rt, prompt, record.primaryPath, undefined, (provider) => this.rt.seatForTurn(actor, provider), preferences, await organizationOfSession(sessionId))
      const to = name ? generatedWorktreeBranchName(name, namer, branchId) : null
      if (!to) return
      const branch = await renameBranch(record.root, from, to)
      if (!branch) return
      log.info('session_task_folder_branch_renamed', { sessionId, root: record.root, from, branch })
      await this.rereadCheckouts(record)
    } catch (error) {
      log.warn('task_folder_branch_rename_failed', { sessionId, root, error: messageOf(error) })
    }
  }

  private isIncomplete(taskFolder: TaskFolder): boolean {
    return !existsSync(taskFolder.primaryPath) || checkoutsOf(taskFolder).some((checkout) => !existsSync(join(checkout.worktreePath, '.git')))
  }

  async restore(sessionId: string, taskFolder: TaskFolder, actor: Actor): Promise<void> {
    if (!this.isIncomplete(taskFolder)) return
    const others = await this.repositoriesWithoutWorktree(sessionId, taskFolder, actor)
    await restoreTaskFolder(taskFolder, others.map((member) => member.path))
    log.info('session_task_folder_restored', { sessionId, root: taskFolder.root })
    await this.rereadCheckouts(taskFolder)
  }

  async candidates(sessionId: string, actor: Actor): Promise<ProjectMemberFolder[]> {
    const taskFolder = this.ofSession(sessionId)
    if (!taskFolder) return []
    const others = await this.repositoriesWithoutWorktree(sessionId, taskFolder, actor)
    return others.filter((member) => member.hasCommit && !member.submodule && isInsideRoot(taskFolder.anchor, member.path))
  }

  async addRepository(sessionId: string, repositoryPath: string, actor: Actor): Promise<SessionFolder[]> {
    const taskFolder = this.ofSession(sessionId)
    if (!taskFolder) {
      throw new Error('This session works in one worktree inside its repository, which cannot hold a second repository. Start a new worktree session to work in more than one repository.')
    }
    const wanted = await realPathOf(resolveHomePath(repositoryPath))
    let member: ProjectMemberFolder | null = null
    for (const each of await this.repositoriesWithoutWorktree(sessionId, taskFolder, actor)) {
      if (await realPathOf(each.path) === wanted) { member = each; break }
    }
    if (!member) throw new Error(`${repositoryPath} is not a repository of this session's project that has no worktree in its task folder.`)
    const baseBranch = this.rt.sessionCheckouts.getGitContext(sessionId)?.targetBranch ?? null
    await addRepository(taskFolder.root, member.path, { baseBranch })
    log.info('session_task_folder_repository_added', { sessionId, root: taskFolder.root, repositoryPath: member.path })
    return this.rt.sessionFolders.reread(sessionId, actor)
  }

  async leave(sessionId: string, root: string, options: { deleteBranch?: boolean } = {}): Promise<TaskFolderRemoval> {
    const record = findTaskFolderContaining(root)
    if (!record) return { removed: [], kept: [] }
    const others = this.sessionsIn(record, sessionId)
    if (others.length > 0) {
      return { removed: [], kept: [{ path: record.root, reason: `${others.length === 1 ? 'a different session works' : `${others.length} different sessions work`} in it` }] }
    }
    this.made.delete(sessionId)
    const removal = await removeTaskFolder(record.root, { force: false, deleteBranch: options.deleteBranch })
    log.info('session_task_folder_left', { sessionId, root: record.root, removedCount: removal.removed.length, keptCount: removal.kept.length })
    return removal
  }

  sweepUnnamed(): Promise<void> {
    this.swept = (async () => {
      const named = indexedTaskFolderDirectories()
      for (const record of listTaskFolders()) {
        if (named.some((session) => isNamedBy(record, session.cwd))) continue
        if (record.sessionId && isIndexedSession(record.sessionId)) continue
        try {
          const removal = await removeTaskFolder(record.root, { force: false })
          log.info('task_folder_swept', { root: record.root, removedCount: removal.removed.length, keptCount: removal.kept.length })
        } catch (error) {
          log.warn('task_folder_sweep_failed', { root: record.root, error: messageOf(error) })
        }
      }
    })().catch((error) => log.warn('task_folders_sweep_failed', { error: messageOf(error) }))
    return this.swept
  }

  private sessionsIn(record: TaskFolderRecord, exceptSessionId: string): string[] {
    const sessions = new Set<string>()
    for (const [sessionId, directory] of this.rt.sessionCheckouts.sessionCheckoutPaths) {
      if (isNamedBy(record, directory)) sessions.add(sessionId)
    }
    for (const [sessionId, session] of this.rt.activeSessions) {
      const directory = session.runInput?.workingDirectory
      if (directory && isSessionBusyStatus(session.status) && isNamedBy(record, directory)) sessions.add(sessionId)
    }
    for (const [sessionId, root] of this.made) {
      if (root === record.root) sessions.add(sessionId)
    }
    sessions.delete(exceptSessionId)
    return [...sessions]
  }

  private async repositoriesWithoutWorktree(sessionId: string, taskFolder: TaskFolder, actor: Actor): Promise<ProjectMemberFolder[]> {
    const projectId = await this.rt.sessionFolders.projectIdOf(sessionId)
    if (!projectId) return []
    const held = new Set(await Promise.all(checkoutsOf(taskFolder).map((checkout) => realPathOf(checkout.repositoryPath))))
    const without: ProjectMemberFolder[] = []
    for (const member of await this.membersOf(projectId, actor)) {
      if (member.state === 'git' && !held.has(await realPathOf(member.path))) without.push(member)
    }
    return without
  }

  private async membersOf(projectId: string, actor: Actor): Promise<ProjectMemberFolder[]> {
    const project = await projectsFor(actor).get(projectId)
    return project && project.deletedAt === null ? membersOf(project, getHostId()) : []
  }

  private async rereadCheckouts(taskFolder: TaskFolder): Promise<void> {
    for (const checkout of checkoutsOf(taskFolder)) {
      if (!this.rt.checkouts.get(checkout.worktreePath)) continue
      await this.rt.checkouts.refresh(checkout.worktreePath)
        .catch((error) => log.warn('task_folder_checkout_refresh_failed', { cwd: checkout.worktreePath, error: messageOf(error) }))
    }
  }
}

function namingRepositoryOf(taskFolder: TaskFolder): { repositoryPath: string; worktreePath: string } | null {
  return checkoutsOf(taskFolder)[0] ?? null
}

function isIndexedSession(sessionId: string): boolean {
  return resolveSessionLineageById(sessionId) !== null || getIndexedSession(sessionId) !== null
}

function isNamedBy(record: TaskFolderRecord, directory: string): boolean {
  return isTaskFolderPath(directory) && findTaskFolderContaining(directory)?.root === record.root
}
