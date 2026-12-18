import { createHash } from 'node:crypto'
import { httpClient } from '@solus/client-core/http-request'
import { cloudApi, failureError, type SolusCloudApi } from '@solus/client-core/sdk/cloud-api'
import { runClaimOf, runInputSchema, type ClaimedRun, type RunTokenClaims } from '@solus/contracts/service-runs'
import type { PromptSender } from '@solus/contracts/types'
import type { HostRegistration } from '@solus/contracts/uplink'
import type { FetchLike, TokenVerdict } from '../../admission/access-tokens'
import {
  addServiceRunEvent, addServiceRunTrace, deleteServiceRun, deleteServiceRunsBefore, listServiceRuns, listServiceRunsWithEvents, putServiceRun, putServiceSession,
  deleteServiceRunEvents, listServiceRunEvents, readServiceRun, readServiceSession, setServiceRunState,
  type ServiceRunRecord, type ServiceSessionRecord, type UnnumberedRunEvent,
} from '../../data/service-runs/service-run-store'
import { withTx } from '../../db'
import { createLogger } from '../../logger'
import { unattendedModelInputFor } from '../agents/run-input'
import { serviceSenderKey } from '../orchestration/exchange'
import type { SessionExchanges } from '../orchestration/session-exchanges'
import { actingPreferences } from '../person-settings'
import { keyOf } from '../projects/project-checkouts'
import { withActorScope, withHostScope } from '../seats/acting-identity'
import type { SessionRuntime } from '../session-runtime'
import { HostedRun, type HostedRunDeps } from './hosted-run'
import { attachedPrompt } from './run-attachments'
import type { RunAdmission, RunSelection } from './run-admission'
import { REPOSITORY_FAILED, RunFailure } from './run-failure'
import { RunOutbox } from './run-outbox'
import type { RunCredentials } from './run-resources'
import { RunSignals } from './run-signals'
import type { RunWorkspaces, WorkspaceRun } from './run-workspace'
import { serviceInstructionsText } from './service-instructions'

const log = createLogger('ServiceRuns', 'service-runs.ts')

const RUNS_AT_ONCE = 20
const KEEP_RUNS_MS = 30 * 24 * 60 * 60_000
const CLAIM_AGAIN_MS = 60_000
const FIRST_CLAIM_RETRY_MS = 2_000
const REQUEST_TIMEOUT_MS = 60_000

export interface ServiceRunsDeps {
  runtime: SessionRuntime
  exchanges: () => SessionExchanges
  admission: RunAdmission
  workspaces: RunWorkspaces
  registration: () => HostRegistration | null
  controlToken: () => Promise<string>
  isConnected: () => boolean
  verify: (token: string, hostId: string) => Promise<TokenVerdict<RunTokenClaims>>
  fetchImpl?: FetchLike
}

type StartedTurn = Awaited<ReturnType<Parameters<HostedRun['start']>[1]>>

