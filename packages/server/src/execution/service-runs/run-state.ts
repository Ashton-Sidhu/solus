import type { ReportedRunState } from '@solus/contracts/service-runs'
import type { RunFacts } from '../../data/sessions/run-ledger'
import type { Exchange } from '../orchestration/exchange'
import { inputRequestOf, resultOf, type EndState } from './hosted-run'

export type RunExchange<Kind extends RunFacts['kind'] = RunFacts['kind']> = Exchange & { run: Extract<RunFacts, { kind: Kind }> }

export function isRunOf<Kind extends RunFacts['kind']>(kind: Kind, exchange: Exchange | undefined): exchange is RunExchange<Kind> {
  return exchange?.run?.kind === kind
}

export function runStateOf(exchange: RunExchange): ReportedRunState {
  const { run, state, request, outcome } = exchange
  if (run.endedAt === undefined) {
    if (state === 'dispatched') return { status: 'starting' }
    if (state === 'queued' || state === 'rate_limited') return { status: state }
    if (state === 'awaiting_input' && request) return { status: 'waiting_for_input', inputRequest: inputRequestOf(request) }
    return { status: 'running' }
  }
  const result = resultOf(exchange)
  if (run.error) return { status: 'failed', error: run.error, result: result.text || result.outputs.length > 0 ? result : null }
  return outcome === 'completed' ? { status: 'completed', result: { ...result, structured: run.structured ?? null } } : { status: 'cancelled' }
}

export function endRun(draft: Exchange, state: EndState, at: number): boolean {
  if (!draft.run || draft.run.endedAt !== undefined) return false
  const outcome = state.status === 'cancelled' ? 'interrupted' : state.status
  const reply = state.status === 'cancelled' ? '' : state.result?.text ?? ''
  const report = draft.report ?? { messageId: draft.exchangeId, sessionId: draft.targetSessionId, provider: draft.provider, outputs: draft.outputs, status: outcome, reply }
  draft.state = 'settled'
  draft.outcome = outcome
  draft.settledAt ??= at
  draft.report = { ...report, status: outcome, reply }
  draft.run = {
    ...draft.run,
    endedAt: at,
    ...(state.status === 'failed' && { error: state.error }),
    ...(state.status === 'completed' && state.result.structured && { structured: state.result.structured }),
  }
  return true
}

export function nextReport(draft: Exchange, at: number): void {
  if (draft.run?.kind === 'service') draft.run = { ...draft.run, version: draft.run.version + 1, reportAt: at }
}
