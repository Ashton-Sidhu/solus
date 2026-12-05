export type SnoozePreset =
  | '15m'
  | '30m'
  | '1h'
  | '3h'
  | '6h'
  | '12h'
  | '24h'
  | 'evening'
  | 'tomorrow'
  | 'week'

const RELATIVE_MINUTES = new Map<SnoozePreset, number>([
  ['15m', 15],
  ['30m', 30],
  ['1h', 60],
  ['3h', 180],
  ['6h', 360],
  ['12h', 720],
  ['24h', 1440],
])

export interface SnoozeChoice {
  preset: SnoozePreset
  label: string
  isRelative: boolean
}

export const SNOOZE_CHOICES: SnoozeChoice[] = [
  { preset: '15m', label: '15 minutes', isRelative: true },
  { preset: '30m', label: '30 minutes', isRelative: true },
  { preset: '1h', label: '1 hour', isRelative: true },
  { preset: '3h', label: '3 hours', isRelative: true },
  { preset: '6h', label: '6 hours', isRelative: true },
  { preset: '12h', label: '12 hours', isRelative: true },
  { preset: '24h', label: '24 hours', isRelative: true },
  { preset: 'evening', label: 'This evening', isRelative: false },
  { preset: 'tomorrow', label: 'Tomorrow morning', isRelative: false },
  { preset: 'week', label: 'Next week', isRelative: false },
]

export function snoozeToastLabel(input: {
  count: number
  hasNote: boolean
  keepsRunning: boolean
}): string {
  const subject = input.count === 1 ? 'Session' : `${input.count} sessions`
  const reminder = input.hasNote ? ' with a reminder' : ''
  const agents = input.count === 1 ? 'the agent keeps working' : 'their agents keep working'
  return `${subject} snoozed${reminder}${input.keepsRunning ? ` — ${agents}` : ''}`
}

export type SnoozeAnchor = HTMLElement | { x: number; y: number }

export interface SnoozeAnchorTarget { getBoundingClientRect: () => DOMRect }

export function snoozeAnchorTarget(
  anchor: SnoozeAnchor,
): SnoozeAnchorTarget {
  if (!(anchor instanceof HTMLElement)) {
    const { x, y } = anchor
    return { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) }
  }
  let lastVisible = anchor.getBoundingClientRect()
  return {
    getBoundingClientRect: () => {
      const rect = anchor.getBoundingClientRect()
      if (rect.width > 0 || rect.height > 0) lastVisible = rect
      return lastVisible
    },
  }
}

export function snoozeUntilFor(preset: SnoozePreset, now = new Date()): number {
  const minutes = RELATIVE_MINUTES.get(preset)
  if (minutes) return now.getTime() + minutes * 60 * 1000
  const target = new Date(now)
  if (preset === 'evening') {
    target.setHours(18, 0, 0, 0)
    if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1)
    return target.getTime()
  }
  if (preset === 'tomorrow') {
    target.setDate(target.getDate() + 1)
    target.setHours(9, 0, 0, 0)
    return target.getTime()
  }
  const daysUntilMonday = ((8 - target.getDay()) % 7) || 7
  target.setDate(target.getDate() + daysUntilMonday)
  target.setHours(9, 0, 0, 0)
  return target.getTime()
}

export function limitResetSnoozeUntil(
  limitResetsAt: number | null | undefined,
  now = Date.now(),
): number | null {
  return limitResetsAt && limitResetsAt > now ? limitResetsAt : null
}

const MAX_TIMER_MS = 2 ** 31 - 1

export function snoozeWakeDelay(wakeAt: number, now = Date.now()): number {
  return Math.min(Math.max(1, wakeAt - now), MAX_TIMER_MS)
}

export function snoozePickerValue(at: number): string {
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function customSnoozeUntil(value: string, now = Date.now()): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) return null
  const [, year, month, day, hours, minutes] = match.map(Number)
  const at = new Date(year, month - 1, day, hours, minutes).getTime()
  return at > now ? at : null
}
