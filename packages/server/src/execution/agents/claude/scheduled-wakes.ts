import type { SDKMessage, SessionCronSummary, UserPromptSubmitHookInput } from '@anthropic-ai/claude-agent-sdk'
import type { NormalizedEvent } from '@solus/contracts/types'
import { z } from 'zod'

const SCHEDULE_TASK_PREFIX = 'schedule:'
const CLIPPED_PROMPT_MARKER = /… \[\+\d+ chars\]$/

const blockedWakeNoticeSchema = z.object({
  type: z.literal('system'),
  subtype: z.literal('informational'),
  prompt_submit_outcome: z.object({ kind: z.literal('blocked_by_hook') }),
})

export function isScheduleTaskId(taskId: string): boolean {
  return taskId.startsWith(SCHEDULE_TASK_PREFIX)
}

function wakesWith(cronPrompt: string, prompt: string): boolean {
  const unclipped = cronPrompt.replace(CLIPPED_PROMPT_MARKER, '')
  return unclipped === cronPrompt ? prompt === cronPrompt : prompt.startsWith(unclipped)
}

export class ScheduledWakes {
  private readonly pending = new Map<string, string>()
  private readonly stopped = new Map<string, string>()
  private changes: NormalizedEvent[] = []
  private blockedWakes = 0
  private hidesBlockedResult = false

  report(crons: readonly SessionCronSummary[] | undefined): void {
    if (!crons) return
    const reported = new Set(crons.map((cron) => `${SCHEDULE_TASK_PREFIX}${cron.id}`))
    for (const cron of crons) {
      const taskId = `${SCHEDULE_TASK_PREFIX}${cron.id}`
      if (this.pending.has(taskId) || this.stopped.has(taskId)) continue
      this.pending.set(taskId, cron.prompt)
      const description = cron.prompt.trim().split('\n')[0]?.slice(0, 240)
      this.changes.push({ type: 'background_task_started', taskId, awaitable: true, kind: 'schedule', ...(description && { description }) })
    }
    for (const taskId of this.pending.keys()) {
      if (reported.has(taskId)) continue
      this.pending.delete(taskId)
      this.changes.push({ type: 'background_task_settled', taskId, status: 'completed' })
    }
    for (const taskId of this.stopped.keys()) {
      if (!reported.has(taskId)) this.stopped.delete(taskId)
    }
  }

  stop(taskId: string): boolean {
    const prompt = this.pending.get(taskId)
    if (prompt === undefined) return false
    this.pending.delete(taskId)
    this.stopped.set(taskId, prompt)
    return true
  }

  blocksWake(input: UserPromptSubmitHookInput): boolean {
    if (input.source === 'user' || input.source === 'sdk') return false
    for (const cronPrompt of this.stopped.values()) {
      if (!wakesWith(cronPrompt, input.prompt)) continue
      this.blockedWakes++
      return true
    }
    return false
  }

  hidesMessage(message: SDKMessage): boolean {
    if (this.hidesBlockedResult && message.type === 'result') {
      this.hidesBlockedResult = false
      return true
    }
    if (!this.blockedWakes || !blockedWakeNoticeSchema.safeParse(message).success) return false
    this.blockedWakes--
    this.hidesBlockedResult = true
    return true
  }

  takeChanges(): NormalizedEvent[] {
    const changes = this.changes
    this.changes = []
    return changes
  }
}
