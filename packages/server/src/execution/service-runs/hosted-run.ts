import type { ExchangeRequest, ExchangeUpdate, SessionOutput } from '@solus/contracts/session-exchange'
import { questionKey } from '@solus/contracts/question-answer'
import { RUN_RESULT_TEXT_MAX, type ReportedRunState, type RunInput, type RunInputRequest, type RunOutput, type RunResult } from '@solus/contracts/service-runs'
import { cutText } from '@solus/contracts/text-cut'
import type { NormalizedEvent, QuestionRequest } from '@solus/contracts/types'
import { HOST_ACTOR, type Actor } from '../../admission/actor'
import { PolicyRefusedError } from '../../host/policy/host-policy-store'
import { createLogger } from '../../logger'
import { ANTIGRAVITY_OWN_SERVERS_MESSAGE } from '../agents/acp/antigravity'
import type { Exchange } from '../orchestration/exchange'
import { NO_REPLY } from '../orchestration/exchange-ledger'
import { requestId } from '../orchestration/exchange-reports'
import type { SessionExchanges } from '../orchestration/session-exchanges'
import { withActorScope } from '../seats/acting-identity'
import { SeatRequiredError } from '../seats/seat-manager'
import type { SessionRuntime } from '../session-runtime'
import { TurnRefusedError } from '../sessions/turn-refusal'
import { AGENT_FAILED, REPOSITORY_FAILED, RunFailure } from './run-failure'
import { structuredOutput, type OutputFailureCode } from './structured-output'

const log = createLogger('ServiceRuns', 'hosted-run.ts')

export const INPUT_WAIT_MS = 24 * 60 * 60_000
export const SERVICE_ANSWER = 'Nobody answers during this run. Continue with your best choice.'
const ERROR_DETAIL_MAX = 2_000
const TITLE_MAX = 500
const URL_MAX = 2_048
const OUTPUTS_MAX = 200

const MESSAGE_ENDS: ReadonlySet<NormalizedEvent['type']> = new Set([
  'tool_call', 'permission_request', 'question_request', 'plan', 'context_compaction', 'user_message', 'task_complete',
])

export type HostedInput = Omit<RunInput, 'env' | 'mcpServers' | 'geminiApiKey'>

export type RunOrigin =
  | { kind: 'service'; installationId: string; serviceName: string; sponsorId: string }
  | { kind: 'person'; ownerKey: string; externalId: string | null }

export interface RunRequest {
  runId: string
  sessionId: string
  organizationId: string
  origin: RunOrigin
  input: HostedInput
}

export interface HostedRunDeps {
  runtime: SessionRuntime
  exchanges: () => SessionExchanges
  report(state: ReportedRunState): void
  ended(state: EndState): void
}

export type EndState = Extract<ReportedRunState, { status: 'completed' | 'failed' | 'cancelled' }>

interface StartedTurn {
  queueId?: string
  isSteered: boolean
}

type StopReason = RunFailure | 'cancelled'

class RunningTime {
  private usedMs = 0
  private since: number | null = null
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly limitMs: number, private readonly onLimit: () => void) {}

  run(): void {
    if (this.since !== null) return
    this.since = Date.now()
    this.timer = setTimeout(this.onLimit, Math.max(0, this.limitMs - this.usedMs))
    this.timer.unref()
  }

  pause(): void {
    clearTimeout(this.timer)
    if (this.since !== null) this.usedMs += Date.now() - this.since
    this.since = null
  }
}

export class HostedRun {
  actor: Actor = HOST_ACTOR
  private readonly preparation = new AbortController()
  private readonly runningTime: RunningTime
  private exchange: Exchange | null = null
  private turn: StartedTurn | null = null
  private settled: ExchangeUpdate | null = null
  private stopReason: StopReason | null = null
  private startFailure: RunFailure | null = null
  private isPlanRefused = false
  private isEnded = false
  private isStopping = false
  private lastStatus: string | null = null
  private answerTimer: ReturnType<typeof setTimeout> | undefined
  private streamed = ''
  private lastMessage = ''
  private isOutputNotValid = false

