import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import { MANAGED_SESSION_SETTING_KEYS } from '@solus/contracts/policy'
import { organizationOfSession } from '../../data/sessions/session-records'
import { childPermissionMode, rootPermissionMode } from './child-permissions'
import { AUTO_MODEL_ID } from '@solus/contracts/model-routing'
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
import type { AgentId, GitCheckout, IpcContext, PromptOptions, PromptDelivery, PromptSender, PromptDispatchResult, SessionRunInput, SessionStarter, SessionStarterFromHost, ReasoningEffort } from '@solus/contracts/types'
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

/** A run's Solus tools. Its MCP servers' tools join at launch, listed for the run's person (`run-launcher.ts`). */
function selectAgentTools(...groups: Array<Record<string, AgentTool>>): AgentTool[] {
  return groups.flatMap((group) => Object.values(group))
}

export interface CreateSessionRequest extends Omit<CreateSessionOrder, 'modelId'> {
  /** Null for a headless session a client starts on the provider's default. */
  modelId: string | null
  /** The requester's preferences; a child session takes its parent's when absent. */
  executionPreferences?: ExecutionPreferences
  /** The agent session on another host that starts this one. */
  startedBy?: SessionStarterFromHost
  /** The organization the requester works in (`HeadlessSessionRequest.organizationId`); a child takes its parent's. */
  organizationId?: string
  /** The agent session on this host whose prompt starts this one. */
  sender?: PromptSender
}

/** A session a person starts (session-starter.md). A local prompt has no actor: it is the host's user. */
function personStarter(actor: Actor | undefined): SessionStarter {
  return { kind: 'person', personKey: (actor && ownerKeyOf(actor)) ?? hostUserKey() }
}

/** What a client's prompt asks this host to copy first, with the device that asked: its repository, the other members of its codebase, and the device for a sync that clones. */
function repositoryRunOf(ctx: IpcContext, deviceId: string | undefined): Pick<SessionRunRequest, 'repository' | 'codebaseCopy' | 'deviceId'> {
  const { repository, codebaseMembers: members } = ctx.session
  return {
    deviceId,
    ...(repository && { repository: deviceId ? { repository, deviceId } : { repository } }),
    ...(members?.length && { codebaseCopy: deviceId ? { members, deviceId } : { members } }),
  }
}

function buildCreatedSessionPromptOptions(request: CreateSessionRequest): PromptOptions {
  const options: PromptOptions = {
    prompt: request.prompt,
    promptSource: 'agent',
    displayPrompt: request.prompt,
  }
  if (request.sender) options.sender = request.sender
  if (request.imageAttachmentRefs?.length) options.imageAttachmentRefs = request.imageAttachmentRefs
  return options
}

/**
 * True for a prompt that a person wrote in a client. A prompt with a sender
 * is from an agent session or an automation (docs/plans/prompt-sender.md),
 * and a prompt with `via` is a message that Solus made: a report of a
 * session, the end of a background command, an answer to a question, news of
 * a watch.
 */
export function isWrittenByAPerson(options: Pick<PromptOptions, 'sender' | 'via'>): boolean {
  return !options.sender && !options.via
}

/**
 * Turns from each kind of sender — a client, an agent, a watch, an
 * automation — built into run requests for `SessionRuntime.runTurn`.
 */
export class PromptDispatch {
  refusedHead: ((sessionId: string) => string | null) | null = null

  /** A prompt that syncs first (`SessionSync.isBehind`) takes the newer copy, so it is not refused. */
  assertSessionCurrent(sessionId: string, options?: Pick<PromptOptions, 'knownHead' | 'receivedTransferId'>): void {
    if (options && this.rt.sessionSync?.isBehind(sessionId, options)) return
    if (this.refusedHead?.(sessionId)) {
      throw new TurnRefusedError('SESSION_DIVERGED', 'This host has a different session history. Fork the local session to keep its turns.')
    }
  }
  /** Client-generated prompt ids this plane already accepted, insertion-ordered
   *  so the oldest fall off first (outbox replay dedupe, dispatch-client step 6). */
  acceptedClientPromptIds = new Set<string>()

  /**
   * What turn admission needs on this host (turn-organization.ts): its standing in
   * its organizations, and how it acts for people there. The host sets it at boot
   * and adds the delegations once the link exists. Null where no turn is admitted
   * for an organization: the Solus API, and tests that do not ask for it.
   */
  admission: TurnOrganizationDeps | null = null

  constructor(private readonly rt: SessionRuntime) {}

