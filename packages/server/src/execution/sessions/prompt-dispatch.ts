import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import { MANAGED_SESSION_SETTING_KEYS } from '@solus/contracts/policy'
import { organizationOfSession } from '../../data/sessions/session-records'
import { childPermissionMode, rootPermissionMode } from './child-permissions'
import { createLogger } from '../../logger'
import type { AgentTool } from '../agents/tools/agent-tool'
import { solusToolbox } from '../agents/tools/solus-toolbox'
import { updateAutomationAgentTool } from '../agents/tools/automation-tools'
import { instructionsFor, unattendedModelInputFor, runInputFromContext } from '../agents/run-input'
import { actingPreferences } from '../person-settings'
import { sessionExecutionPreferences } from '../../data/sessions/session-states'
import type { ExecutionPreferences } from '@solus/contracts/settings'
import { sessionSettings } from './session-settings'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { responseForkStart } from './session-forks'
import { type CreateSessionOrder, type ModelChoice } from '../orchestration/session-orchestrator'
import { agentPromptOptions } from './agent-text'
import type { AgentId, GitCheckout, IpcContext, PromptOptions, PromptDelivery, PromptSender, PromptDispatchResult, ServiceStarter, SessionRunInput, SessionStarter, SessionStarterFromHost, ReasoningEffort } from '@solus/contracts/types'
import { defaultContextWindowFor } from '@solus/contracts/types'
import { HOST_ACTOR, insightsAccountOf, ownerKeyOf, type Actor } from '../../admission/actor'
import { toolCallActor } from '../../admission/workspace-tool-authority'
import { hostUserKey } from '../../host/host-user'
import { userKey } from '@solus/contracts/user'
import { admitTurnOrganization, type TurnAdmissionContext, type TurnOrganizationDeps } from './turn-organization'
import { TurnRefusedError } from './turn-refusal'
import { memberUsers, WorkspacePreparingError } from '../../host/member-users'
import type { SessionRuntime, SessionRunRequest, SessionRunLifecycle, DispatchTarget } from '../session-runtime'
import { attachablePromptPaths } from './prompt-paths'

const log = createLogger('SessionRuntime', 'prompt-dispatch.ts')

function selectAgentTools(...groups: Array<Record<string, AgentTool>>): AgentTool[] {
  return groups.flatMap((group) => Object.values(group))
}

export interface CreateSessionRequest extends Omit<CreateSessionOrder, 'modelId'> {
  modelId: string | null
  executionPreferences?: ExecutionPreferences
  startedBy?: SessionStarterFromHost | ServiceStarter
  organizationId?: string
  sender?: PromptSender
  worktreeRepositories?: string[]
  worktreeStarts?: SessionRunRequest['worktreeStarts']
}

function personStarter(actor: Actor | undefined): SessionStarter {
  return { kind: 'person', personKey: (actor && ownerKeyOf(actor)) ?? hostUserKey() }
}

function repositoryRunOf(ctx: IpcContext, deviceId: string | undefined): Pick<SessionRunRequest, 'repository' | 'projectCopy' | 'deviceId'> {
  const { repository, projectMemberFolders: members } = ctx.session
  return {
    deviceId,
    ...(repository && { repository: deviceId ? { repository, deviceId } : { repository } }),
    ...(members?.length && { projectCopy: deviceId ? { members, deviceId } : { members } }),
  }
}

function buildCreatedSessionPromptOptions(request: CreateSessionRequest): PromptOptions {
  const options = agentPromptOptions(request.prompt, request.sender)
  if (request.imageAttachmentRefs?.length) options.imageAttachmentRefs = request.imageAttachmentRefs
  return options
}

export function isWrittenByAPerson(options: Pick<PromptOptions, 'sender' | 'via'>): boolean {
  return !options.sender && !options.via
}

export class PromptDispatch {
  refusedHead: ((sessionId: string) => string | null) | null = null

  assertSessionCurrent(sessionId: string, options?: Pick<PromptOptions, 'knownHead' | 'receivedTransferId'>): void {
    if (options && this.rt.sessionSync?.isBehind(sessionId, options)) return
    if (this.refusedHead?.(sessionId)) {
      throw new TurnRefusedError('SESSION_DIVERGED', 'This host has a different session history. Fork the local session to keep its turns.')
    }
  }
  acceptedClientPromptIds = new Set<string>()