  constructor(readonly request: RunRequest, private readonly deps: HostedRunDeps) {
    const { maxDurationSeconds } = request.input
    this.runningTime = new RunningTime(maxDurationSeconds * 1_000, () => {
      this.stop(new RunFailure('time_limit', `The run worked for ${maxDurationSeconds} seconds, which is its limit.`))
    })
  }

  get signal(): AbortSignal {
    return this.preparation.signal
  }

  get sessionId(): string {
    return this.request.sessionId
  }

  stop(reason: StopReason): void {
    if (this.stopReason || this.isEnded) return
    this.stopReason = reason
    this.preparation.abort(new Error('Interrupted'))
    this.stopTurn()
  }

  observe(event: NormalizedEvent): void {
    if (this.isEnded || ('parentToolUseId' in event && event.parentToolUseId)) return
    if (event.type === 'text_chunk') this.streamed += event.text
    else if (event.type === 'assistant_message') this.keepMessage(event.text)
    else if (MESSAGE_ENDS.has(event.type)) this.keepMessage(this.streamed)
    else if (event.type === 'error' && event.kind === 'structured_output') this.isOutputNotValid = true
  }

  private keepMessage(text: string): void {
    this.streamed = ''
    const message = text.trim()
    if (message) this.lastMessage = cutText(message, RUN_RESULT_TEXT_MAX)
  }

  noteStartFailure(failure: RunFailure): void {
    this.startFailure ??= failure
  }

  follow = (update: ExchangeUpdate): void => {
    if (this.isEnded || this.deps.runtime.isShuttingDown) return
    if (update.state === 'settled') {
      this.settled = update
      if (this.turn) this.endWith(update)
      return
    }
    this.statusChanged(update)
    if (this.stopReason) this.stopTurn()
  }

  async start(exchange: Exchange, start: () => Promise<StartedTurn>): Promise<void> {
    this.exchange = exchange
    const exchanges = this.deps.exchanges()
    try {
      this.turn = await start()
    } catch (error) {
      if (this.deps.runtime.isShuttingDown) return
      this.noteStartFailure(this.failureOf(error instanceof Error ? error : new Error(String(error))))
      this.turn = { isSteered: false }
      exchanges.settle(exchange, 'failed', '')
    }
    if (this.settled) this.endWith(this.settled)
    else if (this.stopReason) this.stopTurn()
  }

  end(failure: RunFailure | null): void {
    const reason = this.stopReason ?? failure ?? 'cancelled'
    this.finish(reason === 'cancelled'
      ? { status: 'cancelled' }
      : { status: 'failed', error: { code: reason.code, detail: cutText(reason.message, ERROR_DETAIL_MAX) }, result: null })
  }

  failureOf(error: Error): RunFailure {
    if (error instanceof RunFailure) return error
    if (error instanceof PolicyRefusedError) return new RunFailure('policy_refused', error.message)
    if (error instanceof SeatRequiredError) return new RunFailure('agent_sign_in_required', error.message)
    if (error instanceof TurnRefusedError) return new RunFailure('admission_refused', error.message)
    if (error.message.includes(ANTIGRAVITY_OWN_SERVERS_MESSAGE)) return new RunFailure('agent_not_available', ANTIGRAVITY_OWN_SERVERS_MESSAGE)
    log.warn('service_run_turn_failed', { runId: this.request.runId, sessionId: this.sessionId, error: error.message })
    if (this.deps.runtime.launcher.failedSetupPrompts.has(this.sessionId)) return new RunFailure('repository_not_available', REPOSITORY_FAILED)
    return new RunFailure('agent_error', AGENT_FAILED)
  }

