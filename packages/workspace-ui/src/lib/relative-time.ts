import { DAY, HOUR, MINUTE } from './duration'

export function relativeTime(timestamp: number, now = Date.now()): string {
  const difference = now - timestamp
  if (difference < MINUTE) return 'just now'
  if (difference < HOUR) return `${Math.floor(difference / MINUTE)}m ago`
  if (difference < DAY) return `${Math.floor(difference / HOUR)}h ago`
  return `${Math.floor(difference / DAY)}d ago`
}

export function threadTime(timestamp: number, now: number): string {
  const difference = now - timestamp
  if (difference < MINUTE) return 'now'
  if (difference < HOUR) return `${Math.floor(difference / MINUTE)}m`
  if (difference < DAY) return `${Math.floor(difference / HOUR)}h`
  if (difference < 2 * DAY) return 'yesterday'
  if (difference < 7 * DAY) return `${Math.floor(difference / DAY)}d`
  return new Date(timestamp).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
