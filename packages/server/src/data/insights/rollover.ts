import { createLogger } from '../../logger'
import { pruneMirroredInsights } from './api-turns'
import { rolloverSpans } from './span-table'

const log = createLogger('main', 'metrics-rollover')

const ROLLOVER_INTERVAL_MS = 24 * 60 * 60 * 1000

let firstRolloverTimer: ReturnType<typeof setTimeout> | null = null
let rolloverTimer: ReturnType<typeof setInterval> | null = null
let stopping = new AbortController()

export function runMetricsRollover(retentionDays: number, signal: AbortSignal, now = Date.now()): Promise<number> {
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000
  pruneMirroredInsights(cutoff).catch((error) => {
    log.warn('mirrored_insights_prune_failed', { error: error instanceof Error ? error.message : String(error) })
  })
  return rolloverSpans(cutoff, signal)
}

const FIRST_ROLLOVER_DELAY_MS = 60_000

async function rolloverOnTimer(getRetentionDays: () => number, signal: AbortSignal): Promise<void> {
  try {
    await runMetricsRollover(getRetentionDays(), signal)
  } catch (error) {
    log.error('metrics_rollover_failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export function startMetricsRollover(getRetentionDays: () => number): () => void {
  if (rolloverTimer || firstRolloverTimer) return stopMetricsRollover
  stopping = new AbortController()
  const { signal } = stopping
  firstRolloverTimer = setTimeout(() => {
    firstRolloverTimer = null
    void rolloverOnTimer(getRetentionDays, signal)
    rolloverTimer = setInterval(() => void rolloverOnTimer(getRetentionDays, signal), ROLLOVER_INTERVAL_MS)
    rolloverTimer.unref?.()
  }, FIRST_ROLLOVER_DELAY_MS)
  firstRolloverTimer.unref?.()
  return stopMetricsRollover
}

export function stopMetricsRollover(): void {
  stopping.abort()
  if (firstRolloverTimer) clearTimeout(firstRolloverTimer)
  firstRolloverTimer = null
  if (!rolloverTimer) return
  clearInterval(rolloverTimer)
  rolloverTimer = null
}
