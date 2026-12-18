import type { ReportRunStateRequest, ReportRunStateResponse } from '@solus/contracts/service-runs'
import { failureError, type ApiFailure, type ApiResult } from '@solus/client-core/sdk/cloud-api'
import { clearServiceRunReport, readServiceRunReport } from '../../data/service-runs/service-run-store'
import { createLogger } from '../../logger'

const log = createLogger('ServiceRuns', 'run-outbox.ts')

const FIRST_RETRY_MS = 1_000
const LAST_RETRY_MS = 60_000
const RETRIED_STATUSES: ReadonlySet<number> = new Set([401, 403, 408, 425, 429])

export interface RunOutboxDeps {
  report(runId: string, body: ReportRunStateRequest): Promise<ApiResult<ReportRunStateResponse>>
  onStop(runId: string): void
}

export type RunDelivery = 'sent' | 'stopped' | 'closed'

function isRefused(failure: ApiFailure): boolean {
  return failure.kind === 'problem' && failure.status >= 400 && failure.status < 500 && !RETRIED_STATUSES.has(failure.status)
}

export class RunOutbox {
  private readonly sending = new Map<string, Promise<RunDelivery>>()
  private readonly waiting = new Set<() => void>()
  private isClosed = false

  constructor(private readonly deps: RunOutboxDeps) {}

  deliver(runId: string): Promise<RunDelivery> {
    const current = this.sending.get(runId)
    if (current) return current
    const sending = Promise.resolve().then(() => this.send(runId))
    this.sending.set(runId, sending)
    return sending
  }

  retryNow(): void {
    for (const resume of [...this.waiting]) resume()
  }

  close(): void {
    this.isClosed = true
    this.retryNow()
  }

  private async send(runId: string): Promise<RunDelivery> {
    let failures = 0
    let isStopped = false
    while (!this.isClosed) {
      const report = readServiceRunReport(runId)
      if (!report) {
        this.sending.delete(runId)
        return isStopped ? 'stopped' : 'sent'
      }
      const answer = await this.deps.report(runId, report)
      if (this.isClosed) break
      if (answer.kind !== 'ok' && !isRefused(answer)) {
        failures += 1
        log.warn('service_run_report_failed', { runId, failures, error: failureError(answer).message })
        await this.pause(Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), LAST_RETRY_MS))
        continue
      }
      failures = 0
      clearServiceRunReport(runId, report.version)
      if (answer.kind !== 'ok') log.warn('service_run_report_refused', { runId, version: report.version, error: failureError(answer).message })
      if (answer.kind === 'ok' && !answer.value.stop) continue
      isStopped = true
      this.deps.onStop(runId)
    }
    return 'closed'
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const resume = (): void => {
        clearTimeout(timer)
        this.waiting.delete(resume)
        resolve()
      }
      const timer = setTimeout(resume, ms)
      timer.unref()
      this.waiting.add(resume)
    })
  }
}
