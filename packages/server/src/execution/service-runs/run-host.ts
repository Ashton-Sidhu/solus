import { RUN_TRACES_MAX } from '@solus/contracts/service-runs'
import { DEFAULT_PERSONAL_SETTINGS } from '@solus/contracts/settings'
import type { PromptSender, SessionStarter } from '@solus/contracts/types'
import { putRunSession, readRunSession, type RunSessionRecord } from '../../data/service-runs/service-run-store'
import type { RunFacts } from '../../data/sessions/run-ledger'
import { unattendedModelInputFor } from '../agents/run-input'
import { personRunSenderKey, serviceSenderKey } from '../orchestration/exchange'
import type { SessionExchanges } from '../orchestration/session-exchanges'
import { actingPreferences } from '../person-settings'
import { keyOf } from '../projects/project-checkouts'
import { withActorScope } from '../seats/acting-identity'
import type { SessionRuntime } from '../session-runtime'
import { createLogger } from '../../logger'
import { failedByRestart, type EndState, type HostedRun, type RunOrigin } from './hosted-run'
import { attachedPrompt } from './run-attachments'
import type { AdmittedRun, RunSelection } from './run-admission'
import { REPOSITORY_FAILED, RunFailure } from './run-failure'
import type { RunWorkspaces, WorkspaceRun } from './run-workspace'
import { endRun, nextReport } from './run-state'
import { runInstructionsText } from './service-instructions'

const log = createLogger('ServiceRuns', 'run-host.ts')

const RUNS_AT_ONCE = 20

export interface RunHostDeps {
  runtime: SessionRuntime
  exchanges: () => SessionExchanges
  workspaces: RunWorkspaces
}

type StartedTurn = Awaited<ReturnType<Parameters<HostedRun['start']>[1]>>

export class RunHost {
  private readonly open = new Map<string, HostedRun>()

  constructor(private readonly deps: RunHostDeps) {}

  hasOpenRuns(): boolean {
    return this.open.size > 0
  }

  openRunIds(kind: RunOrigin['kind']): string[] {
    return [...this.open.values()].filter((run) => run.request.origin.kind === kind).map((run) => run.request.runId)
  }

  isOpen(runId: string): boolean {
    return this.open.has(runId)
  }

  stop(runId: string): void {
    this.open.get(runId)?.stop('cancelled')
  }

  capacity(): number {
    try {
      this.deps.runtime.assertNewWorkAllowed()
    } catch {
      return 0
    }
    return this.deps.runtime.isShuttingDown ? 0 : Math.max(0, RUNS_AT_ONCE - this.open.size)
  }

  add(run: HostedRun, facts: RunFacts): void {
    const { runId, origin, input } = run.request
    const provider = input.agent.provider ?? DEFAULT_PERSONAL_SETTINGS.activeAgent
    this.deps.exchanges().openRun({ exchangeId: runId, kind: 'prompt', senderKey: senderKeyOf(origin), sessionId: run.sessionId, provider }, facts, run.follow)
    this.open.set(runId, run)
    this.deps.runtime.runFollowers.follow(runId, {
      observe: (event) => run.observe(event),
      turnStarted: (traceId) => this.change(runId, (draft) => {
        if (draft.run?.kind !== 'service' || draft.run.traceIds.includes(traceId) || draft.run.traceIds.length >= RUN_TRACES_MAX) return false
        draft.run = { ...draft.run, traceIds: [...draft.run.traceIds, traceId] }
      }),
    })
  }

  change(runId: string, change: Parameters<SessionExchanges['changeRun']>[1]): void {
    const exchanges = this.deps.exchanges()
    const exchange = exchanges.runExchange(runId)
    if (exchange) exchanges.changeRun(exchange, change)
  }

  finish(runId: string, state: EndState): void {
    this.change(runId, (draft) => {
      const at = Date.now()
      if (!endRun(draft, state, at)) return false
      nextReport(draft, at)
      if (draft.run?.kind === 'person') draft.deliveryState = 'disposed'
    })
  }

