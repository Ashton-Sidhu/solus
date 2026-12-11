import { mFallback, msg } from 'gt-react-native'

type MFunctionType = typeof mFallback

const HOUR_MS = 60 * 60 * 1_000

export interface SnoozePreset {
  readonly id: string
  readonly label: string
  readonly whenLabel: string
  readonly snoozedUntil: string
}

type SnoozePresetDay = 'today' | 'tomorrow' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday'

type SnoozePresetSetting =
  | { readonly kind: 'after'; readonly minutes: number }
  | { readonly kind: 'at'; readonly day: SnoozePresetDay; readonly time: string }

const SNOOZE_PRESETS: ReadonlyArray<SnoozePresetSetting> = [
  { kind: 'after', minutes: 60 },
  { kind: 'after', minutes: 180 },
  { kind: 'at', day: 'today', time: '18:00' },
  { kind: 'at', day: 'tomorrow', time: '09:00' },
  { kind: 'at', day: 'monday', time: '09:00' },
]

const WEEKDAY_INDEX = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
} as const

const WEEKDAY_LABELS = {
  sunday: msg('Sunday'),
  monday: msg('Monday'),
  tuesday: msg('Tuesday'),
  wednesday: msg('Wednesday'),
  thursday: msg('Thursday'),
  friday: msg('Friday'),
  saturday: msg('Saturday'),
} satisfies { readonly [day in keyof typeof WEEKDAY_INDEX]: string }

const NEXT_WEEKDAY_LABELS = {
  sunday: msg('Next Sunday'),
  monday: msg('Next Monday'),
  tuesday: msg('Next Tuesday'),
  wednesday: msg('Next Wednesday'),
  thursday: msg('Next Thursday'),
  friday: msg('Next Friday'),
  saturday: msg('Next Saturday'),
} satisfies { readonly [day in keyof typeof WEEKDAY_INDEX]: string }

function snoozeDurationLabel(minutes: number, resolve: MFunctionType): string {
  if (minutes % (24 * 60) === 0) {
    return resolve(
      msg('{count, plural, one {In {count} day} other {In {count} days}}', {
        count: minutes / (24 * 60),
      }),
    )
  }
  if (minutes % 60 === 0) {
    return resolve(
      msg('{count, plural, one {In {count} hour} other {In {count} hours}}', {
        count: minutes / 60,
      }),
    )
  }
  return resolve(
    msg('{count, plural, one {In {count} minute} other {In {count} minutes}}', { count: minutes }),
  )
}

function snoozePresetDaysAhead(
  setting: Extract<SnoozePresetSetting, { kind: 'at' }>,
  now: Date,
): number {
  if (setting.day === 'today') return 0
  if (setting.day === 'tomorrow') return 1
  return (WEEKDAY_INDEX[setting.day] - now.getDay() + 7) % 7 || 7
}

function snoozePresetLabel(
  setting: SnoozePresetSetting,
  daysAhead: number,
  resolve: MFunctionType,
): string {
  if (setting.kind === 'after') return snoozeDurationLabel(setting.minutes, resolve)
  if (daysAhead === 0) {
    const hour = Number(setting.time.slice(0, 2))
    return hour < 12
      ? resolve(msg('This morning'))
      : hour < 17
        ? resolve(msg('This afternoon'))
        : resolve(msg('This evening'))
  }
  if (daysAhead === 1) return resolve(msg('Tomorrow'))
  if (setting.day === 'monday') return resolve(msg('Next week'))
  if (setting.day === 'today' || setting.day === 'tomorrow') return ''
  return resolve(daysAhead === 7 ? NEXT_WEEKDAY_LABELS[setting.day] : WEEKDAY_LABELS[setting.day])
}

function snoozePresetId(setting: SnoozePresetSetting): string {
  return setting.kind === 'after' ? `after:${setting.minutes}` : `at:${setting.day}:${setting.time}`
}

