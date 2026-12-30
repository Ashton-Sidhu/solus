import { inlineSessionGuidePrompt } from '../../review/inline-session-guide'
import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import { captureServerEvent } from '../../analytics'
import { startRun, credentialScopedAgentTools, type PendingStart, type StartedRun } from './run-lifecycle'
export type { PendingStart } from './run-lifecycle'
import { existsSync, realpathSync } from 'node:fs'
import { readCheckout } from '../../git/git-helpers'
import { basename } from 'node:path'
import { isTaskFolderPath, type Project, type TaskFolder } from '@solus/contracts/projects'
import { splitPromptFiles } from '@solus/contracts/injected-context'
import { forkedFrom } from './thread-activity'
import { readResponseForkPage } from './response-fork'
import { createLogger } from '../../logger'
import { warmFinder } from '../../files/file-finder'
import { resolveHomePath } from '../../platform/paths'
import { recordProjectUse } from '../../project-config/projects-manifest'
import { resolvePromptImages } from '../agents/prompt-image-refs'
import { resolvePromptFiles } from '../agents/prompt-file-refs'
import { withNotebookJsonOutputs } from '../agents/notebook-json-outputs'
import { withOfficeText } from '../agents/office-attachment-text'
import { providerConversationFor } from '../agents/run-input'
import { composeHandoffSeed } from '../agents/session-handoff'
import { buildSystemPrompt } from '../agents/system-hint'
import { portableSessionPathNote } from '../agents/runtime-instructions'
import { workingTaskOfSession } from '../../data/tasks/task-sessions'
import { recordSessionPrompt } from '../../data/sessions/session-states'
import { getSessionRecord, organizationOfSession, sessionIsOrganizationWork } from '../../data/sessions/session-records'
import { sessionListContext } from '../../data/workspace/tool-context'
import { DEFAULT_EXECUTION_PREFERENCES } from '@solus/contracts/settings'
import { ANY_ORGANIZATION, INTERNAL_PRINCIPAL, isHostAdmin, LOCAL_ORGANIZATION_ID } from '../../admission/principal'
import { clearForeignTaskSnapshot } from '../../data/tasks/foreign-tasks'
import { workspaceThreadWasMoved, resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { recordPromptSender, type PromptTurnRecord, type RecordedPromptSender } from '../../data/activity/prompt-senders'
import { ANSWERING_ANOTHER_SESSION } from '../orchestration/session-orchestrator'
import type { AgentBackend, RunHandle } from '../agents/agent-backend'
import { hasOpenBackgroundQuery } from './background-work'
import type { Turn } from './turns'
import type { BackendSession, NormalizedEvent, GitCheckout, PromptOptions, PromptDelivery, SessionRunInput, StatusCardState, StatusCardStep, StatusCardStepStatus } from '@solus/contracts/types'
import { gitCheckoutFromState, isSessionBusyStatus, projectScopeOf } from '@solus/contracts/types'
import { annotateDispatch, dispatchStep, dispatchStepSync } from '../observability/session-emitter'
import { shareTurnTranscripts } from '../seats/member-transcripts'
import { SeatRequiredError } from '../seats/seat-manager'
import { failureOfRunError } from '../agents/turn-failure'
import { HOST_ACTOR, ownerKeyOf, type Actor } from '../../admission/actor'
import { skillRequest, withSkillInstructions } from '../../integrations/integration-skills'
import { integrationToolbox } from '../../integrations/integration-tools'
import { appOperationAgentTools } from '../agents/tools/app-tools'
import type { AgentTool } from '../agents/tools/agent-tool'
import { withActorScope } from '../seats/acting-identity'
import { AGENT_SETUP_STEP, PROJECT_COPY_STEP_LABEL, PROJECT_SETUP_SCRIPT_STEP, SESSION_SYNC_SETUP_STEP, WORKTREE_SETUP_STEPS, worktreeSetupCardId } from '@solus/contracts/setup-card'
import { GithubConnectionRequiredError } from '../../providers/github/connection-required'
import { getDefaultBranch, recreateMissingWorktree } from '../../git/worktree-manager'
import { accountConnectionsUrl } from '../../connection-credentials/account-reads'
import { writeMissingCopiedFiles } from '../../git/worktree-include'
import { progressPercent, progressThrottle, type DispatchCheckoutPathOf, type PrepareDispatchCheckout } from './dispatch-repository'
import { DispatchProjectCopy } from './dispatch-project'
import { projectsFor } from '../../data/projects/projects'
import { projectSetupOf } from '../../data/projects/project-setup'
import { projectSetupScriptOf, runProjectSetupScript } from '../projects/project-setup-script'
import { SPAN_SERVICES } from '../../data/insights/registries'
import { isPullRequestMergeWake } from './session-wake'
import type { SessionRuntime, SessionRunRequest, SessionRunLifecycle } from '../session-runtime'
import { taskSystemContext } from './run-task-context'
import { taskFolderStages, type CreateSessionTaskFolder, type CreatedSessionTaskFolder, type TaskFolderTurn } from './session-task-folders'
import type { SessionFoldersTurn } from './session-folders'
import type { SyncedSession } from './session-sync'
import type { TaskFolderPlan } from '../../git/task-folder-plan'
import { runEnvironmentText } from '../service-runs/service-instructions'
import { serviceRunTools } from '../service-runs/service-run-tools'

const log = createLogger('SessionRuntime', 'run-launcher.ts')

class WorkLocallyRequest extends Error {
  constructor() { super('Working in the project folder') }
}

interface SetupStepUpdate extends Pick<StatusCardStep, 'percent' | 'detail' | 'substeps'> {
  status: StatusCardStepStatus
}

interface TaskFolderSetup extends Pick<CreateSessionTaskFolder, 'actor' | 'naming' | 'baseBranch' | 'siblingBaseBranch' | 'starts' | 'signal'> {
  onStage: (stage: string, update: SetupStepUpdate) => void
  note: (line: string) => void
}

interface WorktreeSetup extends TaskFolderSetup, Pick<TaskFolderTurn, 'projectId' | 'projectFolder' | 'repositories'> {}

interface MadeWorktree {
  taskFolder: TaskFolder | null
  gitContext: GitCheckout | null
}

function isOpenStep(step: StatusCardStep | undefined): boolean {
  return step?.status === 'pending' || step?.status === 'active'
}

function madeWorktreeFacts({ taskFolder, gitContext }: MadeWorktree) {
  return {
    branch: taskFolder?.branch ?? gitContext?.branch,
    worktreePath: taskFolder?.primaryPath ?? gitContext?.worktreePath,
    taskFolder: taskFolder?.root,
  }
}

function standInDirectory(taskFolder: TaskFolder | null, projectPath: string | undefined): string | null {
  return taskFolder && !taskFolder.primaryIsWorktree && !isTaskFolderPath(projectPath) ? taskFolder.primaryPath : null
}

function resumesAfterFolderChoice(request: SessionRunRequest): boolean {
  const source = request.options.promptSource ?? 'typed'
  return (source === 'typed' || source === 'queued' || source === 'dispatch') && !request.options.via
    && !request.exchangeIds?.length && !request.reportExchangeIds?.length
}

export class RunLauncher {
  pendingStarts = new Map<RunHandle, PendingStart>()
  pendingSetupControllers = new Map<string, AbortController>()
  private readonly worktreeSetupControllers = new WeakSet<AbortController>()
  failedSetupPrompts = new Map<string, PromptOptions>()
  promptsAwaitingFolder = new Map<string, SessionRunRequest>()
  prepareDispatchCheckout: PrepareDispatchCheckout | null = null
  dispatchCheckoutPathOf: DispatchCheckoutPathOf | null = null

  constructor(private readonly rt: SessionRuntime) {}

  continueSetupLocally(sessionId: string): boolean {
    const controller = this.pendingSetupControllers.get(sessionId)
    if (!controller || controller.signal.aborted || !this.worktreeSetupControllers.has(controller)) return false
    log.info('worktree_setup_work_locally', { sessionId })
    controller.abort(new WorkLocallyRequest())
    return true
  }

  resumeAfterFolderChoice(sessionId: string): void {
    const request = this.promptsAwaitingFolder.get(sessionId)
    if (!request) return
    this.promptsAwaitingFolder.delete(sessionId)
    log.info('folder_choice_resume', { sessionId, clientPromptId: request.options.clientPromptId })
    void this.rt.runTurn(request)
      .then((lifecycle) => lifecycle.agentSessionId)
      .catch((error: Error) => {
        log.warn('folder_choice_resume_failed', { sessionId, error: error.message })
        this.rt.publish(sessionId, { type: 'error', message: error.message, isError: true })
      })
  }

  userMessageEvent(
    options: PromptOptions,
    delivery?: PromptDelivery,
    actor?: Actor,
  ): NormalizedEvent {
    const event: Extract<NormalizedEvent, { type: 'user_message' }> = {
      type: 'user_message',
      text: options.displayPrompt ?? options.prompt,
    }
    if (options.displayPrompt !== undefined) {
      const { paths } = splitPromptFiles(options.prompt)
      if (paths.length) event.attachedFilePaths = paths
    }
    if (delivery) event.delivery = delivery
    if (actor?.user) event.author = actor.user
    if (options.clientPromptId) event.clientPromptId = options.clientPromptId
    if (options.imageAttachmentRefs?.length) event.imageAttachmentRefs = options.imageAttachmentRefs
    if (options.imageAttachments?.length) event.imageAttachments = options.imageAttachments
    if (options.via) event.via = options.via
    if (options.sender) event.sender = options.sender
    if (options.suggestedBy) event.suggestedBy = options.suggestedBy
    return event
  }

  private async recordSender(sessionId: string, options: PromptOptions, actor: Actor | undefined): Promise<void> {
    const sender: RecordedPromptSender | null = options.sender
      ?? (actor?.user && !options.via ? { kind: 'user', user: actor.user } : null)
    if (!sender) return
    const turn: PromptTurnRecord = { agentText: options.prompt, turnId: options.clientPromptId }
    if (options.suggestedBy) {
      turn.shown = options.displayPrompt ?? options.prompt
      turn.suggestedBy = options.suggestedBy
    }
    try {
      await recordPromptSender(await this.rt.turnOrganization(sessionId) ?? LOCAL_ORGANIZATION_ID, sessionId, sender, turn)
    } catch (error) {
      log.warn('prompt_sender_append_failed', { sessionId, error: String(error) })
    }
  }

  private async hasActiveNativeGoal(backend: AgentBackend, threadId: string, request: SessionRunRequest): Promise<boolean> {
    if (!backend.getThreadGoal && backend.id !== 'antigravity') return false
    try {
      const goal = await withActorScope(request.actor ?? HOST_ACTOR, () => this.rt.history.getThreadGoal(backend.id, threadId))
      return goal?.status === 'active' && goal.threadId === threadId
    } catch (error) {
      log.debug('pr_watch_goal_read_failed', { sessionId: request.sessionId, error: String(error) })
      return false
    }
  }

  mayJoinTurn(request: SessionRunRequest, session: BackendSession): boolean {
    if (request.beforeStart || !this.rt.sharesRunSeat(request.sessionId, request.actor) || !this.rt.serviceTurns.mayJoin(request)) return false
    const isTurnActive = isSessionBusyStatus(session.status) && session.status !== 'background'
    if (!this.rt.runResources.mayJoin(request, isTurnActive)) return false
    return request.options.sender?.kind !== 'service' || hasSameAgentSettings(request.input, session.runInput)
  }

  async steerActiveTurn(
    request: SessionRunRequest,
    agentSessionId: string,
    session: BackendSession,
    goalTurn?: Turn,
  ): Promise<SessionRunLifecycle | null> {
    if (skillRequest(request.options)) return null
    if (!this.mayJoinTurn(request, session)) return null
    const backend = this.rt.backendFor(session.backendId)
    const targetTurn = request.automationId ? this.rt.turns.stoppable(request.sessionId) : undefined
    if (goalTurn && !await this.hasActiveNativeGoal(backend, agentSessionId, request)) return null
    const activeMode = session.runInput?.permissionMode
    if (activeMode) enforce(hostPolicies().forWork(await organizationOfSession(session.sessionId)).runDenial({ mode: activeMode, provider: session.backendId }))
    const fileAttachments = await resolvePromptFiles(request.options)
    const input = {
      prompt: await withOfficeText(await withNotebookJsonOutputs(await inlineSessionGuidePrompt(request.options.prompt, request.sessionId, session.runInput?.workingDirectory), fileAttachments), fileAttachments),
      imageAttachments: await resolvePromptImages(request.options),
      fileAttachments,
    }
    if (goalTurn && (this.rt.turns.stoppable(request.sessionId) !== goalTurn || goalTurn.wasStopped || goalTurn.isSettled
      || this.rt.activeSessions.get(request.sessionId) !== session || session.status !== 'running' || session.agentSessionId !== agentSessionId
      || !this.mayJoinTurn(request, session))) return null
    if (request.automationId) {
      if (!targetTurn || targetTurn.phase.phase !== 'running' || targetTurn.wasStopped || targetTurn.isParked
        || targetTurn !== this.rt.turns.stoppable(request.sessionId)
        || this.rt.activeSessions.get(request.sessionId) !== session || session.agentSessionId !== agentSessionId
        || !this.rt.scheduler.canSteerAutomation(request, session)) return null
    }
    const handle = await backend.steerSession(agentSessionId, {
      ...input,
      requireReady: !!request.automationId,
      confirmReceipt: !!request.reportExchangeIds?.length,
    })
    if (!handle) return null
    if (request.reportExchangeIds?.length) this.rt.orchestration?.reportsAccepted(request.reportExchangeIds)
    const steeredIds = request.exchangeIds?.splice(0) ?? []
    if (steeredIds.length) {
      const activeRun = this.rt.activeRunRequests.get(request.sessionId)
      if (activeRun?.runId) {
        const activeIds = (activeRun.exchangeIds ??= [])
        activeIds.push(...steeredIds.filter((exchangeId) => !activeIds.includes(exchangeId)))
        this.rt.orchestration?.received.runStarted({ runId: activeRun.runId, sessionId: request.sessionId, exchangeIds: steeredIds })
      } else {
        request.exchangeIds = steeredIds
        const steered = this.rt.runExchanges(request)
        if (steered) this.rt.orchestration?.received.runStarted(steered)
        void handle.runPromise.then(
          () => this.rt.settleRunExchanges(request, handle.abortController.signal.aborted ? 'interrupted' : 'completed', handle, {}),
          () => this.rt.settleRunExchanges(request, handle.abortController.signal.aborted ? 'interrupted' : 'failed', handle, {}),
        )
      }
    }

    session.lastActivityAt = Date.now()
    const startsTurn = this.rt.turns.current(session.sessionId)?.isSettled ?? true
    if (startsTurn) this.rt.turnLog.delete(session.sessionId)
    const userMessage = this.userMessageEvent(request.options, startsTurn ? undefined : 'steer', request.actor)
    void this.recordSender(session.sessionId, request.options, request.actor)
    if (backend.isSessionRunning(agentSessionId)) {
      this.rt.restarts.saveRestartRun({ ...request, input: { ...(session.runInput ?? request.input), agentSessionId } }, await sessionIsOrganizationWork(request.sessionId), 'running')
    }
    this.rt.publish(session.sessionId, userMessage)

    const done = handle.runPromise.then(() => (
      handle.resultText ? { output: handle.resultText } : {}
    ))
    void done.catch(() => {})
    return {
      agentSessionId: Promise.resolve({ agentSessionId }),
      done,
      cancel: () => {},
      disposition: 'steered',
    }
  }

  startRunLifecycle(request: SessionRunRequest): Promise<SessionRunLifecycle> {
    return withActorScope(request.actor ?? HOST_ACTOR, () => this.startRunLifecycleInScope(request))
  }

  private async startRunLifecycleInScope(request: SessionRunRequest): Promise<SessionRunLifecycle> {
    const previousTurn = this.rt.turns.current(request.sessionId)
    const previousSession = this.rt.activeSessions.get(request.sessionId)
    this.rt.turnLog.delete(request.sessionId)
    const turn = this.rt.turns.begin(request.sessionId, { id: request.options.clientPromptId })
    const releaseLaunch = turn.onStop(() => true)
    try {
      return await startRun(this.rt, this.pendingStarts, (run, traceId, stop, release) => this.launchRun(run, traceId, stop, release), request, turn, releaseLaunch)
    } catch (error) {
      turn.closeStop()
      if (this.rt.turns.current(request.sessionId) === turn && turn.phase.phase === 'starting') {
        const current = this.rt.activeSessions.get(request.sessionId)
        if (current === previousSession) this.rt.turns.restoreAfterFailedLaunch(request.sessionId, turn, previousTurn)
        else this.rt.statuses.endTurn(request.sessionId, 'failed', turn)
      }
      this.rt.scheduler.processQueueForSession(request.sessionId)
      throw error
    } finally {
      releaseLaunch()
    }
  }

  stopsWithTurn(turn: Turn, sessionId: string, backend: AgentBackend, handle: RunHandle): void {
    this.rt.turns.bindRun(handle, turn)
    const releaseRun = turn.onStop(() => {
      const session = this.rt.activeSessions.get(sessionId)
      if (session?.backendId === backend.id && session.agentSessionId && session.agentSessionId === handle.agentSessionId
        && (isSessionBusyStatus(session.status) || hasOpenBackgroundQuery(session, this.rt.backgroundTasks) || backend.isSessionRunning(session.agentSessionId))
        && backend.cancelSession(session.agentSessionId)) return true
      if (!backend.getPendingHandles().includes(handle)) return false
      handle.abortController.abort()
      return true
    })
    const settle = (): void => {
      releaseRun()
      const session = this.rt.activeSessions.get(sessionId)
      const threadId = session?.agentSessionId
      if (session?.backendId === backend.id && threadId && threadId === handle.agentSessionId && hasOpenBackgroundQuery(session, this.rt.backgroundTasks)) {
        turn.onStop(() => backend.cancelSession(threadId))
      } else turn.closeStop()
    }
    void handle.runPromise.then(settle, settle)
  }

  private async copyMemberFolders(
    sessionId: string,
    turn: Turn,
    copy: DispatchProjectCopy,
    options: Omit<Parameters<DispatchProjectCopy['copyMembers']>[0], 'prepare' | 'signal' | 'onChange'> & { onStep: (update: SetupStepUpdate) => void },
  ): Promise<void> {
    const prepare = this.prepareDispatchCheckout
    if (!prepare) throw new Error('This host cannot copy a repository.')
    const setupController = new AbortController()
    this.pendingSetupControllers.get(sessionId)?.abort(new Error('Interrupted'))
    this.pendingSetupControllers.set(sessionId, setupController)
    const releaseSetup = turn.onStop(() => {
      this.rt.scheduler.drainQueue(sessionId)
      setupController.abort(new Error('Interrupted'))
      if (this.pendingSetupControllers.get(sessionId) === setupController) this.pendingSetupControllers.delete(sessionId)
      return true
    })
    try {
      options.onStep({ status: 'active', substeps: copy.snapshot() })
      await copy.copyMembers({
        ...options,
        prepare,
        signal: setupController.signal,
        onChange: () => options.onStep({ status: 'active', substeps: copy.snapshot() }),
      })
      options.onStep({ status: 'done', substeps: copy.snapshot() })
    } finally {
      releaseSetup()
      if (this.pendingSetupControllers.get(sessionId) === setupController) this.pendingSetupControllers.delete(sessionId)
    }
  }

  private makeTaskFolder(sessionId: string, plan: TaskFolderPlan, options: TaskFolderSetup): Promise<CreatedSessionTaskFolder> {
    const repositories = [
      ...(plan.workingMemberIsRepository ? [{ path: plan.workingMember, name: basename(plan.workingMember) }] : []),
      ...plan.repositories,
    ]
    return dispatchStep(
      'task_folder_create',
      { projectPath: plan.workingMember, baseBranch: options.baseBranch ?? '', repositoryCount: repositories.length, fn: 'createTaskFolder', file: 'run-launcher.ts' },
      async (annotate) => {
        options.note(`Task folder: ${repositories.length} ${repositories.length === 1 ? 'repository' : 'repositories'}`)
        const created = await this.rt.taskFolders.create(sessionId, plan, {
          actor: options.actor,
          naming: options.naming,
          baseBranch: options.baseBranch,
          siblingBaseBranch: options.siblingBaseBranch,
          starts: options.starts,
          signal: options.signal,
          onRepository: taskFolderStages(repositories, options.onStage, (name, count) => options.note(`Worktree ${count} of ${repositories.length}: ${name}`)),
        })
        annotate({ branch: created.taskFolder.branch, root: created.taskFolder.root })
        return created
      },
    )
  }

  private async makeWorktree(sessionId: string, setup: WorktreeSetup): Promise<MadeWorktree> {
    const { projectFolder, baseBranch } = setup
    const plan = await this.rt.taskFolders.plan(sessionId, { projectId: setup.projectId, projectFolder, repositories: setup.repositories, actor: setup.actor })
    if (plan) {
      const { taskFolder, checkout } = await this.makeTaskFolder(sessionId, plan, setup)
      return { taskFolder, gitContext: checkout && this.rt.checkouts.attach(taskFolder.primaryPath, checkout) }
    }
    const gitContext = await dispatchStep(
      'worktree_create',
      {
        projectPath: projectFolder,
        baseBranch: baseBranch ?? '',
        fn: 'createWorktree',
        file: 'run-launcher.ts',
      },
      async (annotate) => {
        const created = await this.rt.checkouts.create(projectFolder, baseBranch ?? undefined, {
          signal: setup.signal,
          naming: setup.naming,
          onStage: setup.onStage,
        })
        annotate({ branch: created.branch ?? '', targetBranch: created.targetBranch, worktreePath: created.worktreePath ?? '' })
        return created
      },
    )
    return { taskFolder: null, gitContext }
  }

  private async sessionProject(sessionId: string, actor: Actor): Promise<Project | null> {
    const projectId = await this.rt.sessionFolders.projectIdOf(sessionId)
    return projectId ? projectsFor(actor).get(projectId).catch(() => null) : null
  }

  private announceMadeWorktree(sessionId: string, made: MadeWorktree, projectFolder: string, prompt: string, actor: Actor | undefined, preferences: SessionRunInput['executionPreferences']): void {
    const { taskFolder, gitContext } = made
    if (gitContext) {
      this.rt.publish(sessionId, { type: 'git_context', cwd: gitContext.worktreePath ?? projectFolder, gitContext })
      void this.rt.sessionCheckouts.nameWorktreeBranch(sessionId, gitContext, prompt, actor, preferences)
    } else if (taskFolder) {
      void this.rt.taskFolders.nameBranch(sessionId, taskFolder.root, prompt, actor, preferences)
    }
  }

  private async providerDirectoriesFor(sessionId: string, turn: SessionFoldersTurn, projectRoot: string | null): Promise<string[]> {
    await dispatchStep(
      'session_folders',
      { cwd: turn.workingDirectory, fn: 'SessionFolders.resolve', file: 'run-launcher.ts' },
      async (annotate) => {
        const folders = await this.rt.sessionFolders.resolve(sessionId, turn)
        annotate({ folderCount: folders.length })
      },
    )
    const granted = this.rt.sessionFolders.grantedPaths(sessionId)
    return projectRoot ? [...new Set([...granted, resolveHomePath(projectRoot)])] : granted
  }

  private async syncSession(request: SessionRunRequest, turn: Turn): Promise<{ step: StatusCardStep; pathNote?: { from: string; to: string } } | null> {
    const sync = this.rt.sessionSync
    const { sessionId, options, input } = request
    const syncSessionId = input.forked && options.forkSourceSessionId ? options.forkSourceSessionId : sessionId
    if (!sync || !sync.isBehind(syncSessionId, options)) return null
    const step: StatusCardStep = { ...SESSION_SYNC_SETUP_STEP, status: 'active', startedAt: Date.now() }
    const agent: StatusCardStep = { ...AGENT_SETUP_STEP, status: 'pending' }
    const card = (): StatusCardState => ({
      id: worktreeSetupCardId(sessionId),
      title: step.status === 'error' ? 'Session sync failed' : `${SESSION_SYNC_SETUP_STEP.label}…`,
      icon: 'server', status: step.status === 'error' ? 'error' : 'active', steps: [{ ...step }, { ...agent }],
    })
    const controller = new AbortController()
    this.pendingSetupControllers.get(sessionId)?.abort(new Error('Interrupted'))
    this.pendingSetupControllers.set(sessionId, controller)
    const releaseSync = turn.onStop(() => { controller.abort(new Error('Interrupted')); return true })
    this.rt.publish(sessionId, { type: 'status_card', card: card() })
    try {
      const result = await sync.sync({
        sessionId: syncSessionId, knownHead: options.knownHead ?? null, sourceHostId: options.sourceHostId,
        receivedTransferId: options.receivedTransferId, repository: request.repository?.repository,
      }, request.actor ?? HOST_ACTOR, request.repository?.deviceId ?? request.deviceId, controller.signal, (substeps) => {
        step.substeps = substeps
        this.rt.publish(sessionId, { type: 'status_card', card: card() })
      })
      if (controller.signal.aborted) throw new Error('Interrupted')
      if (result.state === 'failed') {
        Object.assign(step, { status: 'error', endedAt: Date.now(), detail: result.message })
        const failed = card()
        failed.recovery = 'sync'
        failed.syncFailureReason = result.reason
        this.failedSetupPrompts.set(sessionId, options)
        this.rt.statuses.endTurn(sessionId, 'failed', turn)
        this.rt.publish(sessionId, { type: 'status_card', card: failed })
        throw new Error(result.message)
      }
      Object.assign(step, { status: 'done', endedAt: Date.now() })
      if (syncSessionId === sessionId) await this.continueHere(request, result.synced)
      return { step, pathNote: result.synced?.pathNote }
    } finally {
      releaseSync()
      if (this.pendingSetupControllers.get(sessionId) === controller) this.pendingSetupControllers.delete(sessionId)
    }
  }

  private async continueHere(request: SessionRunRequest, synced: SyncedSession | undefined): Promise<void> {
    const { sessionId, input } = request
    if (synced) {
      Object.assign(input, { workingDirectory: synced.cwd, projectPath: synced.projectRoot ?? synced.cwd, gitContext: synced.checkout })
      if (input.provider === synced.provider && !input.forked) {
        input.agentSessionId = synced.threadId
        request.target = { kind: 'session', sessionId }
      }
      if (synced.checkout) this.rt.publish(sessionId, { type: 'git_context', cwd: synced.cwd, gitContext: synced.checkout })
    } else {
      const checkout = this.rt.sessionCheckouts.getGitContext(sessionId)
      const record = checkout?.worktreePath ? null : await getSessionRecord(ANY_ORGANIZATION, sessionId).catch(() => null)
      const cwd = checkout?.worktreePath ?? record?.cwd
      if (!cwd) return
      Object.assign(input, { workingDirectory: cwd, projectPath: checkout?.repoRoot ?? record?.projectRoot ?? cwd, gitContext: checkout ?? null })
    }
    input.worktreeBaseBranch = null
    input.worktreeRepositories = null
    request.repository = undefined
  }

  private async launchRun(request: SessionRunRequest, turnTraceId: string, turn: Turn, releaseLaunch: () => void): Promise<StartedRun> {
    const synced = await this.syncSession(request, turn)
    await this.rt.sessionCheckouts.finishHeldMove(request.sessionId)
    await request.beforeStart?.()
    const lineage = resolveSessionLineageById(request.sessionId)
    if (lineage && workspaceThreadWasMoved(lineage) && !synced) {
      const { active } = lineage
      const checkout = this.rt.sessionCheckouts.getGitContext(request.sessionId)
      const workingDirectory = checkout?.worktreePath ?? active.cwd
      const workspaceHandoff = !active.providerSessionId && lineage.members.at(-2)?.provider === active.provider
      Object.assign(request.input, {
        workingDirectory,
        projectPath: workingDirectory,
        gitContext: checkout ?? null,
        worktreeBaseBranch: null,
        worktreeRepositories: null,
        ...(workspaceHandoff && { agentSessionId: null, forked: false, projectId: null }),
      })
      request.repository = undefined
      request.projectCopy = undefined
    }
    request = await this.rt.sessionCheckouts.continueInMovedCheckout(request)
    if (request.input.forkPointId) {
      const active = resolveSessionLineageById(request.sessionId)?.active
      if (active?.providerSessionId) {
        const { forkPointId: _pointId, ...input } = request.input
        request = {
          ...request,
          input: { ...input, agentSessionId: active.providerSessionId, forked: false },
          target: { kind: 'session', sessionId: request.sessionId },
        }
      }
    }
    await this.rt.handoffs.handOffForPrompt(request, request.actor ?? HOST_ACTOR, turn.signal)
    const { input, target, options, sessionId } = request
    this.failedSetupPrompts.delete(sessionId)
    this.promptsAwaitingFolder.delete(sessionId)
    const pendingHandoff = this.rt.handoffs.pendingHandoffFor(sessionId)
    if (pendingHandoff) {
      const activeMember = resolveSessionLineageById(sessionId)?.active
      if (activeMember?.provider !== input.provider) {
        if (pendingHandoff.workspaceMove) throw new Error('Send one turn with the current agent in the new folder before switching agents.')
        throw new Error(`Session ${sessionId} has a provisional handoff to ${activeMember?.provider ?? 'another provider'}`)
      }
    }
    const activeLineage = resolveSessionLineageById(sessionId)?.active
    if (input.forked && activeLineage?.providerSessionId
      && (activeLineage.provider !== input.provider || activeLineage.providerSessionId !== input.agentSessionId)) {
      throw new Error('The fork source is no longer the active session thread.')
    }
    const isContinuation = target.kind === 'session' || (!input.forked && !!activeLineage?.providerSessionId)
    const existingSession = isContinuation ? this.rt.activeSessions.get(sessionId) : undefined
    const resumeAgentSessionId = isContinuation
      ? existingSession?.agentSessionId
        ?? (activeLineage?.provider === input.provider ? activeLineage.providerSessionId : null)
        ?? input.agentSessionId
      : null
    const provider = pendingHandoff ? existingSession?.backendId ?? input.provider : input.provider
    const backend = this.rt.backendFor(provider)
    this.rt.rateLimitPark.rateLimits.clear(sessionId)

    if (existingSession) {
      existingSession.lastActivityAt = Date.now()
    }

    const incoming = input.gitContext
    const isForkingInput = !pendingHandoff && !!input.forked && !!input.agentSessionId
    if (isForkingInput && input.agentSessionId && !activeLineage?.providerSessionId && !input.forkPointId) {
      await this.rt.recordActivity({ kind: 'session', id: sessionId }, request.actor ?? HOST_ACTOR, forkedFrom(input.agentSessionId, input.forkExcludeLatestTurn))
    }
    const sessionGitContext = isForkingInput ? null : existingSession?.gitContext
    let effectiveGitCtx = sessionGitContext ?? incoming ?? null

    const repositoryRun = request.repository
    let worktreeBaseBranch = input.worktreeBaseBranch
    const makesWorktree = !(repositoryRun && (repositoryRun.repository.worktreePath || (!worktreeBaseBranch && !repositoryRun.repository.newWorktree)))
    const projectCopyRun = request.projectCopy
    const projectCopy = projectCopyRun
      ? new DispatchProjectCopy(repositoryRun?.repository.cloneUrl ?? null, projectCopyRun.members)
      : null
    const copiesMembersOnly = !repositoryRun && !!projectCopy && await projectCopy.needsCopy(input.projectId ?? null, request.actor ?? HOST_ACTOR)
    const setupSteps: StatusCardStep[] = [
      ...(synced ? [synced.step] : []),
      ...[
        ...(repositoryRun || copiesMembersOnly ? [{ id: 'repository', label: projectCopy ? PROJECT_COPY_STEP_LABEL : 'Preparing repository' }] : []),
        ...(makesWorktree ? WORKTREE_SETUP_STEPS : []),
        AGENT_SETUP_STEP,
      ].map((step): StatusCardStep => ({ ...step, status: 'pending' })),
    ]
    let setupCardActive = !!synced
    let worksLocally = false
    let createdWorktreePath: string | undefined
    const setupOutput: string[] = []
    const stepFor = (id: string) => setupSteps.find((step) => step.id === id)
    const setStep = (id: string, update: SetupStepUpdate): void => {
      const step = stepFor(id)
      if (!step) return
      const now = Date.now()
      if (update.status === 'skipped') {
        delete step.startedAt
        delete step.endedAt
      } else if (update.status !== 'pending') {
        step.startedAt ??= now
        if (update.status !== 'active') step.endedAt = now
      }
      step.status = update.status
      if (update.status !== 'active') delete step.percent
      else if (update.percent !== undefined) step.percent = update.percent
      if (update.detail) step.detail = update.detail
      if (update.substeps) step.substeps = update.substeps
      else if (update.status === 'skipped') delete step.substeps
    }
    const announceStep = (id: string): void => {
      const step = stepFor(id)
      if (step?.status === 'pending') step.status = 'active'
    }
    const buildSetupCard = (): StatusCardState => {
      const failedStep = setupSteps.find((step) => step.status === 'error')
      const isWorktree = makesWorktree && !worksLocally
      return {
        id: worktreeSetupCardId(sessionId),
        title: failedStep
          ? (failedStep.id === 'repository' ? 'Repository setup failed' : 'Worktree setup failed')
          : stepFor('repository')?.status === 'active' ? (projectCopy ? `${PROJECT_COPY_STEP_LABEL}…` : 'Preparing repository…') : isWorktree ? 'Preparing worktree…' : 'Starting session…',
        icon: isWorktree ? 'git-branch' : 'server',
        status: failedStep ? 'error' : 'active',
        output: setupOutput
          .flatMap((line) => line.split('\n'))
          .slice(-100)
          .map((line) => line.slice(0, 2048)),
        worktreeBaseBranch: worksLocally ? undefined : worktreeBaseBranch ?? undefined,
        steps: setupSteps.map((step) => ({ ...step })),
      }
    }
    const publishSetupCard = (card = buildSetupCard()): void => this.rt.publish(sessionId, { type: 'status_card', card })
    if (repositoryRun) {
      const prepareCheckout = this.prepareDispatchCheckout
      if (!prepareCheckout) throw new Error('This host cannot copy a repository.')
      const setupController = new AbortController()
      this.pendingSetupControllers.get(sessionId)?.abort(new Error('Interrupted'))
      this.pendingSetupControllers.set(sessionId, setupController)
      const releaseSetup = turn.onStop(() => {
        this.rt.scheduler.drainQueue(sessionId)
        setupController.abort(new Error('Interrupted'))
        if (this.pendingSetupControllers.get(sessionId) === setupController) this.pendingSetupControllers.delete(sessionId)
        return true
      })
      setupCardActive = true
      setupOutput.push(`Preparing ${repositoryRun.repository.cloneUrl}`)
      projectCopy?.startWorking()
      setStep('repository', projectCopy ? { status: 'active', substeps: projectCopy.snapshot() } : { status: 'active' })
      publishSetupCard()
      const mayPublish = progressThrottle(250)
      let lastLineIsProgress = false
      try {
        const path = await dispatchStep(
          'repository_prepare',
          { cloneUrl: repositoryRun.repository.cloneUrl, fn: 'prepareDispatchCheckout', file: 'run-launcher.ts' },
          async (annotate) => {
            const prepared = await prepareCheckout(
              repositoryRun.repository,
              { principal: (request.actor ?? HOST_ACTOR).principal, deviceId: repositoryRun.deviceId },
              {
                signal: setupController.signal,
                onOutput: (line, isProgress) => {
                  if (isProgress && lastLineIsProgress) setupOutput[setupOutput.length - 1] = line
                  else setupOutput.push(line)
                  lastLineIsProgress = isProgress
                  if (projectCopy) {
                    if (isProgress) projectCopy.progressWorking(line)
                    setStep('repository', { status: 'active', substeps: projectCopy.snapshot() })
                  } else setStep('repository', { status: 'active', percent: progressPercent(line) ?? undefined })
                  if (mayPublish()) publishSetupCard()
                },
              },
            )
            annotate({ path: prepared })
            return prepared
          },
        )
        const checkout = (await this.rt.checkouts.refresh(path)).checkout
        input.workingDirectory = path
        input.projectPath = checkout?.repoRoot ?? path
        effectiveGitCtx = checkout
        if (makesWorktree && !worktreeBaseBranch) {
          worktreeBaseBranch = repositoryRun.repository.baseBranch ?? checkout?.targetBranch ?? await getDefaultBranch(path)
        }
        if (checkout) this.rt.publish(sessionId, { type: 'git_context', cwd: path, gitContext: checkout })
        setupOutput.push(`Repository ready at ${path}`)
        log.info('repository_prepared', { sessionId, path })
        if (projectCopy && projectCopyRun) {
          projectCopy.finishWorking(checkout?.repoRoot ?? path, 'done')
          await projectCopy.copyMembers({
            sessionId,
            projectId: input.projectId ?? null,
            prepare: prepareCheckout,
            run: projectCopyRun,
            actor: request.actor ?? HOST_ACTOR,
            signal: setupController.signal,
            onOutput: (line) => setupOutput.push(line),
            onChange: () => {
              setStep('repository', { status: 'active', substeps: projectCopy.snapshot() })
              publishSetupCard()
            },
          })
          await projectCopy.saveCheckouts(sessionId, input.projectId ?? null, request.actor ?? HOST_ACTOR)
        }
        setStep('repository', projectCopy ? { status: 'done', substeps: projectCopy.snapshot() } : { status: 'done' })
        announceStep(setupSteps[setupSteps.findIndex((step) => step.id === 'repository') + 1]!.id)
        publishSetupCard()
      } catch (e) {
        if (setupController.signal.aborted) {
          log.info('repository_setup_interrupted', { sessionId })
          throw setupController.signal.reason instanceof Error
            ? setupController.signal.reason
            : new Error('Interrupted')
        }
        log.error('repository_prepare_failed', { sessionId, error: String(e) })
        const message = e instanceof Error ? e.message : String(e)
        setupOutput.push(message)
        projectCopy?.finishWorking('', 'error', message)
        setStep('repository', projectCopy ? { status: 'error', substeps: projectCopy.snapshot() } : { status: 'error', detail: message })
        const card = buildSetupCard()
        const connectionsUrl = e instanceof GithubConnectionRequiredError ? accountConnectionsUrl() : null
        if (connectionsUrl) {
          card.recovery = 'connect-github'
          card.recoveryUrl = connectionsUrl
        }
        this.failedSetupPrompts.set(sessionId, options)
        this.rt.statuses.endTurn(sessionId, 'failed', turn)
        this.rt.publish(sessionId, { type: 'status_card', card })
        throw e
      } finally {
        releaseSetup()
        if (this.pendingSetupControllers.get(sessionId) === setupController) {
          this.pendingSetupControllers.delete(sessionId)
        }
      }
    }

    const resolvedProjectPath = projectScopeOf(input)
    annotateDispatch({
      provider,
      projectRoot: resolvedProjectPath ?? '',
      isContinuation,
      isFork: isForkingInput,
      isResume: !!resumeAgentSessionId,
      hasPendingHandoff: !!pendingHandoff,
    })

    if (!repositoryRun && !effectiveGitCtx?.worktreePath && resolvedProjectPath && resolvedProjectPath !== '~') {
      const statusGitCtx = await dispatchStep(
        'git_state',
        { projectPath: resolvedProjectPath, fn: 'readCheckout', file: 'run-launcher.ts' },
        async (annotate) => {
          const read = await readCheckout(resolvedProjectPath).catch(() => null)
          const isWorktree = !!read?.checkoutRoot && !isSameRealPath(read.checkoutRoot, read.status.repoRoot)
          const checkout = gitCheckoutFromState(read?.status, isWorktree ? resolvedProjectPath : undefined, read?.status.repoRoot)
          annotate({ branch: checkout?.branch ?? '', worktreePath: checkout?.worktreePath ?? '' })
          return checkout
        },
      )
      effectiveGitCtx = statusGitCtx
      if (existingSession) existingSession.gitContext = statusGitCtx ?? undefined
    }

    const turnActor = request.actor ?? HOST_ACTOR
    if (projectCopy && projectCopyRun && !repositoryRun) {
      if (copiesMembersOnly) await this.copyMemberFolders(sessionId, turn, projectCopy, {
        sessionId,
        projectId: input.projectId ?? null,
        run: projectCopyRun,
        actor: turnActor,
        onOutput: (line) => setupOutput.push(line),
        onStep: (update) => {
          setupCardActive = true
          setStep('repository', update)
          if (update.status === 'done') announceStep(setupSteps[setupSteps.findIndex((step) => step.id === 'repository') + 1]!.id)
          publishSetupCard()
        },
      })
      const workingRoot = effectiveGitCtx?.repoRoot ?? resolvedProjectPath
      if (workingRoot && workingRoot !== '~') projectCopy.keepWorking(workingRoot)
      await projectCopy.saveCheckouts(sessionId, input.projectId ?? null, turnActor)
    }
    let taskFolder: TaskFolder | null = this.rt.taskFolders.ofTurn(sessionId, effectiveGitCtx?.worktreePath ?? resolvedProjectPath, resolvedProjectPath)
    let madeTaskFolder = false
    let isProjectSettled = false

    const baseBranch = worktreeBaseBranch
    if (baseBranch && !effectiveGitCtx?.worktreePath && !taskFolder && resolvedProjectPath) {
      const setupController = new AbortController()
      this.pendingSetupControllers.get(sessionId)?.abort(new Error('Interrupted'))
      this.pendingSetupControllers.set(sessionId, setupController)
      const releaseSetup = turn.onStop(() => {
        this.rt.scheduler.drainQueue(sessionId)
        setupController.abort(new Error('Interrupted'))
        if (this.pendingSetupControllers.get(sessionId) === setupController) this.pendingSetupControllers.delete(sessionId)
        return true
      })
      this.worktreeSetupControllers.add(setupController)
      setupCardActive = true
      setupOutput.push(`Creating worktree from ${baseBranch}`)
      announceStep('fetch')
      publishSetupCard()
      const mayPublishCheckout = progressThrottle(250)
      let stagesOpen = true
      const onStage = (stage: string, update: SetupStepUpdate): void => {
        if (!stagesOpen) return
        const isProgress = update.percent !== undefined && stepFor(stage)?.startedAt !== undefined
        setStep(stage, update)
        if (!isProgress || mayPublishCheckout()) publishSetupCard()
      }
      const skipOpenSteps = (): void => {
        for (const step of WORKTREE_SETUP_STEPS) {
          if (isOpenStep(stepFor(step.id))) setStep(step.id, { status: 'skipped' })
        }
      }
      try {
        await this.rt.sessionFolders.settleProject(sessionId, {
          workingDirectory: resolvedProjectPath,
          repositoryRoot: effectiveGitCtx?.repoRoot,
          projectId: input.projectId,
          noProject: input.noProject,
          preferences: input.executionPreferences,
          actor: turnActor,
        })
        isProjectSettled = true
        const made = await this.makeWorktree(sessionId, {
          projectId: input.projectId,
          projectFolder: resolvedProjectPath,
          repositories: input.worktreeRepositories ?? null,
          actor: turnActor,
          naming: input.executionPreferences?.worktreeBranchNaming,
          baseBranch,
          siblingBaseBranch: input.worktreeSiblingBaseBranch,
          starts: request.worktreeStarts,
          signal: setupController.signal,
          onStage,
          note: (line) => { if (stagesOpen) setupOutput.push(line) },
        })
        const { gitContext } = made
        if (made.taskFolder) {
          taskFolder = made.taskFolder
          madeTaskFolder = true
          skipOpenSteps()
        }
        if (gitContext) {
          if (existingSession) existingSession.gitContext = gitContext
          effectiveGitCtx = gitContext
          createdWorktreePath = gitContext.worktreePath
        }
        const copiedFiles = repositoryRun?.repository.files ?? []
        if (copiedFiles.length > 0 && gitContext?.worktreePath) {
          const written = await writeMissingCopiedFiles(gitContext.worktreePath, copiedFiles)
          setupOutput.push(`Copied ${written} of ${copiedFiles.length} files from .worktreeinclude`)
        }
        const scriptFolder = made.taskFolder?.primaryPath ?? gitContext?.worktreePath
        const projectProject = scriptFolder ? await this.sessionProject(sessionId, turnActor) : null
        if (scriptFolder && projectProject && projectSetupScriptOf(projectProject)) {
          setupSteps.splice(setupSteps.findIndex((step) => step.id === AGENT_SETUP_STEP.id), 0, { ...PROJECT_SETUP_SCRIPT_STEP, status: 'pending' })
          setStep(PROJECT_SETUP_SCRIPT_STEP.id, { status: 'active' })
          publishSetupCard()
          const script = await runProjectSetupScript(projectProject, scriptFolder, { signal: setupController.signal })
          setupController.signal.throwIfAborted()
          if (script.output) setupOutput.push(script.output)
          setStep(PROJECT_SETUP_SCRIPT_STEP.id, script.state === 'warning'
            ? { status: 'warning', detail: 'The setup script failed. The session starts.' }
            : { status: 'done' })
        }
        stagesOpen = false
        const facts = madeWorktreeFacts(made)
        setupOutput.push(`Branch: ${facts.branch}`, facts.taskFolder ? `Task folder: ${facts.taskFolder}` : `Worktree: ${facts.worktreePath}`)
        log.info('worktree_created', { sessionId, ...facts })
        captureServerEvent('worktree_created', {})
        this.announceMadeWorktree(sessionId, made, resolvedProjectPath, options.prompt, request.actor, input.executionPreferences)
        setStep('agent', { status: 'active' })
        publishSetupCard()
      } catch (e) {
        stagesOpen = false
        const reason: unknown = setupController.signal.reason
        if (setupController.signal.aborted && reason instanceof WorkLocallyRequest) {
          worksLocally = true
          input.worktreeBaseBranch = null
          for (const step of WORKTREE_SETUP_STEPS) setStep(step.id, { status: 'skipped' })
          setupOutput.push('Working in the project folder')
          setStep('agent', { status: 'active' })
          publishSetupCard()
        } else if (setupController.signal.aborted) {
          log.info('worktree_setup_interrupted', { sessionId })
          throw reason instanceof Error ? reason : new Error('Interrupted')
        } else {
          log.error('worktree_creation_failed', { sessionId, error: String(e) })
          const message = e instanceof Error ? e.message : String(e)
          setupOutput.push(message)
          const activeSteps = setupSteps.filter((step) => step.status === 'active')
          const failedStepId = activeSteps.at(-1)?.id ?? 'checkout'
          for (const step of activeSteps) setStep(step.id, { status: 'error' })
          const isNamedBySubstep = setupSteps.some((step) => step.substeps?.some((substep) => substep.status === 'error' && substep.detail))
          setStep(failedStepId, { status: 'error', detail: isNamedBySubstep ? undefined : message })
          const card = buildSetupCard()
          card.recovery = 'worktree'
          this.failedSetupPrompts.set(sessionId, options)
          this.rt.statuses.endTurn(sessionId, 'failed', turn)
          publishSetupCard(card)
          throw e
        }
      } finally {
        releaseSetup()
        if (this.pendingSetupControllers.get(sessionId) === setupController) {
          this.pendingSetupControllers.delete(sessionId)
        }
      }
    }

    if (taskFolder && !madeTaskFolder) await this.rt.taskFolders.restore(sessionId, taskFolder, turnActor)

    if (createdWorktreePath) {
      void this.rt.checkouts.refresh(createdWorktreePath)
        .catch((error) => log.warn('checkout_refresh_failed', { sessionId, cwd: createdWorktreePath, error: String(error) }))
    } else if (effectiveGitCtx?.worktreePath) {
      let current = await this.rt.checkouts.refresh(effectiveGitCtx.worktreePath)
      if (!current.checkout && !existsSync(effectiveGitCtx.worktreePath)) {
        await recreateMissingWorktree(effectiveGitCtx)
        current = await this.rt.checkouts.refresh(effectiveGitCtx.worktreePath)
      }
      if (!current.checkout) throw new Error('The session worktree is no longer available')
      effectiveGitCtx = current.checkout
    }
    const useWorktree = !!effectiveGitCtx?.worktreePath
    const effectiveCwd = useWorktree ? effectiveGitCtx!.worktreePath! : standInDirectory(taskFolder, resolvedProjectPath) ?? resolvedProjectPath
    if (effectiveCwd && !existsSync(effectiveCwd)) {
      if (resumesAfterFolderChoice(request)) {
        this.promptsAwaitingFolder.set(sessionId, {
          ...request, input: { ...input }, runId: undefined, servedQueueId: undefined, servedEnqueuedAt: undefined,
        })
      }
      throw new Error(`The working directory ${effectiveCwd} no longer exists. Choose a replacement folder or continue without a project.`)
    }

    this.rt.sessionCheckouts.setSessionGitEnvironment(sessionId, effectiveCwd, effectiveGitCtx)
    effectiveGitCtx = this.rt.sessionCheckouts.getGitContext(sessionId) ?? effectiveGitCtx

    if (effectiveCwd && effectiveCwd !== '~') warmFinder(effectiveCwd)

    try { recordProjectUse(effectiveCwd) }
    catch (error) { log.warn('project_last_use_failed', { sessionId, cwd: effectiveCwd, error: String(error) }) }

    if (setupCardActive && stepFor('agent')?.startedAt === undefined) {
      for (const step of setupSteps) {
        if (step.id !== 'agent' && (step.status === 'pending' || step.status === 'active')) setStep(step.id, { status: 'skipped' })
      }
      setStep('agent', { status: 'active' })
      publishSetupCard()
    }

    const providerDirectories = await this.providerDirectoriesFor(sessionId, {
      workingDirectory: effectiveCwd,
      repositoryRoot: effectiveGitCtx?.repoRoot,
      projectId: input.projectId,
      noProject: input.noProject,
      preferences: input.executionPreferences,
      isProjectSettled,
      actor: turnActor,
    }, useWorktree && resolvedProjectPath ? resolvedProjectPath : null)

    let handoffPayload: SessionRunInput['handoff']
    if (pendingHandoff) {
      handoffPayload = await dispatchStep(
        'handoff_build',
        {
          fromProvider: pendingHandoff.fromProvider,
          fromSessionId: pendingHandoff.fromSessionId,
          fn: 'handoffBuilder',
          file: 'run-launcher.ts',
        },
        async (annotate) => {
          const handoff = await this.rt.handoffs.handoffBuilder(pendingHandoff.fromSessionId,
            (pendingHandoff.workspaceMove ? lineage?.members.at(-2)?.cwd : null) ?? resolvedProjectPath, {
            fromProvider: pendingHandoff.fromProvider, targetProvider: input.provider, targetModel: input.model,
            contextWindow: input.contextWindow, nextPrompt: options.prompt + input.extraInstructions,
            historyTokens: input.executionPreferences?.handoffHistoryTokens ?? DEFAULT_EXECUTION_PREFERENCES.handoffHistoryTokens,
            sourceStatus: this.rt.handoffs.handoffCarry.get(pendingHandoff.fromSessionId)?.status ?? this.rt.activeSessions.get(sessionId)?.status,
            loadPage: (threadId, loadProjectPath, turnLimit, before) => this.rt.history.loadHandoffPage(
              pendingHandoff.fromProvider, pendingHandoff.workspaceMove ? sessionId : threadId, loadProjectPath, turnLimit, before),
            loadFirstTurn: (threadId, loadProjectPath) => this.rt.history.loadHandoffFirstTurn(pendingHandoff.fromProvider, pendingHandoff.workspaceMove ? sessionId : threadId, loadProjectPath),
          })
          const seedSystemAppend = composeHandoffSeed({ fromProvider: pendingHandoff.fromProvider, ...handoff })
          annotate({ seedChars: seedSystemAppend.length })
          return {
            fromProvider: pendingHandoff.fromProvider,
            fromSessionId: pendingHandoff.fromSessionId,
            seedSystemAppend,
          }
        },
      )
    }

    const isPortableFork = !pendingHandoff && !!input.forked && !!input.agentSessionId && backend.supportsNativeFork === false
    if (isPortableFork) {
      const sourceThreadId = input.agentSessionId!
      const forkPointId = input.forkPointId
      handoffPayload = await dispatchStep(
        'handoff_build',
        {
          fromProvider: provider,
          fromSessionId: sourceThreadId,
          fn: 'handoffBuilder',
          file: 'run-launcher.ts',
        },
        async (annotate) => {
          const handoff = await this.rt.handoffs.handoffBuilder(sourceThreadId, resolvedProjectPath, {
            fromProvider: provider,
            targetProvider: provider,
            targetModel: input.model,
            contextWindow: input.contextWindow,
            nextPrompt: options.prompt + input.extraInstructions,
            historyTokens: input.executionPreferences?.handoffHistoryTokens ?? DEFAULT_EXECUTION_PREFERENCES.handoffHistoryTokens,
            sourceStatus: this.rt.handoffs.handoffCarry.get(sourceThreadId)?.status,
            loadPage: forkPointId
              ? (_threadId, loadProjectPath, turnLimit, before) => readResponseForkPage(this.rt, {
                sessionId, sourceThreadId, provider, cwd: loadProjectPath, pointId: forkPointId, turnLimit, before,
              })
              : async (threadId, loadProjectPath, turnLimit, before) => {
                const page = await this.rt.history.loadHandoffPage(provider, threadId, loadProjectPath, turnLimit, before)
                if (!input.forkExcludeLatestTurn || before !== undefined) return page
                const lastUser = page.messages.findLastIndex((message) => message.role === 'user' && !message.parentToolUseId)
                return lastUser >= 0 ? { ...page, messages: page.messages.slice(0, lastUser) } : page
              },
            loadFirstTurn: (threadId, loadProjectPath) => this.rt.history.loadHandoffFirstTurn(provider, threadId, loadProjectPath),
          })
          const seedSystemAppend = composeHandoffSeed({ fromProvider: provider, ...handoff })
          annotate({ seedChars: seedSystemAppend.length })
          return {
            fromProvider: provider,
            fromSessionId: sourceThreadId,
            seedSystemAppend,
          }
        },
      )
    }

    const agentSessionId = pendingHandoff
      ? null
      : resumeAgentSessionId ?? (input.forked ? input.agentSessionId : null)

    const effectiveInput: SessionRunInput = {
      ...input,
      provider,
      workingDirectory: effectiveCwd,
      projectPath: resolvedProjectPath,
      gitContext: effectiveGitCtx,
      agentSessionId,
      forked: pendingHandoff ? false : input.forked,
    }
    if (handoffPayload) effectiveInput.handoff = handoffPayload

    const isForkingSession = !!effectiveInput.forked && !!effectiveInput.agentSessionId
    const dispatchAgentSessionId = isForkingSession ? null : effectiveInput.agentSessionId
    const resumesThread = !!dispatchAgentSessionId
    turn.signal.throwIfAborted()
    if (dispatchAgentSessionId) this.rt.agentSessionToSession.set(dispatchAgentSessionId, sessionId)

    this.rt.activeSessions.set(sessionId, {
      sessionId,
      agentSessionId: dispatchAgentSessionId,
      backendId: backend.id,
      status: existingSession?.status ?? 'idle',
      pendingInputEvents: [],
      runInput: effectiveInput,
      gitContext: effectiveGitCtx ?? undefined,
      lastActivityAt: Date.now(),
    })
    if (resumesThread) turn.markRunning()
    this.rt.statuses.refresh(sessionId, true)
    this.rt.publish(sessionId, { type: 'provider_startup', startup: { provider, phase: 'starting' } })
    this.rt.statuses.notifyActiveWork()
    const followsEndedPullRequest = isPullRequestMergeWake(options)
    await recordSessionPrompt(sessionId, request.actor ? ownerKeyOf(request.actor) : null, { followsEndedPullRequest })
    void admitTurnAtHome(sessionId, followsEndedPullRequest)

    if (pendingHandoff && !options.issueId) {
      const existingTask = await dispatchStep('task_lookup', {
        fn: 'workingTaskOfSession',
        file: 'run-launcher.ts',
      }, async (annotate) => {
        const found = (await workingTaskOfSession(ANY_ORGANIZATION, sessionId))?.issueId ?? null
        annotate({ taskId: found ?? '' })
        return found
      })
      if (existingTask) options.issueId = existingTask
    }
    const boundTaskId = options.taskSnapshot ? undefined : options.issueId
    if (boundTaskId) {
      await dispatchStep('task_prepare', {
        projectKey: resolvedProjectPath ?? '',
        branch: effectiveGitCtx?.branch ?? '',
        taskId: boundTaskId,
        fn: 'sessionTaskPreparer',
        file: 'run-launcher.ts',
      }, async (annotate) => {
        const prepared = await this.rt.sessionTaskPreparer(request.actor ?? HOST_ACTOR, LOCAL_ORGANIZATION_ID, {
          existingAgentSessionId: isForkingSession
            ? null
            : effectiveInput.agentSessionId ?? pendingHandoff?.fromSessionId ?? null,
          issueId: boundTaskId,
        })
        annotate({ bound: !!prepared })
        return prepared
      })
    }
    if (options.issueId) {
      const context = await dispatchStep('task_context', {
        taskId: options.issueId,
        fn: 'taskSystemContext',
        file: 'run-launcher.ts',
      }, async (annotate) => {
        const composed = await taskSystemContext(request.actor ?? HOST_ACTOR, options.issueId!, options.taskSnapshot ?? null, sessionId)
        annotate({ contextChars: composed.length })
        return composed
      })
      options.systemPrompt = [options.systemPrompt, context].filter(Boolean).join('\n\n')
    } else {
      clearForeignTaskSnapshot(sessionId)
    }
    const isServiceTurn = this.rt.serviceTurns.isServiceTurn(request)
    if (request.exchangeIds?.length && !isServiceTurn) {
      options.systemPrompt = [options.systemPrompt, ANSWERING_ANOTHER_SESSION].filter(Boolean).join('\n\n')
    }
    const standing = options.via === 'session-report' ? null : this.rt.orchestration?.standingOf(sessionId)
    if (standing) options.systemPrompt = [options.systemPrompt, standing].filter(Boolean).join('\n\n')
    const serviceInstructions = provider === 'antigravity' ? null : this.rt.serviceTurns.instructionsOf(request)
    if (serviceInstructions) options.systemPrompt = [options.systemPrompt, serviceInstructions].filter(Boolean).join('\n\n')

    this.rt.publish(sessionId, this.userMessageEvent(options, undefined, request.actor))
    void this.recordSender(sessionId, options, request.actor)

    let handle: RunHandle
    const activeRun: SessionRunRequest = { ...request, input: effectiveInput }
    try {
      this.rt.activeRunRequests.set(sessionId, activeRun)
      const resources = this.rt.runResources.ofTurn(request)
      const environmentNames = Object.keys(resources?.environment ?? {})
      const userInstructions = buildSystemPrompt({
        extraInstructions: effectiveInput.extraInstructions,
        modelInstructions: effectiveInput.modelInstructions,
      })
      const pathNote = synced?.pathNote
      const keptFolderNote = effectiveCwd && effectiveCwd !== '~' && this.rt.keptFolders
        ? await this.rt.keptFolders.turnStarted(effectiveCwd, request.actor ?? HOST_ACTOR).catch(() => null)
        : null
      const systemPrompt = [
        userInstructions,
        options.systemPrompt,
        environmentNames.length > 0 ? runEnvironmentText(environmentNames) : null,
        handoffPayload?.seedSystemAppend,
        pathNote ? portableSessionPathNote(pathNote.from, pathNote.to) : null,
        keptFolderNote,
        this.rt.appModelContexts.systemSection(sessionId),
      ].filter(Boolean).join('\n\n')
      this.rt.sessionEmitter.recordSystemPrompt(request.sessionId, systemPrompt)
      const turnStartedAt = Date.now()
      const actor = request.actor ?? HOST_ACTOR
      const [
        promptImages,
        promptFiles,
        seat,
        organizationId,
        providerPrompt,
        projectAndIntegrations,
      ] = await Promise.all([
        resolvePromptImages(options),
        resolvePromptFiles(options),
        this.rt.seatForTurn(request.actor, provider, request.exchangeIds),
        organizationOfSession(sessionId),
        inlineSessionGuidePrompt(options.prompt, sessionId, effectiveCwd),
        this.rt.sessionFolders.projectIdOf(sessionId).then(async (runProjectId) => {
          const [runProject, toolbox] = await Promise.all([
            runProjectId ? projectsFor(actor).get(runProjectId).catch(() => null) : Promise.resolve(null),
            integrationToolbox(actor, effectiveCwd, runProjectId, sessionId, skillRequest(options), turn.signal, isServiceTurn ? 'project' : 'all'),
          ])
          return { runProject, toolbox }
        }),
      ])
      const { runProject, toolbox: { tools: connectedTools, toolChanges, instructions: integrationInstructions, cliSkip } } = projectAndIntegrations
      const runTools = resources?.tools ?? []
      const solusTools = isServiceTurn ? serviceRunTools(request.tools) : request.tools
      const agentPrompt = await withOfficeText(await withNotebookJsonOutputs(withSkillInstructions(providerPrompt, projectAndIntegrations.toolbox.skill), promptFiles), promptFiles)
      const appTools = isServiceTurn ? [] : await appOperationAgentTools(actor, new Set([...solusTools, ...runTools, ...connectedTools].map((tool) => tool.name)))
      const otherToolNames = new Set([...solusTools, ...runTools, ...appTools].map((tool) => tool.name))
      const toolsWith = (connected: AgentTool[]) => credentialScopedAgentTools([
        ...solusTools,
        ...runTools,
        ...connected.filter((tool) => !otherToolNames.has(tool.name)),
        ...appTools,
      ], request.actor)
      if (this.rt.isShuttingDown) throw new Error('Interrupted')
      turn.signal.throwIfAborted()
      releaseLaunch()
      const savedRestart = this.rt.restarts.restartRuns?.get(sessionId)
      if (savedRestart && savedRestart.runId === request.runId) {
        this.rt.restarts.restartRuns?.save({ ...savedRestart, input: effectiveInput, state: 'running', options: undefined })
      }
      const launchedSession = this.rt.activeSessions.get(sessionId)
      this.rt.serviceTurns.launched(request)
      this.rt.runResources.launched(request)
      const agentRun = dispatchStepSync('agent_launch', {
        provider,
        model: effectiveInput.model ?? '',
        cwd: effectiveCwd ?? '',
        reasoningEffort: effectiveInput.reasoningEffort ?? '',
        permissionMode: effectiveInput.permissionMode ?? '',
        additionalDirectories: providerDirectories.join(', '),
        systemPromptChars: systemPrompt.length,
        isResume: !!effectiveInput.agentSessionId,
        isFork: !!effectiveInput.forked,
        fastMode: !!effectiveInput.fastMode,
        imageAttachmentCount: promptImages?.length ?? 0,
        fn: 'runAgent',
        file: 'run-launcher.ts',
      }, () => this.rt.runAgent({
        organizationId,
        provider,
        prompt: agentPrompt,
        cwd: effectiveCwd,
        projectRoot: resolvedProjectPath,
        approvalProject: provider === 'codex' && runProject && !runProject.deletedAt && isHostAdmin(actor.principal)
          ? { id: runProject.id, name: runProject.name, tools: new Set(request.tools.map((tool) => tool.name)) }
          : undefined,
        tools: toolsWith(connectedTools),
        toolChanges: toolChanges && { watch: (changed) => toolChanges.watch((connected) => changed(toolsWith(connected))) },
        model: effectiveInput.model,
        reasoningEffort: effectiveInput.reasoningEffort,
        permissionMode: effectiveInput.permissionMode,
        persistence: 'session',
        service: SPAN_SERVICES.sessions,
        conversation: isPortableFork ? { kind: 'start' } : providerConversationFor(effectiveInput),
        additionalDirectories: providerDirectories,
        project: this.rt.sessionFolders.promptFolders(sessionId),
        projectInstructions: runProject ? projectSetupOf(runProject)?.instructions : undefined,
        imageAttachments: promptImages,
        fileAttachments: promptFiles,
        contextWindow: effectiveInput.contextWindow,
        fastMode: effectiveInput.fastMode,
        systemPrompt,
        integrationInstructions,
        delegationInstructions: effectiveInput.executionPreferences?.delegationInstructions,
        hasDefaultWorkerModel: !!effectiveInput.executionPreferences?.workerModel,
        cliSkip,
        maxTurns: options.maxTurns,
        maxBudgetUsd: options.maxBudgetUsd,
        seat: seat ?? undefined,
        environment: resources?.environment,
        outputSchema: resources?.outputSchema,
      }, {
        sessionId,
        personKey: ownerKeyOf(actor) ?? undefined,
        turnTraceId: turnTraceId || undefined,
        reportStartupPhase: (phase) => {
          if (turn.signal.aborted || !launchedSession || this.rt.activeSessions.get(sessionId) !== launchedSession
            || (launchedSession.status !== 'connecting' && launchedSession.status !== 'running')) return
          this.rt.publish(sessionId, { type: 'provider_startup', startup: { provider, phase } })
        },
      }))
      handle = agentRun.handle
      this.stopsWithTurn(turn, sessionId, backend, handle)
      const memberLaunch = seat?.launch?.user ? seat.launch : null
      if (memberLaunch) {
        const share = () => shareTurnTranscripts(memberLaunch, turnStartedAt)
        void handle.runPromise.then(share, share)
      }
      const launchedRestart = this.rt.restarts.restartRuns?.get(sessionId)
      if (launchedRestart && launchedRestart.runId === request.runId && handle.agentSessionId) {
        this.rt.restarts.restartRuns?.save({ ...launchedRestart, input: { ...launchedRestart.input, agentSessionId: handle.agentSessionId }, state: 'running' })
      }
    } catch (err) {
      this.rt.activeRunRequests.delete(sessionId)
      turn.failure = failureOfRunError(err instanceof Error ? err : new Error(String(err)))
      if (!turn.signal.aborted) this.rt.statuses.endTurn(sessionId, 'failed', turn)
      this.rt.activeSessions.delete(sessionId)
      if (err instanceof SeatRequiredError && request.servedQueueId) {
        const enriched = backend.getEnrichedError(dispatchAgentSessionId ?? null, null)
        enriched.message = err.message
        this.rt.emitError(sessionId, enriched)
      }
      throw err
    }

    return { handle, run: activeRun }
  }
}

function hasSameAgentSettings(input: SessionRunInput, active: SessionRunInput | undefined): boolean {
  return !!active && input.model === active.model && input.reasoningEffort === active.reasoningEffort && input.permissionMode === active.permissionMode
}

async function admitTurnAtHome(sessionId: string, followsEndedPullRequest: boolean): Promise<void> {
  const home = await sessionListContext(sessionId, INTERNAL_PRINCIPAL).catch(() => null)
  if (!home?.remote) return
  await home.operations.admitSessionTurn(home.context, sessionId, followsEndedPullRequest ? { wake: 'pull-request-ended' } : {}).catch((error) => {
    log.warn('session_turn_admission_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
  })
}

function isSameRealPath(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b)
  } catch {
    return a === b
  }
}
