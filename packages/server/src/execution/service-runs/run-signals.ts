import { setTimeout as sleep } from 'node:timers/promises'
import { failureError, type ApiResult } from '@solus/client-core/sdk/cloud-api'
import type { ApiEvents } from '@solus/client-core/sdk/event-stream'
import { createLogger } from '../../logger'

const log = createLogger('ServiceRuns', 'run-signals.ts')

const FIRST_RETRY_MS = 1_000
const LAST_RETRY_MS = 60_000
const STEADY_MS = 60_000

export interface RunSignalsDeps {
  open(signal: AbortSignal): Promise<ApiResult<ApiEvents | null>>
  onConnected(): void
  onWork(): void
}

export class RunSignals {
  private controller: AbortController | null = null

  constructor(private readonly deps: RunSignalsDeps) {}

  connect(): void {
    this.disconnect()
    const controller = new AbortController()
    this.controller = controller
    void this.follow(controller.signal)
  }

  disconnect(): void {
    this.controller?.abort()
    this.controller = null
  }

  private async follow(signal: AbortSignal): Promise<void> {
    let failures = 0
    while (!signal.aborted) {
      const openedAt = Date.now()
      const error = await this.listen(signal)
      if (signal.aborted) return
      failures = Date.now() - openedAt > STEADY_MS ? 1 : failures + 1
      const retryMs = Math.round(Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), LAST_RETRY_MS) * (0.5 + Math.random() / 2))
      log.info('service_run_signals_closed', { error, failures, retryMs })
      await sleep(retryMs, undefined, { signal, ref: false }).catch(() => undefined)
    }
  }

  private async listen(signal: AbortSignal): Promise<string | null> {
    const answer = await this.deps.open(signal)
    if (signal.aborted) return null
    if (answer.kind !== 'ok') return failureError(answer).message
    log.info('service_run_signals_open')
    this.deps.onConnected()
    try {
      for await (const { event } of answer.value ?? []) if (event === 'work') this.deps.onWork()
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
}
