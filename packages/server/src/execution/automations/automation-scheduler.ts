import { createLogger } from '../../logger'
import { getHostConfig } from '../../host/settings'
import { claimDueAutomations, deleteExpiredArchivedAutomations, nextAutomationDueAt, onAutomationsChanged } from '../../data/automations/automations-store'
import { automationUpdatesPaused, blocksSchedule, retryTarget, hasActiveRun, setAutomationRunSettledListener, triggerAutomationRun } from './automation-runner'

const log = createLogger('automations', 'automation-scheduler.ts')






const MAX_WAIT_MS = 5 * 60_000
const CLEANUP_EVERY_MS = 3_600_000

let started = false
let timer: NodeJS.Timeout | null = null
let stopListening: (() => void) | null = null
let ticking = false
let lastCleanupAt = 0
let lastRetentionDays: number | undefined

async function cleanUpArchives(): Promise<void> {
  const retentionDays = getHostConfig().config.archivedAutomationRetentionDays
  const now = Date.now()
  if (now - lastCleanupAt < CLEANUP_EVERY_MS && retentionDays === lastRetentionDays) return
  lastCleanupAt = now
  lastRetentionDays = retentionDays
  await deleteExpiredArchivedAutomations(retentionDays, new Date(now), hasActiveRun)
}

function arm(retryLater = false): void {
  if (timer) clearTimeout(timer)
  timer = null
  if (!started || ticking) return
  try {
    const dueAt = nextAutomationDueAt(blocksSchedule)
    if (dueAt === null) return
    const wait = retryLater || automationUpdatesPaused() ? MAX_WAIT_MS : Math.min(Math.max(dueAt - Date.now(), 0), MAX_WAIT_MS)
    timer = setTimeout(wake, wait)
    timer.unref?.()
  } catch (err: any) {
    log.error('automation_scheduler_arm_failed', { error: err instanceof Error ? err.message : String(err) })
  }
}

function wake(): void {
  timer = null
  void tick()
}

async function tick(): Promise<void> {
  if (ticking) return
  if (automationUpdatesPaused()) return arm()
  ticking = true
  let failed = false
  try {
    await cleanUpArchives()
    const due = await claimDueAutomations(new Date(), blocksSchedule)
    for (const a of due) {
      if (retryTarget(a)) continue
      log.info('automation_scheduled_fire', { automationId: a.id, automationName: a.name, triggerType: a.trigger.type })
      triggerAutomationRun(a, { scheduled: true }).catch((err) => {
        log.error('automation_scheduled_fire_failed', { automationId: a.id, error: err instanceof Error ? err.message : String(err) })
        arm()
      })
    }
  } catch (err: any) {
    failed = true
    log.error('automation_scheduler_tick_failed', { error: err instanceof Error ? err.message : String(err) })
  } finally {
    ticking = false
  }
  arm(failed)
}

export function startAutomationScheduler(): () => void {
  if (started) return stopAutomationScheduler
  started = true
  stopListening = onAutomationsChanged(() => arm())
  setAutomationRunSettledListener(() => void tick())
  void tick()
  log.info('automation_scheduler_started')
  return stopAutomationScheduler
}

export function stopAutomationScheduler(): void {
  if (!started) return
  started = false
  stopListening?.()
  stopListening = null
  setAutomationRunSettledListener(null)
  if (timer) clearTimeout(timer)
  timer = null
  log.info('automation_scheduler_stopped')
}
