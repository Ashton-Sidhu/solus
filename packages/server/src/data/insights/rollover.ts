import { createLogger } from '../../logger'
import { pruneMirroredInsights } from './api-turns'
import { rolloverSpans } from './span-table'

const log = createLogger('main', 'metrics-rollover')

const ROLLOVER_INTERVAL_MS = 24 * 60 * 60 * 1000

let firstRolloverTimer: ReturnType<typeof setTimeout> | null = null
let rolloverTimer: ReturnType<typeof setInterval> | null = null

export function runMetricsRollover(retentionDays: number, now = Date.now()): number {
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000
  // A host that serves as its own workspace service also holds mirrored copies; they follow the same retention.
  pruneMirroredInsights(cutoff).catch((error) => {
    log.warn('mirrored_insights_prune_failed', { error: error instanceof Error ? error.message : String(error) })
  })
  return rolloverSpans(cutoff)
}

/** The first rollover waits until boot is over. It is a synchronous delete on
 *  the main thread, and the renderer's first transcript page is queued behind
 *  whatever runs during boot. */
const FIRST_ROLLOVER_DELAY_MS = 60_000

/** A timer callback that throws ends the process. Metrics are not worth the host:
 *  a `metrics.db` that cannot open is logged, and the host keeps serving. */
function rolloverOnTimer(getRetentionDays: () => number): void {
  try {
    runMetricsRollover(getRetentionDays())
  } catch (error) {
    log.error('metrics_rollover_failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export function startMetricsRollover(getRetentionDays: () => number): () => void {
  if (rolloverTimer || firstRolloverTimer) return stopMetricsRollover
  firstRolloverTimer = setTimeout(() => {
    firstRolloverTimer = null
    rolloverOnTimer(getRetentionDays)
    rolloverTimer = setInterval(() => rolloverOnTimer(getRetentionDays), ROLLOVER_INTERVAL_MS)
    rolloverTimer.unref?.()
  }, FIRST_ROLLOVER_DELAY_MS)
  firstRolloverTimer.unref?.()
  return stopMetricsRollover
}

export function stopMetricsRollover(): void {
  if (firstRolloverTimer) clearTimeout(firstRolloverTimer)
  firstRolloverTimer = null
  if (!rolloverTimer) return
  clearInterval(rolloverTimer)
  rolloverTimer = null
}