  private statusChanged(update: ExchangeUpdate): void {
    if (update.state === 'dispatched' || update.state === 'settled') return
    const request = update.state === 'awaiting_input' ? update.request : undefined
    const status = request ? `${request.kind}:${requestId(request)}` : update.state === 'waiting_for_children' ? 'running' : update.state
    if (status === this.lastStatus) return
    this.lastStatus = status
    clearTimeout(this.answerTimer)
    if (status === 'running') this.runningTime.run()
    else this.runningTime.pause()
    if (request) this.askedFor(request)
    else if (status === 'queued' || status === 'running' || status === 'rate_limited') this.deps.report({ status })
  }

  private askedFor(request: ExchangeRequest): void {
    const inputRequest = inputRequestOf(request)
    this.deps.report({ status: 'waiting_for_input', inputRequest })
    const { onInputRequest } = this.request.input.agent
    log.info('service_run_input_requested', { runId: this.request.runId, sessionId: this.sessionId, kind: request.kind, onInputRequest })
    const needsInput = new RunFailure('input_requested', `The agent asked for input: ${inputRequest.title}`)
    if (onInputRequest === 'wait') {
      this.answerTimer = setTimeout(() => this.stop(new RunFailure('input_not_answered', `Nobody answered in 24 hours: ${inputRequest.title}`)), INPUT_WAIT_MS)
      this.answerTimer.unref()
    } else if (onInputRequest === 'fail') {
      queueMicrotask(() => this.stop(needsInput))
    } else {
      queueMicrotask(() => {
        void withActorScope(this.actor, () => this.refuse(request))
          .catch((error) => { log.warn('service_run_refusal_failed', { runId: this.request.runId, sessionId: this.sessionId, error: String(error) }) })
          .then(() => { if (this.isWaitingFor(request)) this.stop(needsInput) })
      })
    }
  }

  private isWaitingFor(request: ExchangeRequest): boolean {
    const questionId = requestId(request)
    return this.deps.runtime.inputRequests.pendingInputEventsForSession(this.sessionId).some((event) => 'questionId' in event && event.questionId === questionId)
  }

  private async refuse(request: ExchangeRequest): Promise<void> {
    const { inputRequests } = this.deps.runtime
    if (request.kind === 'plan') {
      const { questionId, blocking } = request.plan
      const pending = inputRequests.pendingInputEventsForSession(this.sessionId).find((event) => event.type === 'plan' && event.questionId === questionId)
      const deny = pending?.type === 'plan' ? pending.options.find((option) => option.kind === 'deny') : undefined
      if (!blocking || !questionId || !deny) return
      this.isPlanRefused = true
      inputRequests.respondToPermission(this.sessionId, questionId, deny.id, undefined, HOST_ACTOR)
      return
    }
    if (request.kind === 'question' && (request.question.kind ?? 'standard') === 'standard') {
      await inputRequests.respondToQuestion(this.sessionId, request.question.questionId, answersFor(request.question), this.actor)
      return
    }
    await inputRequests.declineForMessage(this.sessionId, HOST_ACTOR)
  }

  private stopTurn(): void {
    if (this.isStopping) return
    this.isStopping = true
    try { this.stopTurnNow() } finally { this.isStopping = false }
  }

  private stopTurnNow(): void {
    const { exchange, turn } = this
    if (!exchange || exchange.state === 'settled' || (!turn && exchange.kind === 'prompt')) return
    const { runtime } = this.deps
    if (exchange.state === 'queued') {
      if (turn?.queueId) runtime.scheduler.cancelQueued(this.sessionId, turn.queueId, HOST_ACTOR)
      return
    }
    const isStopped = !turn?.isSteered && runtime.stopSession(this.sessionId, HOST_ACTOR)
    if (!isStopped && turn) this.deps.exchanges().settle(exchange, 'interrupted', '')
  }

