import { Time } from '@internationalized/date'


export function parseClock(value: string): Time | undefined {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim())
  if (!match) return undefined
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return undefined
  return new Time(hour, minute)
}

export function formatClock(time: Time): string {
  return `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`
}