  recover(): void {
    for (const { exchangeId, targetSessionId, run } of this.deps.exchanges().runExchanges()) {
      if (run?.endedAt !== undefined) continue
      log.info('run_interrupted_by_restart', { runId: exchangeId, sessionId: targetSessionId, kind: run?.kind })
      this.finish(exchangeId, failedByRestart())
    }
  }

  release(runId: string, sessionId: string): void {
    const { runtime } = this.deps
    this.open.delete(runId)
    runtime.runFollowers.forget(runId)
    runtime.runResources.release(runId)
    queueMicrotask(() => { void runtime.stopServiceBackgroundTasks(sessionId) })
  }

  async begin(run: HostedRun, admitted: AdmittedRun): Promise<void> {
    run.actor = admitted.actor
    await withActorScope(admitted.actor, async () => {
      await this.deps.runtime.runResources.open(run.request.runId, run.sessionId)
      if (run.signal.aborted) return run.end(null)
      return admitted.isNew ? this.startSession(run, admitted.agent) : this.continueSession(run, admitted.saved, admitted.agent)
    })
  }

  private async startSession(run: HostedRun, agent: RunSelection): Promise<void> {
    const { runId, organizationId, origin, input } = run.request
    const { provider, modelId, reasoningEffort, permissionMode } = agent
    const { instructions } = input.agent
    const { sessionId } = run
    const workspace = await this.deps.workspaces.prepare(this.workspaceRun(run))
    const prompt = await attachedPrompt(firstPrompt(run, agent), input.attachments, runId)
    if (run.signal.aborted) return run.end(null)
    putRunSession({
      ...sessionOwnerOf(origin), sessionId,
      instructions: instructions ?? readRunSession(sessionId)?.instructions ?? null,
      checkouts: workspace.checkouts,
      repositories: input.workspace.kind === 'none' ? [] : input.workspace.repositories.map(({ repositoryKey }) => keyOf(repositoryKey)),
    })
    const executionPreferences = actingPreferences(organizationId)
    const model = unattendedModelInputFor(provider, modelId, executionPreferences)
    const { checkouts: _saved, ...place } = workspace
    await run.start(this.exchangeOf(run, 'create', agent), async () => {
      await this.deps.runtime.dispatch.createSession({
        ...place,
        ...prompt,
        sessionId,
        organizationId,
        title: input.title ?? undefined,
        provider,
        modelId: model.preferredModel ?? (model.model || null),
        contextWindow: model.contextWindow,
        reasoningEffort,
        permissionMode,
        executionPreferences,
        exchangeIds: [runId],
        startedBy: starterOf(run),
        sender: senderOf(run),
      }, run.actor)
      return { isSteered: false }
    })
  }

  private async continueSession(run: HostedRun, saved: RunSessionRecord | null, agent: RunSelection): Promise<void> {
    const { runId, organizationId, origin, input } = run.request
    const { runtime } = this.deps
    const { sessionId } = run
    const { provider, modelId, reasoningEffort, permissionMode } = agent
    const { instructions } = input.agent
    const rejectsBusy = input.onBusy === 'reject'
    const isBusy = (): boolean => runtime.statuses.isSessionBusy(sessionId) || runtime.scheduler.queuedPromptsForSession(sessionId).length > 0
    if (rejectsBusy && isBusy()) return run.end(new RunFailure('session_busy', 'The session works on something else.'))
    const prompt = await attachedPrompt(firstPrompt(run, agent), input.attachments, runId)
    if (run.signal.aborted) return run.end(null)
    const owner = sessionOwnerOf(origin)
    const session = saved ?? { ...owner, sessionId, instructions: null, checkouts: new Map(), repositories: [] }
    putRunSession({ ...session, serviceName: owner.serviceName, instructions: instructions ?? session.instructions })
    const model = modelId ?? unattendedModelInputFor(provider, null, actingPreferences(organizationId)).model
    const movesCheckout = input.workspace.repositories.some((repository) => repository.ref !== null)
    await run.start(this.exchangeOf(run, 'prompt', agent), async (): Promise<StartedTurn> => {
      const { input: turn } = await runtime.dispatch.unattendedRunInput(sessionId)
      await runtime.dispatch.admitTurn({ session: { sessionId, agentSessionId: null, workingDirectory: turn.workingDirectory } }, run.actor)
      const result = await runtime.dispatch.promptSession(sessionId, prompt.prompt, input.onBusy === 'steer' ? 'steer' : 'queue', {
        actor: run.actor,
        sender: senderOf(run),
        imageAttachmentRefs: prompt.imageAttachmentRefs,
        exchangeIds: [runId],
        permissionMode,
        model: model ? { provider, modelId: model, reasoningEffort } : undefined,
        beforeStart: movesCheckout ? () => this.moveCheckout(run) : undefined,
      })
      if (rejectsBusy && result.disposition === 'queued') run.stop(new RunFailure('session_busy', 'The session works on something else.'))
      return { queueId: result.queueId, isSteered: result.disposition === 'steered' }
    })
  }

