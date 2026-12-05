import type { SessionCronSummary } from '@anthropic-ai/claude-agent-sdk'
import type { NormalizedEvent } from '@solus/contracts/types'

const SCHEDULE_TASK_PREFIX = 'schedule:'

export function isScheduleTaskId(taskId: string): boolean {
  return taskId.startsWith(SCHEDULE_TASK_PREFIX)
}

export class ScheduledWakes {
  private readonly pending = new Set<string>()
  private changes: NormalizedEvent[] = []

  report(crons: readonly SessionCronSummary[] | undefined): void {
    if (!crons) return
    const reported = new Set(crons.map((cron) => `${SCHEDULE_TASK_PREFIX}${cron.id}`))
    for (const cron of crons) {
      const taskId = `${SCHEDULE_TASK_PREFIX}${cron.id}`
      if (this.pending.has(taskId)) continue
      this.pending.add(taskId)
      const description = cron.prompt.trim().split('\n')[0]?.slice(0, 240)
      this.changes.push({ type: 'background_task_started', taskId, awaitable: true, kind: 'schedule', ...(description && { description }) })
    }
    for (const taskId of this.pending) {
      if (reported.has(taskId)) continue
      this.pending.delete(taskId)
      this.changes.push({ type: 'background_task_settled', taskId, status: 'completed' })
    }
  }

  drop(taskId: string): void {
    this.pending.delete(taskId)
  }

  takeChanges(): NormalizedEvent[] {
    const changes = this.changes
    this.changes = []
    return changes
  }
}
