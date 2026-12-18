import { createHash } from 'node:crypto'
import { httpClient } from '@solus/client-core/http-request'
import { cloudApi, failureError, type SolusCloudApi } from '@solus/client-core/sdk/cloud-api'
import { runClaimOf, runInputSchema, type ClaimedRun, type RunTokenClaims } from '@solus/contracts/service-runs'
import type { HostRegistration } from '@solus/contracts/uplink'
import type { FetchLike, TokenVerdict } from '../../admission/access-tokens'
import {
  deleteServiceRun, deleteServiceRunsBefore, listServiceRuns, listServiceRunsWithReports, putServiceRun,
  readServiceRun, saveServiceRunReport, setServiceRunState,
  type ServiceRunRecord,
} from '../../data/service-runs/service-run-store'
import { withTx } from '../../db'
import { createLogger } from '../../logger'
import type { SessionExchanges } from '../orchestration/session-exchanges'
import { withHostScope } from '../seats/acting-identity'
import type { SessionRuntime } from '../session-runtime'
import { HostedRun, failedByRestart, type EndState, type HostedRunDeps } from './hosted-run'
import type { RunAdmission } from './run-admission'
import { RunFailure } from './run-failure'
import type { RunHost } from './run-host'
import { RunOutbox } from './run-outbox'
import type { RunCredentials } from './run-resources'

const log = createLogger('ServiceRuns', 'service-runs.ts')

const KEEP_RUNS_MS = 30 * 24 * 60 * 60_000
const IDLE_POLL_MS = 60_000
const FIRST_CLAIM_RETRY_MS = 2_000
const REQUEST_TIMEOUT_MS = 60_000

export interface ServiceRunsDeps {
  runtime: SessionRuntime
  exchanges: () => SessionExchanges
  admission: RunAdmission
  runs: RunHost
  registration: () => HostRegistration | null
  controlToken: () => Promise<string>
  isConnected: () => boolean
  verify: (token: string, hostId: string) => Promise<TokenVerdict<RunTokenClaims>>
  fetchImpl?: FetchLike
}

export class ServiceRuns {
  private readonly unconfirmed = new Set<string>()
  private readonly outbox: RunOutbox
  private linkKey: string | null = null
  private isStarted = false
  private claiming: Promise<void> | null = null
  private claimsAgain = false
  private claimFailures = 0
  private claimTimer: ReturnType<typeof setTimeout> | undefined
  private pollMs = IDLE_POLL_MS