  private endWith(update: ExchangeUpdate): void {
    const result = resultOf(update)
    const outcome = update.report?.status ?? 'interrupted'
    if (outcome === 'completed') this.keepMessage(this.streamed)
    if (this.stopReason instanceof RunFailure) return this.fail(this.stopReason, result)
    if (outcome === 'completed' || (outcome === 'interrupted' && this.isPlanRefused && !this.stopReason)) return this.complete(result, replyOf(update))
    if (outcome === 'interrupted' || this.stopReason) return this.finish({ status: 'cancelled' })
    if (this.isOutputNotValid) return this.failOutput('The agent gave no object that fits `output.schema`.', result)
    this.fail(this.startFailure ?? this.failureOf(new Error(result.text || 'The agent ended with an error.')), { ...result, text: '' })
  }

  private complete(result: RunResult, reply: string): void {
    const { outputSchema } = this.request.input
    if (!outputSchema) return this.finish({ status: 'completed', result })
    void structuredOutput(outputSchema, reply).then((structured) => {
      if (structured.ok) this.finish({ status: 'completed', result: { ...result, structured: structured.value } })
      else this.failOutput(structured.detail, result, structured.code)
    }).catch((error) => {
      log.warn('service_run_output_check_failed', { runId: this.request.runId, error: error instanceof Error ? error.message : String(error) })
      this.failOutput('Solus could not start the check of the object with `output.schema` on this host.', result, 'output_check_failed')
    })
  }

  private failOutput(detail: string, result: RunResult, code: OutputFailureCode = 'output_not_valid'): void {
    this.fail(new RunFailure(code, detail), { ...result, text: this.lastMessage || result.text })
  }

  private fail({ code, message }: RunFailure, result: RunResult): void {
    this.finish({
      status: 'failed',
      error: { code, detail: cutText(message, ERROR_DETAIL_MAX) },
      result: result.text || result.outputs.length > 0 ? result : null,
    })
  }

  private finish(state: EndState): void {
    if (this.isEnded) return
    this.isEnded = true
    this.runningTime.pause()
    clearTimeout(this.answerTimer)
    this.deps.ended(state)
  }
}

export function failedByRestart(): EndState {
  return { status: 'failed', error: { code: 'host_restarted', detail: 'The host restarted while the run was open.' }, result: null }
}

function titleOf(request: ExchangeRequest): string {
  if (request.kind === 'plan') return request.plan.title
  if (request.kind === 'question') return request.question.questions[0]?.question ?? request.question.message ?? 'A question'
  return request.permission.toolDescription ?? request.permission.toolTitle
}

function inputRequestOf(request: ExchangeRequest): RunInputRequest {
  return { kind: request.kind, title: cutText(titleOf(request), TITLE_MAX) }
}

function answersFor(question: QuestionRequest): Record<string, string> {
  return Object.fromEntries(question.questions.map((item) => [questionKey(item), SERVICE_ANSWER]))
}

const outputsOf = ({ report, outputs }: ExchangeUpdate): readonly SessionOutput[] => report?.outputs ?? outputs

const replyOf = ({ report }: ExchangeUpdate): string => report?.reply === NO_REPLY ? '' : report?.reply ?? ''

function resultOf(update: ExchangeUpdate): RunResult {
  return { text: cutText(replyOf(update), RUN_RESULT_TEXT_MAX), structured: null, outputs: outputsOf(update).flatMap(runOutputsOf).slice(0, OUTPUTS_MAX) }
}

function runOutputsOf(output: SessionOutput): RunOutput[] {
  if (output.kind === 'pull_request') return [{ kind: 'pull_request', title: `Pull request #${output.number}`, url: output.url.length > URL_MAX ? null : output.url }]
  if (output.kind === 'changed_files') {
    const files = output.count === 1 ? '1 changed file' : `${output.count} changed files`
    return [{ kind: 'changed_files', title: cutText(output.branch ? `${files} on ${output.branch}` : files, TITLE_MAX), url: null }]
  }
  return output.kind === 'work' ? [{ kind: 'document', title: cutText(output.title, TITLE_MAX), url: null }] : []
}