export class ServiceRuns {
  private readonly open = new Map<string, HostedRun>()
  private readonly unconfirmed = new Set<string>()
  private readonly outbox: RunOutbox
  private readonly signals: RunSignals
  private linkKey: string | null = null
  private isStarted = false
  private claiming: Promise<void> | null = null
  private claimsAgain = false
  private claimFailures = 0
  private claimTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly deps: ServiceRunsDeps) {
    this.outbox = new RunOutbox({
      report: (runId, body) => {
        const registration = this.deps.registration()
        if (!registration) return Promise.resolve({ kind: 'signed-out' })
        return this.cloud(registration).reportRunEvents({ path: { hostId: registration.hostId, runId }, body })
      },
      onStop: (runId) => { this.open.get(runId)?.stop('cancelled') },
    })
    this.signals = new RunSignals({
      open: (signal) => {
        const registration = this.deps.registration()
        if (!registration) return Promise.resolve({ kind: 'signed-out' })
        return this.cloud(registration).streamHostSignals({ path: { hostId: registration.hostId }, signal })
      },
      onConnected: () => {
        this.outbox.retryNow()
        this.claim()
      },
      onWork: () => this.claim(),
    })
  }

  start(): void {
    if (this.isStarted) return
    this.isStarted = true
    withHostScope(() => {
      this.recover()
      this.linkChanged()
    })
  }

  stop(): void {
    this.isStarted = false
    this.linkKey = null
    clearTimeout(this.claimTimer)
    this.signals.disconnect()
    this.outbox.close()
  }

  linkChanged(): void {
    if (!this.isStarted) return
    const registration = this.deps.registration()
    const linkKey = registration && this.deps.isConnected() ? `${registration.hostId}:${registration.generation}` : null
    if (linkKey === this.linkKey) return
    this.linkKey = linkKey
    if (linkKey) withHostScope(() => this.signals.connect())
    else this.signals.disconnect()
  }

  hasOpenRuns(): boolean {
    return this.open.size > 0
  }

  private cloud(registration: HostRegistration): SolusCloudApi {
    return cloudApi(httpClient({
      baseUrl: registration.directoryUrl, token: () => this.deps.controlToken(), timeoutMs: REQUEST_TIMEOUT_MS, redirect: 'error', fetch: this.deps.fetchImpl,
    }))
  }

  private recover(): void {
    for (const run of listServiceRuns('offered')) this.settleUnconfirmed(run)
    for (const { runId, sessionId } of listServiceRuns('accepted')) {
      log.info('service_run_interrupted_by_restart', { runId, sessionId })
      this.recordEnd(runId, failedByRestart())
    }
    deleteServiceRunsBefore(Date.now() - KEEP_RUNS_MS)
    for (const runId of listServiceRunsWithEvents()) void this.outbox.deliver(runId)
  }

  private settleUnconfirmed({ runId, sessionId, nextSequence }: ServiceRunRecord): void {
    if (listServiceRunEvents(runId, 1)[0]?.type !== 'run.failed') {
      withTx(() => {
        deleteServiceRunEvents(runId, nextSequence - 1)
        addServiceRunEvent(runId, failedByRestart())
      })
    }
    this.unconfirmed.add(runId)
    void this.outbox.deliver(runId).then((delivery) => {
      if (delivery === 'closed') return
      log.info('service_run_unconfirmed_settled', { runId, sessionId })
      deleteServiceRun(runId)
      this.unconfirmed.delete(runId)
      this.claim()
    })
  }

  private claim(): void {
    if (this.claiming) {
      this.claimsAgain = true
      return
    }
    clearTimeout(this.claimTimer)
    this.claiming = this.claimAll()
      .catch((error) => this.claimFailed(error instanceof Error ? error.message : String(error)))
      .finally(() => {
        this.claiming = null
        if (!this.claimsAgain) return
        this.claimsAgain = false
        this.claim()
      })
  }

  private async claimAll(): Promise<void> {
    while (this.linkKey) {
      const registration = this.deps.registration()
      if (!registration) return
      const answer = await this.cloud(registration).claimRuns({
        path: { hostId: registration.hostId },
        body: { known: [...this.open.keys(), ...this.unconfirmed], capacity: this.capacity() },
      })
      if (!this.isStarted) return
      if (answer.kind !== 'ok') return this.claimFailed(failureError(answer).message)
      this.claimFailures = 0
      for (const runId of answer.value.stop) this.open.get(runId)?.stop('cancelled')
      const taken = await Promise.all(answer.value.runs.map((run) => this.take(run, registration.hostId)))
      if (!taken.includes(true)) {
        if (taken.length > 0) this.claimLater(CLAIM_AGAIN_MS)
        return
      }
    }
  }

  private claimFailed(error: string): void {
    log.warn('service_run_claim_failed', { error, failures: this.claimFailures + 1 })
    this.claimLater(Math.min(FIRST_CLAIM_RETRY_MS * 2 ** this.claimFailures++, CLAIM_AGAIN_MS))
  }

  private claimLater(delayMs: number): void {
    clearTimeout(this.claimTimer)
    this.claimTimer = setTimeout(() => this.claim(), delayMs)
    this.claimTimer.unref()
  }

  private capacity(): number {
    try {
      this.deps.runtime.assertNewWorkAllowed()
    } catch {
      return 0
    }
    return this.deps.runtime.isShuttingDown ? 0 : Math.max(0, RUNS_AT_ONCE - this.open.size)
  }

  private async take({ runToken, nextSequence, input: inputText }: ClaimedRun, hostId: string): Promise<boolean> {
    const verdict = await this.deps.verify(runToken, hostId)
    if (!verdict.ok) {
      log.warn('service_run_token_refused', { reason: verdict.reason })
      return false
    }
    const { claims } = verdict
    const { runId, claim } = runClaimOf(claims)
    if (createHash('sha256').update(inputText).digest('hex') !== claims.input_sha256) {
      log.warn('service_run_input_refused', { runId, reason: 'digest' })
      return false
    }
    const input = runInputSchema.safeParse(JSON.parse(inputText))
    if (!input.success) {
      log.warn('service_run_input_refused', { runId, reason: 'shape', issues: input.error.issues.map((issue) => issue.path.join('.')) })
      return false
    }
    const known = readServiceRun(runId)
    if (this.open.has(runId) || (known && known.state !== 'offered')) {
      log.info('service_run_known', { runId, state: known?.state ?? null })
      return false
    }
    const { env, mcpServers, geminiApiKey, ...hostedInput } = input.data
    const run = new HostedRun({ runId, claim, claims, input: hostedInput }, this.hostedRunDeps(runId, claims.session_id))
    this.open.set(runId, run)
    this.deps.runtime.runFollowers.follow(runId, {
      observe: (event) => run.observe(event),
      turnStarted: (traceId) => addServiceRunTrace(runId, traceId),
    })
    void this.host(run, nextSequence, { env, mcpServers, geminiApiKey }).catch((error) => {
      log.error('service_run_failed', { runId, sessionId: run.sessionId, error: error instanceof Error ? error.message : String(error) })
      run.end(run.failureOf(error instanceof Error ? error : new Error(String(error))))
    })
    return true
  }

  private hostedRunDeps(runId: string, sessionId: string): HostedRunDeps {
    return {
      runtime: this.deps.runtime,
      exchanges: this.deps.exchanges,
      report: (event) => {
        addServiceRunEvent(runId, event)
        void this.outbox.deliver(runId)
      },
      ended: (event) => {
        const isAccepted = readServiceRun(runId)?.state === 'accepted'
        const wasFull = this.open.size >= RUNS_AT_ONCE
        this.open.delete(runId)
        this.deps.runtime.runFollowers.forget(runId)
        log.info('service_run_ended', { runId, event: event.type, code: event.type === 'run.failed' ? event.error.code : null })
        this.recordEnd(runId, event)
        this.releaseResources(runId, sessionId)
        void this.outbox.deliver(runId).then((delivery) => { if (!isAccepted && delivery !== 'closed') deleteServiceRun(runId) })
        if (wasFull) this.claim()
      },
    }
  }

  private releaseResources(runId: string, sessionId: string): void {
    const { runtime } = this.deps
    runtime.runResources.release(runId)
    queueMicrotask(() => { void runtime.stopServiceBackgroundTasks(sessionId) })
  }

  private recordEnd(runId: string, event: UnnumberedRunEvent): void {
    withTx(() => {
      addServiceRunEvent(runId, event)
      setServiceRunState(runId, 'ended')
    })
  }

  private async host(run: HostedRun, nextSequence: number, credentials: RunCredentials): Promise<void> {
    const { runId, claim, claims, input } = run.request
    const admitted = await this.deps.admission.admit(claims, input, credentials).catch((error) => run.failureOf(error instanceof Error ? error : new Error(String(error))))
    if (this.deps.runtime.isShuttingDown) return
    withTx(() => {
      putServiceRun({ runId, installationId: claims.installation_id, sessionId: run.sessionId, state: 'offered', claim, nextSequence, createdAt: Date.now(), traceIds: [] })
      addServiceRunEvent(runId, { type: 'run.accepted', at: new Date().toISOString() })
    })
    const delivery = await this.outbox.deliver(runId)
    if (delivery === 'closed' || this.deps.runtime.isShuttingDown) return
    if (delivery === 'stopped') return run.end(null)
    setServiceRunState(runId, 'accepted')
    log.info('service_run_accepted', { runId, sessionId: run.sessionId, installationId: claims.installation_id, refused: admitted instanceof RunFailure ? admitted.code : null })
    if (run.signal.aborted) return run.end(null)
    if (admitted instanceof RunFailure) return run.end(admitted)
    run.actor = admitted.actor
    await withActorScope(admitted.actor, async () => {
      await this.deps.runtime.runResources.open(runId, run.sessionId)
      if (run.signal.aborted) return run.end(null)
      return admitted.session ? this.continueSession(run, admitted.session, admitted.agent) : this.startSession(run, admitted.agent)
    })
  }

  private async startSession(run: HostedRun, agent: RunSelection): Promise<void> {
    const { runId, claims, input } = run.request
    const { provider, modelId, reasoningEffort, permissionMode } = agent
    const { instructions } = input.agent
    const { sessionId } = run
    const workspace = await this.deps.workspaces.prepare(this.workspaceRun(run))
    const prompt = await attachedPrompt(firstPrompt(run, agent), input.attachments, runId)
    if (run.signal.aborted) return run.end(null)
    putServiceSession({
      sessionId, installationId: claims.installation_id, serviceName: claims.service_name,
      instructions: instructions ?? readServiceSession(sessionId)?.instructions ?? null,
      checkouts: workspace.checkouts, createdAt: Date.now(),
      repositories: input.workspace.kind === 'none' ? [] : input.workspace.repositories.map(({ repositoryKey }) => keyOf(repositoryKey)),
    })
    const executionPreferences = actingPreferences(claims.organization_id)
    const model = unattendedModelInputFor(provider, modelId, executionPreferences)
    const { checkouts: _saved, ...place } = workspace
    await run.start(this.exchangeOf(run, 'create', agent), async () => {
      await this.deps.runtime.dispatch.createSession({
        ...place,
        ...prompt,
        sessionId,
        organizationId: claims.organization_id,
        title: input.title ?? undefined,
        provider,
        modelId: model.preferredModel ?? (model.model || null),
        contextWindow: model.contextWindow,
        reasoningEffort,
        permissionMode,
        executionPreferences,
        exchangeIds: [runId],
        startedBy: { kind: 'service', installationId: claims.installation_id, serviceName: claims.service_name, runId },
        sender: senderOf(run),
      }, run.actor)
      return { isSteered: false }
    })
  }

  private async continueSession(run: HostedRun, saved: ServiceSessionRecord, agent: RunSelection): Promise<void> {
    const { runId, claims, input } = run.request
    const { runtime } = this.deps
    const { sessionId } = run
    const { provider, modelId, reasoningEffort, permissionMode } = agent
    const { instructions } = input.agent
    const rejectsBusy = input.onBusy === 'reject'
    const isBusy = (): boolean => runtime.statuses.isSessionBusy(sessionId) || runtime.scheduler.queuedPromptsForSession(sessionId).length > 0
    if (rejectsBusy && isBusy()) return run.end(new RunFailure('session_busy', 'The session works on something else.'))
    const prompt = await attachedPrompt(firstPrompt(run, agent), input.attachments, runId)
    if (run.signal.aborted) return run.end(null)
    putServiceSession({ ...saved, serviceName: claims.service_name, instructions: instructions ?? saved.instructions })
    const model = modelId ?? unattendedModelInputFor(provider, null, actingPreferences(claims.organization_id)).model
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
    const session = readServiceSession(run.sessionId)
    if (!session) return
    try {
      await this.deps.workspaces.moveTo(this.workspaceRun(run), session)
    } catch (error) {
      if (!(error instanceof RunFailure)) log.warn('service_run_checkout_move_failed', { runId: run.request.runId, sessionId: run.sessionId, error: String(error) })
      run.noteStartFailure(error instanceof RunFailure ? error : new RunFailure('repository_not_available', REPOSITORY_FAILED))
      throw error
    }
  }

  private workspaceRun({ request: { runId, claims, input }, actor, signal }: HostedRun): WorkspaceRun {
    return { runId, claims, input, actor, signal }
  }

  private exchangeOf(run: HostedRun, kind: 'create' | 'prompt', { provider }: RunSelection) {
    const { runId, claims } = run.request
    return this.deps.exchanges().accept({
      exchangeId: runId, kind, senderKey: serviceSenderKey(claims.installation_id), sessionId: run.sessionId, provider,
    }, run.follow)
  }
}

function failedByRestart(): UnnumberedRunEvent {
  return { type: 'run.failed', at: new Date().toISOString(), error: { code: 'host_restarted', detail: 'The host restarted while the run was open.' }, result: null }
}

function senderOf({ request: { claims }, actor }: HostedRun): PromptSender {
  return { kind: 'service', installationId: claims.installation_id, name: claims.service_name, for: actor.user ?? undefined }
}

function firstPrompt({ request: { claims, input } }: HostedRun, { provider }: RunSelection): string {
  const { instructions } = input.agent
  return provider === 'antigravity' && instructions ? `${serviceInstructionsText(claims.service_name, instructions)}\n\n${input.prompt}` : input.prompt
}
