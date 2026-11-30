import { afterEach, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { metricsDbPath } from '@solus/server/data/insights/metrics-db'
import { startMetricsRollover, stopMetricsRollover } from '@solus/server/data/insights/rollover'

// WHY: the first metrics rollover runs on a timer one minute after boot. A throw
// there is uncaught, and it ended the process: a Windows host whose `metrics.db`
// failed the schema check crashed every 63 seconds for a day. Metrics must never
// take the host down; the rollover logs the failure and the host keeps serving.

// The test preload maps `node:sqlite` to its Bun adapter; a static import would resolve before that.
const { DatabaseSync } = await import('node:sqlite')

const realSetTimeout = globalThis.setTimeout
afterEach(() => {
  globalThis.setTimeout = realSetTimeout
  stopMetricsRollover()
})

test('a metrics.db that cannot open does not end the process at the first rollover', () => {
  // A file from before the migration baselines: the schema check refuses it.
  mkdirSync(dirname(metricsDbPath()), { recursive: true })
  const old = new DatabaseSync(metricsDbPath())
  old.exec('PRAGMA user_version = 3')
  old.close()

  const scheduled: Array<() => void> = []
  globalThis.setTimeout = ((callback: () => void) => {
    scheduled.push(callback)
    return realSetTimeout(() => {}, 0)
  }) as typeof setTimeout

  startMetricsRollover(() => 30)
  expect(scheduled).toHaveLength(1)
  expect(() => scheduled[0]!()).not.toThrow()
})
