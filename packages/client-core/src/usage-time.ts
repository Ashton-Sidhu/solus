const SECOND = 1_000
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const CLAUDE_DATE_LABEL = /^([A-Za-z]{3})\w* (\d{1,2}),? (?:at )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?:\s+\(([^)]+)\))?/i
const CLAUDE_WEEKDAY_LABEL = /^([A-Za-z]{3})\w* at (\d{1,2})(?::(\d{2}))?\s*(am|pm)(?:\s+\(([^)]+)\))?$/i

export function parseUsageResetLabel(label: string, now: number): number | null {
  const dateMatch = label.match(CLAUDE_DATE_LABEL)
  if (dateMatch) return parseDateReset(dateMatch, now)

  const weekdayMatch = label.match(CLAUDE_WEEKDAY_LABEL)
  if (!weekdayMatch) return null
  const weekday = WEEKDAYS.indexOf(weekdayMatch[1]!.slice(0, 3).toLowerCase())
  if (weekday < 0) return null
  const hours = clockHours(weekdayMatch[2]!, weekdayMatch[4]!)
  const minutes = Number(weekdayMatch[3] ?? 0)
  const timezone = weekdayMatch[5]?.toLowerCase()
  if (timezone && timezone !== 'utc') return null

  const current = new Date(now)
  const currentWeekday = timezone === 'utc' ? current.getUTCDay() : current.getDay()
  const daysAhead = (weekday - currentWeekday + 7) % 7
  let reset = timezone === 'utc'
    ? Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate() + daysAhead, hours, minutes)
    : new Date(current.getFullYear(), current.getMonth(), current.getDate() + daysAhead, hours, minutes, 0, 0).getTime()
  if (reset < now) reset += 7 * DAY
  return reset
}

function parseDateReset(match: RegExpMatchArray, now: number): number | null {
  const month = MONTHS.indexOf(match[1]!.slice(0, 3).toLowerCase())
  if (month < 0) return null
  const day = Number(match[2])
  const minutes = Number(match[4] ?? 0)
  const hours = clockHours(match[3]!, match[5]!)
  const timezone = match[6]?.toLowerCase()
  if (timezone && timezone !== 'utc') return null
  const current = new Date(now)
  const reset = timezone === 'utc'
    ? new Date(Date.UTC(current.getUTCFullYear(), month, day, hours, minutes, 0, 0))
    : new Date(current.getFullYear(), month, day, hours, minutes, 0, 0)
  if (reset.getTime() < now - 180 * DAY) {
    if (timezone === 'utc') reset.setUTCFullYear(current.getUTCFullYear() + 1)
    else reset.setFullYear(current.getFullYear() + 1)
  }
  return reset.getTime()
}

function clockHours(hour: string, meridiem: string): number {
  let hours = Number(hour) % 12
  if (meridiem.toLowerCase() === 'pm') hours += 12
  return hours
}

export function formatDurationCompact(ms: number): string | null {
  if (ms <= 0) return null
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))}m`
  if (ms < DAY) {
    const hours = Math.floor(ms / HOUR)
    const minutes = Math.round((ms % HOUR) / MINUTE)
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`
  }
  const days = Math.floor(ms / DAY)
  const hours = Math.round((ms % DAY) / HOUR)
  return hours === 0 ? `${days}d` : `${days}d ${hours}h`
}

function padTwo(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatLiveDuration(ms: number, compact = false): string | null {
  if (ms <= 0) return null
  const totalSeconds = Math.ceil(ms / SECOND)
  const days = Math.floor(totalSeconds / 86_400)
  const hours = Math.floor((totalSeconds % 86_400) / 3_600)
  const minutes = Math.floor((totalSeconds % 3_600) / 60)
  const seconds = totalSeconds % 60

  if (compact) {
    if (days > 0) return `${days}d ${padTwo(hours)}h`
    if (hours > 0) return `${hours}h ${padTwo(minutes)}m`
    if (minutes > 0) return `${minutes}m ${padTwo(seconds)}s`
    return `${seconds}s`
  }

  if (days > 0) return `${days}d ${padTwo(hours)}h ${padTwo(minutes)}m ${padTwo(seconds)}s`
  if (hours > 0) return `${hours}h ${padTwo(minutes)}m ${padTwo(seconds)}s`
  if (minutes > 0) return `${minutes}m ${padTwo(seconds)}s`
  return `${seconds}s`
}

export function formatLiveResetCountdown(
  resetsAt: number | null,
  resetsLabel: string | null,
  now: number,
  options?: { readonly verb?: string; readonly compact?: boolean },
): string | null {
  const verb = options?.verb ?? 'resets'
  const compact = options?.compact ?? false
  const prefix = verb ? `${verb} ` : ''
  if (resetsAt !== null && Number.isFinite(resetsAt)) {
    const remaining = resetsAt - now
    if (remaining <= 0) return compact ? 'now' : `${prefix}now`
    const duration = formatLiveDuration(remaining, compact)
    if (!duration) return compact ? 'now' : `${prefix}now`
    return compact ? duration : `${prefix}in ${duration}`
  }
  if (resetsLabel) {
    return compact ? resetsLabel : `${prefix}${resetsLabel}`
  }
  return null
}

export function formatResetCountdown(
  resetsAt: number | null,
  resetsLabel: string | null,
  now: number,
): { full: string; compact: string } | null {
  if (resetsAt !== null) {
    const remaining = resetsAt - now
    if (remaining <= 0) {
      return { full: 'resets now', compact: 'now' }
    }
    if (remaining < MINUTE) {
      return { full: 'Resets momentarily', compact: '<1m' }
    }
    const compact = formatDurationCompact(remaining)
    if (!compact) return { full: 'resets now', compact: 'now' }
    return { full: `resets in ${compact}`, compact }
  }
  if (resetsLabel) {
    return { full: `resets ${resetsLabel}`, compact: resetsLabel }
  }
  return null
}

export function formatExactResetTime(resetsAt: number | null): string | null {
  if (resetsAt === null || !Number.isFinite(resetsAt)) return null
  return new Date(resetsAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export function formatCheckedAt(fetchedAt: number): string | null {
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) return null
  return new Date(fetchedAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}