  constructor(private readonly deps: ServiceRunsDeps) {
    this.outbox = new RunOutbox({
      report: (runId, body) => {
        const registration = this.deps.registration()
        if (!registration) return Promise.resolve({ kind: 'signed-out' })
        return this.cloud(registration).reportRunState({ path: { hostId: registration.hostId, runId }, body })
      },
      onStop: (runId) => { this.deps.runs.stop(runId) },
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
    this.outbox.close()
  }

  linkChanged(): void {
    if (!this.isStarted) return
    const registration = this.deps.registration()
    const linkKey = registration && this.deps.isConnected() ? `${registration.hostId}:${registration.generation}` : null
    if (linkKey === this.linkKey) return
    this.linkKey = linkKey
    clearTimeout(this.claimTimer)
    if (!linkKey) return
    withHostScope(() => {
      this.outbox.retryNow()
      this.claim()
    })
  }

  private cloud(registration: HostRegistration): SolusCloudApi {
    return cloudApi(httpClient({
      baseUrl: registration.directoryUrl, token: () => this.deps.controlToken(), timeoutMs: REQUEST_TIMEOUT_MS, redirect: 'error', fetch: this.deps.fetchImpl,
    }))
  }

  private recover(): void {
    for (const run of listServiceRuns('offered')) this.settleUnconfirmed(run)
    for (const { runId, sessionId, installationId } of listServiceRuns('accepted')) {
      if (installationId === null) continue
      log.info('service_run_interrupted_by_restart', { runId, sessionId })
      this.recordEnd(runId, failedByRestart())
    }
    deleteServiceRunsBefore(Date.now() - KEEP_RUNS_MS)
    for (const runId of listServiceRunsWithReports()) void this.outbox.deliver(runId)
  }

  private settleUnconfirmed({ runId, sessionId }: ServiceRunRecord): void {
    saveServiceRunReport(runId, failedByRestart())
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
      const capacity = this.deps.runs.capacity()
      const known = this.deps.runs.openRunIds('service')
      if (capacity === 0 && known.length === 0) return this.claimLater(this.pollMs)
      const answer = await this.cloud(registration).claimRuns({
        path: { hostId: registration.hostId },
        body: { known: [...known, ...this.unconfirmed], capacity },
      })
      if (!this.isStarted) return
      if (answer.kind !== 'ok') return this.claimFailed(failureError(answer).message)
      if (this.claimFailures > 0) this.outbox.retryNow()
      this.claimFailures = 0
      this.pollMs = answer.value.pollAfterSeconds * 1000
      for (const runId of answer.value.stop) this.deps.runs.stop(runId)
      const taken = await Promise.all(answer.value.runs.map((run) => this.take(run, registration.hostId)))
      if (!taken.includes(true)) return this.claimLater(this.pollMs)
    }
  }

  private claimFailed(error: string): void {
    log.warn('service_run_claim_failed', { error, failures: this.claimFailures + 1 })
    this.claimLater(Math.min(FIRST_CLAIM_RETRY_MS * 2 ** this.claimFailures++, IDLE_POLL_MS))
  }

  private claimLater(delayMs: number): void {
    clearTimeout(this.claimTimer)
    this.claimTimer = setTimeout(() => this.claim(), delayMs)
    this.claimTimer.unref()
  }

  private async take({ runToken, input: inputText }: ClaimedRun, hostId: string): Promise<boolean> {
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
    if (this.deps.runs.isOpen(runId) || (known && known.state !== 'offered')) {
      log.info('service_run_known', { runId, state: known?.state ?? null })
      return false
    }
    const { env, mcpServers, geminiApiKey, ...hostedInput } = input.data
    const run = new HostedRun({
      runId, sessionId: claims.session_id, organizationId: claims.organization_id, input: hostedInput,
      origin: { kind: 'service', installationId: claims.installation_id, serviceName: claims.service_name, sponsorId: claims.sub },
    }, this.hostedRunDeps(runId, claims.session_id))
    this.deps.runs.add(run)
    void this.host(run, claims, claim, { env, mcpServers, geminiApiKey }).catch((error) => {
      log.error('service_run_failed', { runId, sessionId: run.sessionId, error: error instanceof Error ? error.message : String(error) })
      run.end(run.failureOf(error instanceof Error ? error : new Error(String(error))))
    })
    return true
  }

  private hostedRunDeps(runId: string, sessionId: string): HostedRunDeps {
    return {
      runtime: this.deps.runtime,
      exchanges: this.deps.exchanges,
      report: (state) => {
        saveServiceRunReport(runId, state)
        void this.outbox.deliver(runId)
      },
      ended: (state) => {
        const isAccepted = readServiceRun(runId)?.state === 'accepted'
        log.info('service_run_ended', { runId, status: state.status, code: state.status === 'failed' ? state.error.code : null })
        this.recordEnd(runId, state)
        this.deps.runs.release(runId, sessionId)
        void this.outbox.deliver(runId).then((delivery) => { if (!isAccepted && delivery !== 'closed') deleteServiceRun(runId) })
        this.claim()
      },
    }
  }

  private recordEnd(runId: string, state: EndState): void {
    withTx(() => {
      saveServiceRunReport(runId, state)
      setServiceRunState(runId, 'ended')
    })
  }

  private async host(run: HostedRun, claims: RunTokenClaims, claim: number, credentials: RunCredentials): Promise<void> {
    const { runId, input } = run.request
    const admitted = await this.deps.admission.admit(claims, input, credentials).catch((error) => run.failureOf(error instanceof Error ? error : new Error(String(error))))
    if (this.deps.runtime.isShuttingDown) return
    withTx(() => {
      putServiceRun({ runId, installationId: claims.installation_id, ownerKey: null, sessionId: run.sessionId, state: 'offered', claim, createdAt: Date.now(), traceIds: [] })
      saveServiceRunReport(runId, { status: 'starting' })
    })
    const delivery = await this.outbox.deliver(runId)
    if (delivery === 'closed' || this.deps.runtime.isShuttingDown) return
    if (delivery === 'stopped') return run.end(null)
    setServiceRunState(runId, 'accepted')
    log.info('service_run_accepted', { runId, sessionId: run.sessionId, installationId: claims.installation_id, refused: admitted instanceof RunFailure ? admitted.code : null })
    if (run.signal.aborted) return run.end(null)
    if (admitted instanceof RunFailure) return run.end(admitted)
    await this.deps.runs.begin(run, admitted)
  }
}