  private async moveCheckout(run: HostedRun): Promise<void> {
    const session = readRunSession(run.sessionId)
    if (!session) return
    try {
      await this.deps.workspaces.moveTo(this.workspaceRun(run), session)
    } catch (error) {
      if (!(error instanceof RunFailure)) log.warn('service_run_checkout_move_failed', { runId: run.request.runId, sessionId: run.sessionId, error: String(error) })
      run.noteStartFailure(error instanceof RunFailure ? error : new RunFailure('repository_not_available', REPOSITORY_FAILED))
      throw error
    }
  }

  private workspaceRun({ request: { runId, sessionId, organizationId, origin, input }, actor, signal }: HostedRun): WorkspaceRun {
    const sharedProjectsOf = origin.kind === 'service' ? { userId: origin.sponsorId, organizationId } : null
    return { runId, sessionId, sharedProjectsOf, input, actor, signal }
  }

  private exchangeOf({ request: { runId } }: HostedRun, kind: 'create' | 'prompt', { provider }: RunSelection) {
    this.change(runId, (draft) => {
      if (draft.kind === kind && draft.provider === provider) return false
      draft.kind = kind
      draft.provider = provider
    })
    const exchange = this.deps.exchanges().runExchange(runId)
    if (!exchange) throw new Error('The run has no exchange on this host.')
    return exchange
  }
}

function senderKeyOf(origin: RunOrigin): string {
  return origin.kind === 'service' ? serviceSenderKey(origin.installationId) : personRunSenderKey(origin.ownerKey)
}

function sessionOwnerOf(origin: RunOrigin): Pick<RunSessionRecord, 'installationId' | 'serviceName' | 'ownerKey' | 'externalId'> {
  return origin.kind === 'service'
    ? { installationId: origin.installationId, serviceName: origin.serviceName, ownerKey: null, externalId: null }
    : { installationId: null, serviceName: null, ownerKey: origin.ownerKey, externalId: origin.externalId }
}

function starterOf({ request: { runId, origin } }: HostedRun): Extract<SessionStarter, { kind: 'service' }> | undefined {
  return origin.kind === 'service' ? { kind: 'service', installationId: origin.installationId, serviceName: origin.serviceName, runId } : undefined
}

function senderOf({ request: { origin }, actor }: HostedRun): PromptSender | undefined {
  return origin.kind === 'service' ? { kind: 'service', installationId: origin.installationId, name: origin.serviceName, for: actor.user ?? undefined } : undefined
}

function firstPrompt({ request: { origin, input } }: HostedRun, { provider }: RunSelection): string {
  const { instructions } = input.agent
  return provider === 'antigravity' && instructions ? `${runInstructionsText(origin.kind === 'service' ? origin.serviceName : null, instructions)}\n\n${input.prompt}` : input.prompt
}
