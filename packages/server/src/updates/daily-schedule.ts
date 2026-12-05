
interface ZonedWallClock { year: number; month: number; day: number; hour: number; minute: number; second: number }

function zonedParts(at: number, timeZone: string): ZonedWallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(at))
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((entry) => entry.type === type)?.value)
  return { year: part('year'), month: part('month'), day: part('day'), hour: part('hour'), minute: part('minute'), second: part('second') }
}

function zoneOffsetMs(at: number, timeZone: string): number {
  const wall = zonedParts(at, timeZone)
  return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - Math.floor(at / 1000) * 1000
}

function atZonedHour(year: number, month: number, day: number, hour: number, timeZone: string): number {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour)
  const estimate = wallAsUtc - zoneOffsetMs(wallAsUtc, timeZone)
  return wallAsUtc - zoneOffsetMs(estimate, timeZone)
}

export function previousDailyRunAt(now: number, hour: number, timeZone: string): number {
  const today = zonedParts(now, timeZone)
  const run = atZonedHour(today.year, today.month, today.day, hour, timeZone)
  return run <= now ? run : atZonedHour(today.year, today.month, today.day - 1, hour, timeZone)
}

export function nextDailyRunAt(now: number, hour: number, timeZone: string): number {
  const today = zonedParts(now, timeZone)
  const run = atZonedHour(today.year, today.month, today.day, hour, timeZone)
  return run > now ? run : atZonedHour(today.year, today.month, today.day + 1, hour, timeZone)
}