  admission: TurnOrganizationDeps | null = null

  constructor(private readonly rt: SessionRuntime) {}

  private async attachNamedFolders(sessionId: string, input: SessionRunInput, options: PromptOptions, actor: Actor | undefined): Promise<void> {
    if (!isWrittenByAPerson(options)) return
    if (input.permissionMode !== 'full-access' && input.permissionMode !== 'auto') return
    for (const path of await attachablePromptPaths(options.prompt)) {
      try {
        const outcome = await this.rt.sessionFolders.requestAttach(sessionId, path, 'attached', actor ?? HOST_ACTOR, {
          mode: input.permissionMode,
          workingDirectory: input.workingDirectory,
        })
        if (outcome.kind === 'attached') log.info('prompt_folder_attached', { sessionId, path: outcome.folder })
      } catch (error) {
        log.warn('prompt_folder_attach_failed', { sessionId, path, error: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  async admitTurn(ctx: TurnAdmissionContext, actor: Actor, options?: Pick<PromptOptions, 'knownHead' | 'receivedTransferId'>): Promise<void> {
    this.assertSessionCurrent(ctx.session.sessionId, options)
    if (!this.admission) return
    const isContinued = !!options && this.rt.sessionSync?.isBehind(ctx.session.sessionId, options) === true
    const organizationId = await admitTurnOrganization({ ...ctx, isContinued }, actor, this.admission)
    const account = insightsAccountOf(actor)
    log.info('turn_admitted', { sessionId: ctx.session.sessionId, organizationId, accountUserId: account ? userKey(account.id) : null, principal: actor.principal.kind })
  }

  async submitPrompt(
    ctx: IpcContext,
    options: PromptOptions,
    origin?: { clientId?: string; deviceId?: string; actor?: Actor; forkPointId?: string },
  ): Promise<PromptDispatchResult> {
    this.rt.assertNewWorkAllowed()
    const principal = origin?.actor?.principal
    if (principal?.kind === 'org-member' && memberUsers() && !memberUsers()?.userOf(principal.userId)) {
      throw new TurnRefusedError('WORKSPACE_PREPARING', new WorkspacePreparingError().message)
    }
    const proposedSessionId = ctx.session.sessionId
    if (!proposedSessionId) {
      throw new Error('No sessionId provided — rejecting to prevent misrouting')
    }
    this.assertSessionCurrent(proposedSessionId, options)
    const provider = ctx.session.provider ?? resolveSessionLineageById(proposedSessionId)?.active.provider
    if (provider) {
      await this.rt.seatForTurn(origin?.actor, provider)
    }
    if (options.clientPromptId) {
      const dedupeKey = `${proposedSessionId}:${options.clientPromptId}`
      if (this.acceptedClientPromptIds.has(dedupeKey) || this.rt.scheduler.requestQueue.hasPrompt(proposedSessionId, options.clientPromptId)) {
        log.info('prompt_deduplicated', { sessionId: proposedSessionId, clientPromptId: options.clientPromptId })
        return { disposition: 'duplicate' }
      }
      this.acceptedClientPromptIds.add(dedupeKey)
      if (this.acceptedClientPromptIds.size > 512) {
        const oldest = this.acceptedClientPromptIds.values().next().value
        if (oldest !== undefined) this.acceptedClientPromptIds.delete(oldest)
      }
    }
    const input = runInputFromContext(ctx, actingPreferences(ctx.session.organizationId))
    if (origin?.forkPointId) input.forkPointId = origin.forkPointId
    const currentLineage = resolveSessionLineageById(proposedSessionId)?.active
    if (!input.forked && !input.agentSessionId && currentLineage?.providerSessionId) {
      input.agentSessionId = currentLineage.providerSessionId
    }
    if (!input.forked && !ctx.session.provider && currentLineage) input.provider = currentLineage.provider
    const agentSessionId = this.rt.activeSessions.get(proposedSessionId)?.agentSessionId ?? input.agentSessionId
    const sessionId = (!input.forked && agentSessionId ? this.rt.sessionOfThread(agentSessionId) : undefined)
      ?? proposedSessionId
    if (agentSessionId && !input.forked) this.rt.agentSessionToSession.set(agentSessionId, sessionId)
    const target: DispatchTarget = !input.forked && agentSessionId
      ? { kind: 'session', sessionId }
      : { kind: 'new-session' }
    let lifecycle: SessionRunLifecycle
    try {
      await this.attachNamedFolders(sessionId, input, options, origin?.actor)
      if (isWrittenByAPerson(options) && options.delivery !== 'queue') await this.rt.inputRequests.declineForMessage(sessionId, origin?.actor ?? HOST_ACTOR)
      lifecycle = await this.rt.runTurn({
        input,
        target,
        sessionId,
        sourceClientId: origin?.clientId,
        writtenByPerson: isWrittenByAPerson(options),
        actor: origin?.actor,
        startedBy: target.kind === 'new-session' ? personStarter(origin?.actor) : undefined,
        ...repositoryRunOf(ctx, origin?.deviceId),
        options: {
          ...options,
          promptSource: ctx.session.origin === 'dispatch' ? 'dispatch' : 'typed',
        },
        tools: selectAgentTools(
          solusToolbox.works,
          solusToolbox.artifact,
          solusToolbox.apps,
          solusToolbox.automations,
          solusToolbox.webhooks,
          solusToolbox.connections,
          solusToolbox.hosts,
          solusToolbox.organization,
          solusToolbox.sharing,
          solusToolbox.insights,
          solusToolbox.browser,
          solusToolbox.devices,
          solusToolbox.sessions,
          solusToolbox.projects,
          solusToolbox.tasks,
          solusToolbox.config,
        ),
      }, origin?.deviceId)
      await lifecycle.agentSessionId
    } catch (error) {
      if (options.clientPromptId && !this.rt.scheduler.requestQueue.hasPrompt(sessionId, options.clientPromptId)) {
        this.acceptedClientPromptIds.delete(`${proposedSessionId}:${options.clientPromptId}`)
      }
      throw error
    }
    const dispatch: PromptDispatchResult = {
      disposition: lifecycle.disposition,
    }
    if (lifecycle.queueId) dispatch.queueId = lifecycle.queueId
    return dispatch
  }

  async unattendedRunInput(sessionId: string): Promise<{ input: SessionRunInput }> {
    const handoff = resolveSessionLineageById(sessionId)
    const agentSessionId = handoff?.active.providerSessionId ?? sessionId
    const resident = this.rt.activeSessions.get(sessionId)
    if (resident?.runInput) return { input: { ...resident.runInput, agentSessionId, forked: false } }
    const preferences = sessionSettings(sessionId)?.preferences ?? await sessionExecutionPreferences(sessionId)
    const meta = await this.rt.history.sessionInfoOrRecord(sessionId)
    if (!meta) throw new Error(`Session ${sessionId} not found`)
    if (!meta.model || !meta.reasoningEffort) {
      throw new Error(`Session ${sessionId} has no persisted starting model configuration`)
    }
    const provider = handoff?.active.provider ?? meta.provider
    const cwd = handoff?.active.cwd ?? meta.cwd
    return {
      input: {
        provider,
        agentSessionId,
        forked: false,
        workingDirectory: cwd,
        projectPath: cwd,
        gitContext: null,
        worktreeBaseBranch: null,
        contextWindow: defaultContextWindowFor(provider, meta.model),
        model: meta.model,
        preferredModel: meta.model,
        reasoningEffort: meta.reasoningEffort,
        fastMode: false,
        permissionMode: this.rt.sessionPermissionModes.get(sessionId) ?? hostPolicies().forWork(await organizationOfSession(sessionId)).clampMode('supervised'),
        rateLimitBehavior: 'queue',
        ...instructionsFor(preferences, meta.model),
        executionPreferences: preferences,
      },
    }
  }

  async promptSession(
    sessionId: string,
    prompt: string,
    delivery: PromptDelivery | 'auto' = 'queue',
    origin?: Pick<PromptOptions, 'via' | 'sender' | 'linkedSender' | 'imageAttachmentRefs' | 'clientPromptId'> & {
      permissionMode?: SessionRunInput['permissionMode']
      actor?: Actor
      exchangeIds?: string[]
      reportExchangeIds?: string[]
      model?: ModelChoice
      beforeStart?: SessionRunRequest['beforeStart']
    },
  ): Promise<Pick<SessionRunLifecycle, 'disposition' | 'queueId' | 'rateLimitHold'>> {
    this.assertSessionCurrent(sessionId)
    const { permissionMode, actor: originActor, exchangeIds, reportExchangeIds, model, beforeStart, ...promptOrigin } = origin ?? {}
    const actor = originActor ?? this.rt.actorOfSession(sessionId)
    const { input } = await this.unattendedRunInput(sessionId)
    if (permissionMode) input.permissionMode = permissionMode
    const forkStart = await responseForkStart(this.rt, sessionId, { actor: actor ?? HOST_ACTOR, reads: { sessionInfo: (id) => this.rt.history.getSessionInfo(id) } }, model?.provider)
    if (forkStart) {
      Object.assign(input, { provider: forkStart.provider, agentSessionId: forkStart.sourceThreadId, forked: true, forkExcludeLatestTurn: false, forkPointId: forkStart.pointId })
    }
    if (model) {
      enforce(hostPolicies().forWork(await organizationOfSession(sessionId)).selectionDenial(model.provider, model.modelId))
      Object.assign(input, unattendedModelInputFor(model.provider, model.modelId, input.executionPreferences), {
        provider: model.provider, reasoningEffort: model.reasoningEffort, fastMode: false,
      })
    }
    if ((input.provider === 'claude-code' || input.provider === 'antigravity') && promptOrigin.via === 'session-report' && reportExchangeIds?.length) {
      delivery = 'steer'
    }
    await this.rt.seatForTurn(actor, input.provider, exchangeIds)
    const lifecycle = await this.rt.runTurn({
      input,
      target: forkStart ? { kind: 'new-session' } : { kind: 'session', sessionId },
      sessionId,
      actor,
      exchangeIds,
      reportExchangeIds,
      beforeStart,
      tools: selectAgentTools(
        solusToolbox.works,
        solusToolbox.artifact,
        solusToolbox.apps,
        solusToolbox.automations,
        solusToolbox.webhooks,
        solusToolbox.connections,
        solusToolbox.hosts,
        solusToolbox.organization,
        solusToolbox.sharing,
        solusToolbox.insights,
        solusToolbox.browser,
        solusToolbox.devices,
        solusToolbox.sessions,
        solusToolbox.projects,
        solusToolbox.tasks,
        solusToolbox.config,
      ),
      automaticDelivery: delivery === 'auto',
      options: { ...agentPromptOptions(prompt, promptOrigin.sender), delivery: delivery === 'auto' ? 'queue' : delivery, ...promptOrigin },
    })
    return { disposition: lifecycle.disposition, queueId: lifecycle.queueId, rateLimitHold: lifecycle.rateLimitHold }
  }

  private async admitNewSession(req: CreateSessionRequest, sessionId: string, actor: Actor | undefined): Promise<void> {
    const parentId = req.sourceSessionId ?? req.delegation?.parentSessionId
    const organizationId = req.organizationId ?? (parentId ? await this.rt.turnOrganization(parentId) : undefined)
    const ctx: TurnAdmissionContext = { session: { sessionId, agentSessionId: null, workingDirectory: req.cwd, organizationId, provider: req.provider } }
    if (parentId) ctx.parentSessionId = parentId
    await this.admitTurn(ctx, actor ?? HOST_ACTOR)
  }

  async createSession(req: CreateSessionRequest, actor?: Actor): Promise<{ sessionId: string; agentSessionId: string }> {
    const parentId = req.sourceSessionId ?? req.delegation?.parentSessionId
    const runActor = actor ?? (parentId ? this.rt.actorOfSession(parentId) : toolCallActor())
    const sessionId = req.sessionId ?? crypto.randomUUID()
    await this.admitNewSession(req, sessionId, runActor)
    await this.rt.seatForTurn(runActor, req.provider, req.exchangeIds)
    const parentMode = parentId ? this.rt.activeSessions.get(parentId)?.runInput?.permissionMode ?? this.rt.sessionPermissionModes.get(parentId) : undefined
    if (parentId && !parentMode) throw new Error('The parent permission policy is unavailable. Start the child from an active parent turn.')
    const preferences = req.executionPreferences ?? sessionSettings(parentId)?.preferences ?? (parentId ? await sessionExecutionPreferences(parentId) : undefined)
    const permissionMode = parentMode
      ? childPermissionMode(parentMode, req.permissionMode)
      : rootPermissionMode(hostPolicies().forWork(await organizationOfSession(sessionId)), req.permissionMode, preferences)
    const model = req.modelId ?? ''
    const input: SessionRunInput = {
      provider: req.provider,
      agentSessionId: null,
      forked: false,
      workingDirectory: req.cwd,
      projectPath: req.cwd,
      projectId: req.projectId,
      gitContext: null,
      worktreeBaseBranch: req.worktreeBaseBranch ?? null,
      worktreeSiblingBaseBranch: req.worktreeSiblingBaseBranch,
      worktreeRepositories: req.worktreeRepositories,
      contextWindow: req.contextWindow,
      model,
      preferredModel: req.modelId,
      reasoningEffort: req.reasoningEffort,
      fastMode: false,
      permissionMode,
      rateLimitBehavior: 'queue',
      ...instructionsFor(preferences, model),
      executionPreferences: preferences,
    }
    const delegation = req.delegation
      ? {
          parentSessionId: req.delegation.parentSessionId,
          messageId: req.delegation.messageId,
          createdAt: req.delegation.createdAt,
        }
      : undefined
    const lifecycle = await this.rt.runTurn({
      input,
      target: { kind: 'new-session' },
      sessionId,
      actor: runActor,
      exchangeIds: req.exchangeIds,
      delegation,
      place: req.place,
      title: req.title,
      worktreeStarts: req.worktreeStarts,
      startedBy: req.startedBy ?? (parentId ? { kind: 'session', sessionId: parentId } : personStarter(runActor)),
      tools: selectAgentTools(
        solusToolbox.works,
        solusToolbox.artifact,
        solusToolbox.apps,
        solusToolbox.automations,
        solusToolbox.webhooks,
        solusToolbox.connections,
        solusToolbox.hosts,
        solusToolbox.organization,
        solusToolbox.sharing,
        solusToolbox.insights,
        solusToolbox.browser,
        solusToolbox.devices,
        solusToolbox.sessions,
        solusToolbox.projects,
        solusToolbox.tasks,
        solusToolbox.config,
      ),
      options: buildCreatedSessionPromptOptions(req),
    })
    const started = await lifecycle.agentSessionId
    return { sessionId, agentSessionId: started.agentSessionId }
  }

  unattendedTools(automation: boolean): AgentTool[] {
    return selectAgentTools(
      solusToolbox.works,
      solusToolbox.artifact,
      solusToolbox.apps,
      solusToolbox.connections,
      solusToolbox.hosts,
      solusToolbox.organization,
      solusToolbox.sharing,
      solusToolbox.insights,
      solusToolbox.browser,
      solusToolbox.devices,
      solusToolbox.sessions,
      solusToolbox.projects,
      solusToolbox.tasks,
      solusToolbox.config,
      automation ? { read: solusToolbox.automations.read, update: updateAutomationAgentTool } : {},
    )
  }

  async startUnattendedSession(req: {
    prompt: string
    organizationId: string
    startedBy: Extract<SessionStarter, { kind: 'automation' | 'webhook' }>
    automationName?: string
    provider: AgentId
    modelId: string | null
    reasoningEffort: ReasoningEffort
    fastMode?: boolean
    cwd: string
    gitContext?: GitCheckout | null
    abortSignal?: AbortSignal
    executionPreferences?: ExecutionPreferences
    actor: Actor
  }): Promise<{ sessionId: string; done: Promise<{ output?: string }> }> {
    await this.rt.seatForTurn(req.actor, req.provider)
    const lockedPreferences = req.executionPreferences && hostPolicies().forWork(req.organizationId).withLocks(req.executionPreferences, MANAGED_SESSION_SETTING_KEYS)
    const input: SessionRunInput = {
      provider: req.provider,
      agentSessionId: null,
      forked: false,
      workingDirectory: req.cwd,
      projectPath: req.cwd,
      gitContext: req.gitContext ?? null,
      worktreeBaseBranch: null,
      reasoningEffort: req.reasoningEffort,
      fastMode: req.provider === 'codex' && req.fastMode === true,
      permissionMode: hostPolicies().forWork(req.organizationId).clampMode('full-access'),
      rateLimitBehavior: 'queue',
      ...unattendedModelInputFor(req.provider, req.modelId, lockedPreferences),
      executionPreferences: lockedPreferences,
    }
    const sessionId = crypto.randomUUID()
    const lifecycle = await this.rt.runTurn({
      input,
      target: { kind: 'new-session' },
      sessionId,
      actor: req.actor,
      startedBy: req.startedBy,
      title: req.automationName,
      tools: this.unattendedTools(req.startedBy.kind === 'automation'),
      options: req.startedBy.kind === 'automation'
        ? { prompt: req.prompt, promptSource: 'automation', displayPrompt: req.prompt, via: 'automation', sender: { kind: 'automation', automationId: req.startedBy.automationId, name: req.automationName } }
        : { prompt: req.prompt, promptSource: 'automation', displayPrompt: req.prompt },
    })
    const cancel = () => lifecycle.cancel()
    if (req.abortSignal) {
      if (req.abortSignal.aborted) cancel()
      else req.abortSignal.addEventListener('abort', cancel, { once: true })
    }
    const trackedDone = lifecycle.done.finally(() => req.abortSignal?.removeEventListener('abort', cancel))
    void trackedDone.catch(() => {})
    try {
      const { agentSessionId } = await lifecycle.agentSessionId
      const done = trackedDone.then(async (result) => {
        if (result.output) return result
        const { messages } = await this.rt.history.loadSessionPage({
          provider: req.provider,
          sessionId: agentSessionId,
          projectPath: req.gitContext?.worktreePath ?? req.cwd,
          turnLimit: 1,
        }).catch(() => ({ messages: [] }))
        const output = messages
          .filter((message) => message.role === 'assistant' && !message.parentToolUseId && message.content)
          .map((message) => message.content)
          .join('\n\n')
        return output ? { output } : {}
      })
      return { sessionId, done }
    } catch (err) {
      await trackedDone.catch(() => {})
      throw err
    }
  }

  async retry(ctx: IpcContext, options: PromptOptions, clientId: string | undefined, actor: Actor, deviceId?: string, forkPointId?: string): Promise<void> {
    const sessionId = this.rt.sessionIdForCtx(ctx)
    if (!sessionId) throw new Error('No session to retry')
    options = this.rt.launcher.failedSetupPrompts.get(sessionId) ?? this.rt.launcher.promptsAwaitingFolder.get(sessionId)?.options ?? options
    const session = this.rt.activeSessions.get(sessionId)
    const sourceClientId = clientId
    options = {
      ...options,
      promptSource: ctx.session.origin === 'dispatch' ? 'dispatch' : 'typed',
    }

    let request: SessionRunRequest
    const input = runInputFromContext(ctx, actingPreferences(ctx.session.organizationId))
    if (forkPointId) input.forkPointId = forkPointId
    const tools = selectAgentTools(
      solusToolbox.works,
      solusToolbox.artifact,
      solusToolbox.apps,
      solusToolbox.automations,
      solusToolbox.webhooks,
      solusToolbox.connections,
      solusToolbox.hosts,
      solusToolbox.organization,
      solusToolbox.sharing,
      solusToolbox.insights,
      solusToolbox.browser,
      solusToolbox.devices,
      solusToolbox.sessions,
      solusToolbox.projects,
      solusToolbox.tasks,
      solusToolbox.config,
    )
    if (session?.status === 'dead' && !forkPointId) {
      session.agentSessionId = null
      this.rt.statuses.clearTurn(sessionId)
      request = {
        input: { ...input, agentSessionId: null },
        target: { kind: 'new-session' },
        sessionId,
        sourceClientId,
        options,
        tools,
        actor,
        startedBy: personStarter(actor),
        ...repositoryRunOf(ctx, deviceId),
      }
    } else {
      const agentSessionId = session?.agentSessionId ?? ctx.session.agentSessionId
      request = !input.forked && agentSessionId
        ? { input, target: { kind: 'session', sessionId }, sessionId, sourceClientId, options, tools, actor }
        : { input, target: { kind: 'new-session' }, sessionId, sourceClientId, options, tools, actor, startedBy: personStarter(actor), ...repositoryRunOf(ctx, deviceId) }
    }

    request.deviceId = deviceId
    const lifecycle = await this.rt.runTurn(request)
    await lifecycle.agentSessionId
  }
}