  /**
   * The prompt trigger of the attach rule (docs/plans/codebases.md §6). It
   * reads only a prompt that a person wrote: `submitPrompt` calls it for a
   * prompt with no sender and no `via` (`isWrittenByAPerson`). A report or a
   * message from a different session, the prompt of an automation, a queued
   * system message, and a retry name paths that no person asked to work in,
   * so they attach nothing.
   *
   * In the modes that ask nothing (`full-access`, `auto`), a project that the
   * prompt names outside the folders of the session is attached before the
   * launch, and so is the project of a file that the person pointed at with
   * an `@` mention (`attachablePromptPaths`). Only a Git repository and a
   * project that the host lists are attached (`automaticAttachTarget`): a
   * sentence that names `~/Downloads` attaches nothing. The path of an
   * attachment attaches nothing: a pasted or dropped file is not a request to
   * work in a folder. In the other modes the agent asks with `attach_folder`.
   * A path that names nothing on this host and the data of Solus are ignored
   * (`attachTargetOf`), and no failure here stops the prompt.
   */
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

  /**
   * The one turn admission (organization-scope §3; organization-vms §1, §4): a
   * prompt, a retry, a prompt from another host, and every new session pass it
   * before their provider starts. It names the turn's organization, and on an
   * attached machine the Solus API accepts the session for the actor's person.
   */
  async admitTurn(ctx: TurnAdmissionContext, actor: Actor, options?: Pick<PromptOptions, 'knownHead' | 'receivedTransferId'>): Promise<void> {
    this.assertSessionCurrent(ctx.session.sessionId, options)
    if (!this.admission) return
    const organizationId = await admitTurnOrganization(ctx, actor, this.admission)
    const account = insightsAccountOf(actor)
    log.info('turn_admitted', { sessionId: ctx.session.sessionId, organizationId, accountUserId: account ? userKey(account.id) : null, principal: actor.principal.kind })
  }

