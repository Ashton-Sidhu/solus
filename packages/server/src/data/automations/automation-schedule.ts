import { Cron } from 'croner'
import type { AutomationTrigger } from '@solus/contracts/types'




export function scheduleHasEnded(trigger: AutomationTrigger, at: Date): boolean {
  return 'endsAt' in trigger && trigger.endsAt !== undefined && Date.parse(trigger.endsAt) <= at.getTime()
}

export function nextRunFrom(trigger: AutomationTrigger, from: Date): string | undefined {
  const next = nextFireFrom(trigger, from)
  return next && !scheduleHasEnded(trigger, new Date(next)) ? next : undefined
}

function nextFireFrom(trigger: AutomationTrigger, from: Date): string | undefined {
  switch (trigger.type) {
    case 'manual':
      return undefined
    case 'once': {
      const at = Date.parse(trigger.runAt)
      return Number.isFinite(at) && at > from.getTime() ? new Date(at).toISOString() : undefined
    }
    case 'interval': {
      const ms = Math.max(1, Math.floor(trigger.everyMinutes)) * 60_000
      return new Date(from.getTime() + ms).toISOString()
    }
    case 'cron': {
      try {
        const next = new Cron(trigger.expr, trigger.timezone ? { timezone: trigger.timezone } : {}).nextRun(from)
        return next ? next.toISOString() : undefined
      } catch {
        return undefined
      }
    }
  }
}

export function validateTrigger(trigger: AutomationTrigger): string | null {
  if ('endsAt' in trigger && trigger.endsAt !== undefined && !Number.isFinite(Date.parse(trigger.endsAt))) {
    return 'endsAt must be a valid ISO instant.'
  }
  switch (trigger.type) {
    case 'manual':
      return null
    case 'once':
      return Number.isFinite(Date.parse(trigger.runAt)) ? null : 'once trigger requires a valid ISO runAt.'
    case 'interval':
      return Number.isFinite(trigger.everyMinutes) && trigger.everyMinutes >= 1
        ? null
        : 'interval trigger requires everyMinutes >= 1.'
    case 'cron':
      try {
        new Cron(trigger.expr, trigger.timezone ? { timezone: trigger.timezone } : {})
        return null
      } catch {
        return `Invalid cron expression: "${trigger.expr}".`
      }
    default:
      return 'Unknown trigger type.'
  }
}