function resolveSnoozePreset(setting: SnoozePresetSetting, now: Date, resolve: MFunctionType): SnoozePreset | null {
  let wake: Date
  let daysAhead = 0
  if (setting.kind === 'after') {
    wake = new Date(now.getTime() + setting.minutes * 60_000)
  } else {
    daysAhead = snoozePresetDaysAhead(setting, now)
    wake = new Date(now.getTime())
    wake.setDate(wake.getDate() + daysAhead)
    wake.setHours(Number(setting.time.slice(0, 2)), Number(setting.time.slice(3)), 0, 0)
    if (wake.getTime() <= now.getTime()) return null
  }
  const labelNamesDay = setting.kind === 'at' && !(daysAhead > 1 && setting.day === 'monday')
  const time = wake.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return {
    id: snoozePresetId(setting),
    label: snoozePresetLabel(setting, daysAhead, resolve),
    whenLabel:
      labelNamesDay || wake.toDateString() === now.toDateString()
        ? time
        : `${wake.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`,
    snoozedUntil: wake.toISOString(),
  }
}

export function resolveSnoozePresets(now: Date, resolve: MFunctionType = mFallback): ReadonlyArray<SnoozePreset> {
  const wakeMinute = (preset: SnoozePreset) => Math.floor(Date.parse(preset.snoozedUntil) / 60_000)
  const seen = new Set<number>()
  return SNOOZE_PRESETS.flatMap(setting => resolveSnoozePreset(setting, now, resolve) ?? [])
    .sort((a, b) => wakeMinute(a) - wakeMinute(b))
    .filter(preset => {
      if (seen.has(wakeMinute(preset))) return false
      seen.add(wakeMinute(preset))
      return true
    })
}

export function pickSnoozePreset(input: {
  readonly shown: ReadonlyArray<SnoozePreset>
  readonly id: string
  readonly now: Date
  readonly resolve: MFunctionType
}): SnoozePreset | undefined {
  const original = input.shown.find(preset => preset.id === input.id)
  const ahead = original && Date.parse(original.snoozedUntil) > input.now.getTime() ? original : undefined
  const setting = SNOOZE_PRESETS.find(candidate => candidate.kind === 'after' && snoozePresetId(candidate) === input.id)
  return (setting && resolveSnoozePreset(setting, input.now, input.resolve)) ?? ahead
}

export function snoozeWakeLabel(
  snoozedUntil: string,
  options: { readonly now: string },
  resolve: MFunctionType = mFallback,
): string {
  const wakeMs = Date.parse(snoozedUntil)
  const nowMs = Date.parse(options.now)
  const now = () => resolve(msg('now', { $context: 'a snoozed thread wakes now' }))
  if (Number.isNaN(wakeMs) || Number.isNaN(nowMs)) return now()
  if (wakeMs <= nowMs) return now()
  const minutes = Math.max(1, Math.floor(wakeMs / 60_000) - Math.floor(nowMs / 60_000))
  if (minutes < 60) return resolve(msg('{minutes}m', { minutes: String(minutes) }))
  if (minutes < 24 * 60) {
    return resolve(msg('{hours}h', { hours: String(Math.ceil(minutes / 60)) }))
  }
  return resolve(msg('{days}d', { days: String(Math.ceil(minutes / (24 * 60))) }))
}

export type CustomSnoozeInput =
  | { readonly mode: 'date'; readonly date: string; readonly time: string }
  | {
      readonly mode: 'duration'
      readonly amount: string
      readonly unit: 'minutes' | 'hours' | 'days'
    }

export function resolveCustomSnooze(input: CustomSnoozeInput, now: Date): string | null {
  let wake: Date
  if (input.mode === 'duration') {
    const amount = Number(input.amount)
    if (!Number.isFinite(amount) || amount <= 0) return null
    const unitMs = { minutes: 60_000, hours: HOUR_MS, days: 24 * HOUR_MS }[input.unit]
    wake = new Date(now.getTime() + amount * unitMs)
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !/^\d{2}:\d{2}$/.test(input.time)) return null
    wake = new Date(`${input.date}T${input.time}:00`)
    if (localSnoozeDate(wake) !== input.date || localSnoozeTime(wake) !== input.time) return null
  }
  return Number.isFinite(wake.getTime()) && wake.getTime() > now.getTime()
    ? wake.toISOString()
    : null
}

export function localSnoozeDate(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function localSnoozeTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