  /** Submit a prompt to a session and resolve once it has started, steered, or queued. */
  async submitPrompt(
    ctx: IpcContext,
    options: PromptOptions,
    origin?: { clientId?: string; deviceId?: string; actor?: Actor; forkPointId?: string },
  ): Promise<PromptDispatchResult> {
    this.rt.assertNewWorkAllowed()
    // A member whose Linux user the host object has not made yet starts nothing (docs/plans/member-isolation.md §8.1).
    const principal = origin?.actor?.principal
    if (principal?.kind === 'org-member' && memberUsers() && !memberUsers()?.userOf(principal.userId)) {
      throw new TurnRefusedError('WORKSPACE_PREPARING', new WorkspacePreparingError().message)
    }
    const proposedSessionId = ctx.session.sessionId
    if (!proposedSessionId) {
      throw new Error('No sessionId provided — rejecting to prevent misrouting')
    }
    this.assertSessionCurrent(proposedSessionId, options)
    // No seat, no turn: refused here, before the prompt is echoed or queued, so the
    // client can show the connect card instead of a bubble that never answers.
    const provider = ctx.session.provider ?? resolveSessionLineageById(proposedSessionId)?.active.provider
    if (provider && ctx.session.preferredModel !== AUTO_MODEL_ID) {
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
    // The provider a client sends is its picked provider: one that differs from
    // the thread provider hands the session off when this prompt starts
    // (plans/021). A client that names none continues the thread provider.
    if (!input.forked && !ctx.session.provider && currentLineage) input.provider = currentLineage.provider
    const agentSessionId = this.rt.activeSessions.get(proposedSessionId)?.agentSessionId ?? input.agentSessionId
    // Route by the registered id, never the caller's. A client that resumed this
    // thread from disk without adopting our answer still proposes its own name;
    // obeying it re-points the binding and splits one conversation into two
    // addresses, so each client then sees only the turns it started. A fork is
    // exempt: it carries the source thread's id but is deliberately a new session.
    const sessionId = (!input.forked && agentSessionId ? this.rt.sessionOfThread(agentSessionId) : undefined)
      ?? proposedSessionId
    if (agentSessionId && !input.forked) this.rt.agentSessionToSession.set(agentSessionId, sessionId)
    const target: DispatchTarget = !input.forked && agentSessionId
      ? { kind: 'session', sessionId }
      : { kind: 'new-session' }
    let lifecycle: SessionRunLifecycle
    try {
      await this.attachNamedFolders(sessionId, input, options, origin?.actor)
      // A message instead of an answer declines the open cards it does not
      // answer, so the turn goes on and the message steers it; a queued one leaves them.
      if (isWrittenByAPerson(options) && options.delivery !== 'queue') await this.rt.inputRequests.declineForMessage(sessionId, origin?.actor ?? HOST_ACTOR)
      lifecycle = await this.rt.runTurn({
        input,
        target,
        sessionId,
        sourceClientId: origin?.clientId,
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

  /**
   * The run input for a prompt nobody at the session's keyboard sent: the
   * resident run's input, or one rebuilt from the session's stored start
   * configuration. The backend gets the session's active thread; a session
   * with no lineage is its own thread (docs/plans/session-identity.md).
   */
  async unattendedRunInput(sessionId: string): Promise<{ input: SessionRunInput }> {
    const handoff = resolveSessionLineageById(sessionId)
    const agentSessionId = handoff?.active.providerSessionId ?? sessionId
    const resident = this.rt.activeSessions.get(sessionId)
    if (resident?.runInput) return { input: { ...resident.runInput, agentSessionId, forked: false } }
    // The preferences the session's last run carried, kept across idle release and host restart.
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
        // An unattended follow-up keeps the stored policy across idle release
        // and host restart. Legacy sessions use the supervised policy.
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
    delivery: PromptDelivery = 'queue',
    origin?: Pick<PromptOptions, 'via' | 'sender' | 'imageAttachmentRefs' | 'clientPromptId'> & {
      /** Replaces the session's stored run mode for this prompt and every later
       *  one. A peer that just planned is still in 'plan' mode: prompting it as
       *  is makes Claude plan again and makes Codex refuse to touch anything, so
       *  approving a plan by prompt has to take it out of plan mode. */
      permissionMode?: SessionRunInput['permissionMode']
      /** The person behind a shared prompt; an agent's own follow-up has none. */
      actor?: Actor
      /** The orchestrator's exchanges this prompt answers. On the run before the
       *  run is accepted, so a reply that comes back at once is never lost. */
      exchangeIds?: string[]
      reportExchangeIds?: string[]
      /** The provider and model the sender chose; another provider hands the session off at launch (plans/021). */
      model?: ModelChoice
    },
  ): Promise<Pick<SessionRunLifecycle, 'disposition' | 'queueId' | 'rateLimitHold'>> {
    this.assertSessionCurrent(sessionId)
    const { permissionMode, actor: originActor, exchangeIds, reportExchangeIds, model, ...promptOrigin } = origin ?? {}
    // An agent's prompt acts for the person the target session works for.
    const actor = originActor ?? this.rt.actorOfSession(sessionId)
    const { input } = await this.unattendedRunInput(sessionId)
    if (permissionMode) input.permissionMode = permissionMode
    // A fork's first prompt starts a new provider thread from the source thread at
    // the fork point, as a person's first prompt in it does (the `prompt` RPC).
    const forkStart = await responseForkStart(this.rt, sessionId, { actor: actor ?? HOST_ACTOR, reads: { sessionInfo: (id) => this.rt.history.getSessionInfo(id) } }, model?.provider)
    if (forkStart) {
      Object.assign(input, { provider: forkStart.provider, agentSessionId: forkStart.sourceThreadId, forked: true, forkExcludeLatestTurn: false, forkPointId: forkStart.pointId })
    }
    if (model) {
      // A handoff checks the policies for another provider; a model change inside one provider is checked here.
      enforce(hostPolicies().forWork(await organizationOfSession(sessionId)).selectionDenial(model.provider, model.modelId))
      Object.assign(input, unattendedModelInputFor(model.provider, model.modelId, input.executionPreferences), {
        provider: model.provider, reasoningEffort: model.reasoningEffort, fastMode: false,
      })
    }
    // Claude can read child results at its next decision point. The runtime's
    // usual steer path queues a report if the active turn cannot accept it.
    if (input.provider === 'claude-code' && promptOrigin.via === 'session-report' && reportExchangeIds?.length) {
      delivery = 'steer'
    }
    await this.rt.seatForTurn(actor, input.provider)
    const lifecycle = await this.rt.runTurn({
      input,
      // A fork is a new session that carries the source thread's id.
      target: forkStart ? { kind: 'new-session' } : { kind: 'session', sessionId },
      sessionId,
      actor,
      exchangeIds,
      reportExchangeIds,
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
      options: { prompt, displayPrompt: prompt, delivery, promptSource: 'agent', ...promptOrigin },
    })
    return { disposition: lifecycle.disposition, queueId: lifecycle.queueId, rateLimitHold: lifecycle.rateLimitHold }
  }

  /**
   * A new session is admitted as a prompt is; a child in its parent's organization,
   * for its parent's person, so a person whose authority was removed starts no new
   * child run (organization-vms §4). A session no person starts is the host's.
   */
  private async admitNewSession(req: CreateSessionRequest, sessionId: string, actor: Actor | undefined): Promise<void> {
    const parentId = req.sourceSessionId ?? req.delegation?.parentSessionId
    const organizationId = req.organizationId ?? (parentId ? await this.rt.turnOrganization(parentId) : undefined)
    const ctx: TurnAdmissionContext = { session: { sessionId, agentSessionId: null, workingDirectory: req.cwd, organizationId, provider: req.provider } }
    if (parentId) ctx.parentSessionId = parentId
    await this.admitTurn(ctx, actor ?? HOST_ACTOR)
  }

  /**
   * Start a fresh background session running `prompt` on the given agent/model —
   * the entry for the `start_sessions` MCP tool. Builds a plain run input with no
   * client watching it and routes through `runTurn`, resolving once the new
   * session has initialized and returning its id. The caller renders a card,
   * which watches the session when a user opens it.
   */
  async createSession(req: CreateSessionRequest, actor?: Actor): Promise<{ sessionId: string; agentSessionId: string }> {
    const parentId = req.sourceSessionId ?? req.delegation?.parentSessionId
    // A child works for the person its parent works for, on their seat (plans/019 decision 5).
    // An outside app's call has no parent: the session works for the app's person (plans/035 §8).
    const runActor = actor ?? (parentId ? this.rt.actorOfSession(parentId) : toolCallActor())
    const sessionId = req.sessionId ?? crypto.randomUUID()
    await this.admitNewSession(req, sessionId, runActor)
    // No seat, no session: refused before anything is spawned (Step 2 plan §3.3).
    await this.rt.seatForTurn(runActor, req.provider)
    const parentMode = parentId ? this.rt.activeSessions.get(parentId)?.runInput?.permissionMode ?? this.rt.sessionPermissionModes.get(parentId) : undefined
    if (parentId && !parentMode) throw new Error('The parent permission policy is unavailable. Start the child from an active parent turn.')
    // A child works for the person its parent works for, with that person's preferences.
    const preferences = req.executionPreferences ?? sessionSettings(parentId)?.preferences ?? (parentId ? await sessionExecutionPreferences(parentId) : undefined)
    // A default is lowered to the policy's ceiling; an explicit mode above it is refused where the provider starts.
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
      codebaseId: req.codebaseId,
      gitContext: null,
      worktreeBaseBranch: req.worktreeBaseBranch ?? null,
      worktreeSiblingBaseBranch: req.worktreeSiblingBaseBranch,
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
      // Another host's session, the session that asked here, or the person who asked.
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

  /** Start an unattended session (an automation run or a webhook action) as a
   *  normal headless session. The session id resolves at session_init so the UI
   *  can attach while `done` continues to track the same backend RunHandle
   *  through completion. */
  async startUnattendedSession(req: {
    prompt: string
    /** The organization of the automation or webhook; its policies govern the session (plans/030). */
    organizationId: string
    /** The automation run or webhook delivery that starts it. */
    startedBy: Extract<SessionStarter, { kind: 'automation' | 'webhook' }>
    /** The automation's name: the sender of the first prompt, and the session's name. */
    automationName?: string
    provider: AgentId
    modelId: string | null
    reasoningEffort: ReasoningEffort
    fastMode?: boolean
    cwd: string
    gitContext?: GitCheckout | null
    abortSignal?: AbortSignal
    /** The automation's captured preferences (plans/018 §6); absent means the built-in defaults. */
    executionPreferences?: ExecutionPreferences
    /** The person the work runs for (plans/019 decision 4). */
    actor: Actor
  }): Promise<{ sessionId: string; done: Promise<{ output?: string }> }> {
    // No seat, no run: a creator whose seat is not connected fails the run with SEAT_REQUIRED.
    await this.rt.seatForTurn(req.actor, req.provider)
    // The captured preferences, with what the organization's policies lock now (plans/030 §6.6).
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
      // The default of unattended work, lowered to a policy's ceiling (plans/030 §6.3).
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
      // An automation's session always has the automation's name: a starter's
      // name, saved even when its person turned generated names off.
      title: req.automationName,
      tools: selectAgentTools(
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
        req.startedBy.kind === 'automation' ? { read: solusToolbox.automations.read, update: updateAutomationAgentTool } : {},
      ),
      // `promptSource: 'automation'` is the source of every unattended prompt: it waits out a rate limit and a pending update the same way.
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
        // The run's answer is its last turn; earlier turns are never read.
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

  /** Re-submit the same prompt. If the session is dead, drop its provider
   *  thread so a fresh one starts. */
  async retry(ctx: IpcContext, options: PromptOptions, clientId: string | undefined, actor: Actor, deviceId?: string, forkPointId?: string): Promise<void> {
    const sessionId = this.rt.sessionIdForCtx(ctx)
    if (!sessionId) throw new Error('No session to retry')
    options = this.rt.launcher.failedSetupPrompts.get(sessionId) ?? options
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
        // A clone that a dead launch never made is made now.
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
